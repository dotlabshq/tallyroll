'use server'

// Tahsilatlar's write, from the "Yeni tahsilat" panel: "ABC paid 500 TL" in one step. The panel
// sends one JSON draft; this runs it through @tallyroll/flows (decision 16): `recordPayment`
// charges pay-service, records the payment on the invoices it settles and posts the 102 / 120
// entry (any remainder to advances, flagged). With "Faturası yok, şimdi kes" it first runs
// `recordSale` (invoice plus sale entry) and then the payment against that invoice. Both runners
// are keyed by the draft (`<key>:sale`, `<key>:pay`), so saving again after a half-finished run
// completes it instead of doubling it. tallyroll adds no rule here beyond reading the draft. With
// the organization's books not open the runners write the invoice and the payment and no entry
// (`entry: null` and the non-blocking `books_off`, decision 18): that is a success, with no Fiş link.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { invoiceNo, hasBlocking, recordPayment, recordSale, type Problem } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { flowClients } from '@/lib/flows'
import { blocking, problemText } from '@/lib/flow-text'
import { readDraft, recordPaymentInput, recordSaleInput } from './draft'

/** The invoice a sale raised when its payment then did not go through. */
export interface RaisedInvoice {
  id: string
  number: number | null
  number_text?: string | null
  customer_id: string
  currency: string
  total_cents: number
  amount_paid_cents: number
  issued_at: number | null
}

export interface PaymentFormState {
  error?: string
  /** Why nothing (or only the sale) was written, one line per problem. */
  problems?: string[]
  /** Set when the sale was recorded and the payment was not: the panel now pays this invoice. */
  invoice?: RaisedInvoice
}

/** A shared service refused or did not answer: say which, in Turkish. */
function explain(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  const what = err.message ?? err.code ?? ''
  switch (err.code) {
    case 'period_closed':
      return 'Bu tarih kapalı bir döneme düşüyor. Tarihi değiştirin ya da Dönemler ekranından dönemi açın.'
    case 'unbalanced':
      return 'ledger-service fişi dengesiz buldu; bu bir hata, lütfen bildirin.'
    case 'currency_mismatch':
      return `Döviz uyuşmuyor: ${what}.`
    case 'unknown_account':
      return `Hesap planında olmayan hesap: ${what}.`
    case 'not_postable':
      return `Bu hesaba kayıt yapılamaz (alt hesabı seçin): ${what}.`
  }
  if (err.status === 401) return 'Oturumun süresi dolmuş; sayfayı yenileyip yeniden girin.'
  if (err.status === 403) return 'Bu işlem için yetkiniz yok (servis reddetti).'
  if (err.status === 404) return `Kayıt bulunamadı${what ? `: ${what}` : ''}.`
  if (err.status === 409) return `Çakışma: ${what || 'aynı kayıt zaten var'}.`
  if (err.status === 400 || err.status === 422) return `Servis kabul etmedi: ${what}.`
  return `Servis yanıt vermedi${what ? `: ${what}` : ''}.`
}

/** What blocked a run, or (when nothing blocks) everything it said; `books_off` is the normal state, not news. */
const lines = (ps: Problem[]) => (blocking(ps).length ? blocking(ps) : ps.filter((p) => p.code !== 'books_off')).map(problemText)

/** A run that wrote what it should: no blocking problem, and its entry unless the books are not open. */
const done = (r: { entry: unknown; problems: Problem[] }) =>
  !hasBlocking(r.problems) && (!!r.entry || r.problems.some((p) => p.code === 'books_off'))

const raised = (i: RaisedInvoice): RaisedInvoice => ({
  id: i.id, number: i.number, number_text: i.number_text, customer_id: i.customer_id, currency: i.currency,
  total_cents: i.total_cents, amount_paid_cents: i.amount_paid_cents, issued_at: i.issued_at,
})

export async function recordPaymentAction(_: PaymentFormState, f: FormData): Promise<PaymentFormState> {
  const d = readDraft(String(f.get('draft') ?? ''))
  if (!d) return { error: 'Form okunamadı; paneli kapatıp yeniden açın.' }
  if (!d.customer) return { error: 'Cari seçin.' }

  const ctx = await requireCtx('/app/payments?panel=new')
  const clients = flowClients(ctx)

  // 1. The sale, when there is no invoice yet.
  let invoice: RaisedInvoice | null = null
  let saleEntry = false
  const sale = recordSaleInput(d)
  if (sale) {
    try {
      const r = await recordSale(clients, sale)
      if (!r.invoice || !done(r)) {
        return { error: 'Satış kaydedilmedi; hiçbir şey yazılmadı.', problems: lines(r.problems) }
      }
      invoice = raised(r.invoice)
      saleEntry = !!r.entry
    } catch (e) {
      return { error: `Satış kaydedilemedi. ${explain(e)}` }
    }
  }

  // 2. The payment: pay-service, the invoices it settles, the bank entry.
  const half = invoice
    ? `Fatura kesildi (no ${invoiceNo(invoice) ?? invoice.id})${saleEntry ? ' ve satış fişi kaydedildi' : ''}; tahsilat kaydedilmedi.`
    : ''
  let entryId: string | null
  let advance = false
  try {
    const r = await recordPayment(clients, recordPaymentInput(d, invoice?.id))
    if (!r.payment || !done(r)) {
      if (invoice) revalidatePath('/', 'layout')
      return {
        error: invoice
          ? `${half} Sorunu giderip yeniden kaydedin: aynı faturaya tahsilat girilir, ikinci fatura kesilmez.`
          : r.payment
            ? 'Ödeme pay-service\'e kaydedildi ama faturalara işlenmedi ve fiş girilmedi. Sorunu giderip yeniden kaydedin; aynı ödeme tamamlanır.'
            : 'Tahsilat kaydedilmedi; hiçbir şey yazılmadı.',
        problems: lines(r.problems),
        ...(invoice ? { invoice } : {}),
      }
    }
    entryId = r.entry?.id ?? null
    advance = !!r.entry && ((r.plan?.remainder ?? 0) > 0 || !!r.entry.flagged)
  } catch (e) {
    if (invoice) revalidatePath('/', 'layout')
    return {
      error: invoice
        ? `${half} ${explain(e)} Yeniden kaydedin: aynı faturaya tahsilat girilir, ikinci fatura kesilmez.`
        : `Tahsilat tamamlanamadı. ${explain(e)} Yeniden kaydederseniz yarım kalan iş tamamlanır, ikinci kez yazılmaz.`,
      ...(invoice ? { invoice } : {}),
    }
  }

  // The bank line the panel was opened for: matched to the entry, so the slip's question closes.
  // The payment stands either way; a refusal only leaves the line to match by hand.
  let matched: boolean | null = null
  if (d.movement && entryId) {
    matched = await ctx.ledger.match(d.movement, { entry_id: entryId }).then(() => true, () => false)
  }
  revalidatePath('/', 'layout')
  const q = new URLSearchParams({ saved: '1', ...(entryId ? { entry: entryId } : {}) })
  if (matched !== null) q.set('m', matched ? '1' : '0')
  if (invoice) q.set('no', invoiceNo(invoice) ?? invoice.id)
  if (advance) q.set('adv', '1')
  redirect(`/payments?${q}`)
}
