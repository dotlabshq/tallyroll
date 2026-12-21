// Tahsilatlar: payments received, from pay-service, and "Yeni tahsilat": the person (or the agent,
// with tallyroll_record_payment) records "ABC paid 500 TL" in one step. @tallyroll/flows charges
// pay-service, records the payment on the invoices it settles and posts the 102 / 120 entry
// itself (decision 16), so the entry is no longer a separate step for the agent. The Fiş column
// shows which payments have their entry (`pay:<payment id>`); one recorded elsewhere without it
// says "defterde yok". With the organization's books not open (decision 18) a payment is charged
// and recorded on its invoices only: no entry, no cash account, no Fiş column.

import { movementPrefill, type MovementPrefill } from '@/lib/movement-prefill'
import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table } from '@baseworks/ui'
import type { CatalogClient } from '@baseworks/catalog'
import type { Invoice, InvoiceClient } from '@baseworks/invoice'
import type { LedgerClient } from '@baseworks/ledger/client'
import { invoiceNo, accountsOf, bookedValue, booksOf, invoicePaymentReference, packFor, paymentEntryId, saleEntryId, withCustomerAccounts, withProductBooks, type InvoiceLike, type ProductLike } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { entryHref } from '@/lib/flows'
import { money, trTime } from '@/lib/format'
import { allCaris } from '@/lib/cari'
import { paginate } from '@/lib/paging'
import { Pager } from '@/components/pager'
import { PaymentPanel } from '@/components/payment-panel'
import type { PaymentBooks, PaymentCustomer } from '@/components/payment-form'
import { recordPaymentAction } from './actions'
import './payments.css'

export const dynamic = 'force-dynamic'

const PROVIDER: Record<string, string> = { manual: 'Elle', mock: 'Deneme', stripe: 'Stripe' }

/** Every invoice of the organization, a service page (200) at a time. */
async function allInvoices(invoice: InvoiceClient): Promise<Invoice[]> {
  const out: Invoice[] = []
  for (let offset = 0; ; offset += 200) {
    const page = await invoice.list({ limit: 200, offset })
    out.push(...page)
    if (page.length < 200) return out
  }
}

/** Which invoices each payment was recorded on (`pay:<payment id>` references), in one page-through. */
async function paidInvoices(invoice: InvoiceClient): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (let offset = 0; ; offset += 500) {
    const rows = await invoice.transactions({ limit: 500, offset })
    for (const t of rows) {
      if (!t.reference) continue
      const list = out.get(t.reference) ?? []
      if (!list.includes(t.invoice_id)) list.push(t.invoice_id)
      out.set(t.reference, list)
    }
    if (rows.length < 500) return out
  }
}

/** The ids of every bank entry, in one page-through (not one call per row). */
async function bankEntryIds(ledger: LedgerClient): Promise<Set<string>> {
  const ids = new Set<string>()
  let offset: number | null = 0
  while (offset !== null) {
    const r: { entries: Array<{ id: string }>; next_offset: number | null } = await ledger.entriesPage({ source: 'bank', limit: 10000, offset })
    for (const e of r.entries) ids.add(e.id)
    offset = r.next_offset
  }
  return ids
}

async function allProducts(catalog: CatalogClient): Promise<ProductLike[]> {
  const out: ProductLike[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await catalog.list({ limit: 500, offset })
    // Only what the planner reads: the price and the product's books.
    for (const p of page) out.push({ id: p.id, name: p.name, price_cents: p.price_cents, currency: p.currency, metadata: withProductBooks(undefined, booksOf(p)) })
    if (page.length < 500) return out
  }
}

/** An invoice as the planner needs it; lines left out (a payment does not read them). */
const asOpen = (i: Invoice): InvoiceLike => ({
  id: i.id, number: i.number, number_text: i.number_text, status: i.status, customer_id: i.customer_id, currency: i.currency, lines: [],
  total_cents: i.total_cents, amount_paid_cents: i.amount_paid_cents, issued_at: i.issued_at, created_at: i.created_at,
})

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ panel?: string; cari?: string; invoice?: string; movement?: string; saved?: string; entry?: string; no?: string; adv?: string; p?: string; m?: string }>
}) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/payments')
  const { pay, invoice, ledger, customers, catalog } = ctx
  const panelOpen = sp.panel === 'new' || !!sp.cari || !!sp.invoice || !!sp.movement
  const booksOn = await booksAreOpen(ctx)

  const [list, invoices, posted, applied] = await Promise.all([
    pay.list(),
    allInvoices(invoice).catch(() => [] as Invoice[]),
    // Which payments have their entry; nothing to ask with the books not open.
    booksOn ? bankEntryIds(ledger).catch(() => null) : Promise.resolve(new Set<string>()),
    paidInvoices(invoice).catch(() => new Map<string, string[]>()),
  ])
  list.sort((a, b) => b.created_at - a.created_at)
  const pg = paginate(list, sp.p)
  const byId = new Map(invoices.map((i) => [i.id, i]))
  const invoiceLabel = (id: string) => {
    const i = byId.get(id)
    return i && invoiceNo(i) ? `#${invoiceNo(i)}` : id
  }

  // The panel's books, only when it is open: caris, chart, products and open invoices per cari.
  let books: PaymentBooks | null = null
  let prefill: MovementPrefill | null = null
  let lineGone = false
  if (panelOpen) {
    const [caris, chart, settings, products, pendingLines] = await Promise.all([
      allCaris(customers),
      booksOn ? ledger.accounts().catch(() => []) : Promise.resolve([]),
      booksOn ? ledger.settings().catch(() => ({ functional_currency: 'TRY' })) : Promise.resolve({ functional_currency: 'TRY' }),
      allProducts(catalog).catch(() => [] as ProductLike[]),
      // The bank line the panel was opened for (Yeşil şerit's question slip), still waiting to be explained.
      booksOn && sp.movement ? ledger.movements({ state: 'pending', limit: 10000 }).catch(() => []) : Promise.resolve([]),
    ])
    const line = sp.movement ? pendingLines.find((m) => m.id === sp.movement) : undefined
    prefill = line ? movementPrefill(line, caris) : null
    lineGone = !!sp.movement && !line
    const open: Record<string, InvoiceLike[]> = {}
    for (const i of invoices) {
      if (i.status !== 'finalized' || i.total_cents - i.amount_paid_cents <= 0) continue
      ;(open[i.customer_id] ??= []).push(asOpen(i))
    }
    // A foreign open invoice's booked value, read from its sale entry (few invoices, one call each).
    const booked: NonNullable<PaymentBooks['booked']> = {}
    const pack = packFor()
    await Promise.all(
      Object.values(open)
        .flat()
        .filter((i) => booksOn && i.currency !== settings.functional_currency)
        .map(async (i) => {
          const e = await ledger.entry(saleEntryId(i.id)).catch(() => null)
          const b = e ? bookedValue(pack, e, i.currency) : null
          if (b) booked[i.id] = b
        }),
    )
    books = {
      books: booksOn,
      booked,
      chart: chart.map((a) => ({ code: a.code, name: a.name, postable: a.postable, currency: a.currency })),
      functional: settings.functional_currency,
      customers: caris
        .map((c): PaymentCustomer => ({ id: c.id, name: c.name, currency: c.currency ?? null, metadata: withCustomerAccounts(undefined, accountsOf(c)) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
      open,
      products: products.sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    }
  }

  const keep = sp.p && sp.p !== '1' ? `p=${sp.p}` : ''
  const listHref = keep ? `/payments?${keep}` : '/payments'
  const newHref = `/payments?${keep ? `${keep}&` : ''}panel=new`

  return (
    <div className="stack">
      <PageHead
        title="Tahsilatlar"
        actions={
          <Link className="btn" href={newHref} scroll={false}>
            Yeni tahsilat
          </Link>
        }
      >
        {booksOn ? (
          <>
            Alınan ödemeler. “Yeni tahsilat” ödemeyi pay-service&apos;e yazar, kapattığı faturalara işler ve banka fişini (102 / 120)
            girer; faturası olmayan bir satışın faturasını da aynı anda keser. Ajanınız aynısını{' '}
            <span className="mono">tallyroll_record_payment</span> ile yapar; fiş ayrıca girilmez.
          </>
        ) : (
          <>
            Alınan ödemeler. “Yeni tahsilat” ödemeyi pay-service&apos;e yazar ve kapattığı faturalara işler; faturası olmayan bir
            satışın faturasını da aynı anda keser. Ajanınız aynısını <span className="mono">tallyroll_record_payment</span> ile yapar.
          </>
        )}
      </PageHead>

      {sp.saved && (
        <Attention>
          Tahsilat kaydedildi{sp.no ? `, fatura no ${sp.no} kesildi` : ''}.{' '}
          {sp.entry && <Link href={entryHref(sp.entry)}>Fişi göster</Link>}
          {sp.entry && ' · '}
          <Link href="/invoices">Faturalar</Link>
          {sp.m === '1' && (
            <>
              <br />
              <span className="cell-sub">Banka satırı bu fişle eşlendi; şeritteki soru kapandı.</span>
            </>
          )}
          {sp.m === '0' && (
            <>
              <br />
              <span className="cell-sub">Banka satırı fişle eşlenemedi; şeritteki soru açık kaldı, Fişler ekranından eşleyin.</span>
            </>
          )}
          {sp.adv && (
            <>
              <br />
              <span className="cell-sub">Tutarın bir kısmı hiçbir faturayı kapatmadı; alınan avansa yazıldı ve fiş işaretlendi.</span>
            </>
          )}
        </Attention>
      )}
      {booksOn && posted === null && <Attention tone="warn">Defter okunamadı; hangi tahsilatın fişi olduğu gösterilemiyor.</Attention>}

      <Card title={`${pg.total} tahsilat`}>
        <Table columns={['Tarih', 'Cari', 'Tutar', 'Yol', 'Fatura', ...(booksOn ? ['Fiş'] : []), 'Durum']} note="Henüz tahsilat yok. “Yeni tahsilat” ile ekleyin.">
          {pg.rows.map((p) => {
            const entry = paymentEntryId(p.id)
            const on = applied.get(invoicePaymentReference(p.id)) ?? (p.invoice_id ? [p.invoice_id] : [])
            return (
              <tr key={p.id}>
                <td>{trTime(p.created_at)}</td>
                <td>{p.customer_name ?? <span className="cell-sub">{p.customer_id}</span>}</td>
                <td className="num">{money(p.amount_cents, p.currency)}</td>
                <td>{PROVIDER[p.provider] ?? p.provider}</td>
                <td className="mono cell-sub">{on.map(invoiceLabel).join(', ')}</td>
                {booksOn && <td>
                  {posted === null ? (
                    <span className="cell-sub">—</span>
                  ) : posted.has(entry) ? (
                    <Link href={entryHref(entry)}>Fiş</Link>
                  ) : p.status === 'succeeded' ? (
                    <Pill tone="warn">defterde yok</Pill>
                  ) : null}
                </td>}
                <td>
                  {p.status === 'succeeded' ? (
                    <Pill tone="ok">alındı</Pill>
                  ) : (
                    <Pill tone="crit">başarısız{p.failure_reason ? `: ${p.failure_reason}` : ''}</Pill>
                  )}
                </td>
              </tr>
            )
          })}
        </Table>
        <Pager p={pg} href={(n) => (n > 1 ? `/payments?p=${n}` : '/payments')} unit="tahsilat" />
      </Card>

      {lineGone && <Attention tone="warn">Bu banka hareketi artık bekleyenler arasında değil; panel boş açıldı.</Attention>}
      <PaymentPanel
        open={panelOpen}
        closeHref={listHref}
        action={recordPaymentAction}
        books={books}
        initial={{ ...(sp.cari ? { customer: sp.cari } : {}), ...(sp.invoice ? { invoice: sp.invoice } : {}), ...(prefill ? { movement: prefill } : {}) }}
      />
    </div>
  )
}
