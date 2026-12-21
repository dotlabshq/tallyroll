'use server'

// Yeşil şerit's answers to its question slips (decision 19). Each writes through the owning
// service's own way and then returns to the same place on the paper, the settled trail marked:
//
//   flagged_entry      "Kayıt doğru": ledger-service has no "clear the flag", so the entry is
//                      reversed on its own date and posted again with the same lines, source,
//                      reference, payee and description, without the flag (lib/entries.ts, the same
//                      function as Fişler's Düzelt). A closed period refuses; the slip says so.
//   unposted_invoice   "Deftere işle": @tallyroll/flows' postInvoice, the function behind Faturalar's
//                      postInvoiceAction (that action redirects to Faturalar; this one comes back).
//   unmatched_movement one invoice: @tallyroll/flows' recordPayment with that invoice, then the bank
//                      line is matched to the payment's entry.
//
// `back` is the page's own link (a path starting with "/"); anything else goes home. `mark` (the question's date)
// comes back as `done=`: that stripe is marked. A day, not a trail: "Kayıt doğru" makes a new entry.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { hasBlocking, postInvoice, recordPayment } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { flowClients } from '@/lib/flows'
import { problemText } from '@/lib/flow-text'
import { explainLedger, SOURCES, writeEntry, type Source } from '@/lib/entries'

export interface SlipResult {
  error?: string
}

const safe = (back: string) => (back.startsWith('/') && !back.startsWith('//') ? back : '/')
const marked = (back: string, id: string) => {
  const u = new URL(safe(back), 'http://x')
  u.searchParams.set('done', id)
  return `${u.pathname}${u.search}`
}

/** "Kayıt doğru": the flagged entry, posted again as it is, without the flag. */
export async function confirmEntry(entryId: string, mark: string, back: string): Promise<SlipResult> {
  const { ledger } = await requireCtx('/app')
  let orig
  try {
    orig = await ledger.entry(entryId)
  } catch (e) {
    return { error: `Kayıt okunamadı. ${explainLedger(e)}` }
  }
  if (orig.reversed_by) return { error: 'Bu kayıt zaten ters kaydedilmiş; Fişler ekranından bakın.' }
  if (!orig.flagged) {
    revalidatePath('/')
    redirect(marked(back, mark))
  }
  const source: Source = SOURCES.includes(orig.source as Source) ? (orig.source as Source) : 'manual'
  // The same id on a retry is the same entry: answering twice never posts twice.
  const r = await writeEntry(ledger, {
    id: `${orig.id}:dogru`,
    date: orig.date,
    source,
    lines: orig.lines,
    ...(orig.description ? { description: orig.description } : {}),
    ...(orig.payee ? { payee: orig.payee } : {}),
    ...(orig.source_ref ? { source_ref: orig.source_ref } : {}),
    replaces: orig.id,
    reason: 'İşaret kaldırıldı: kayıt doğru',
  })
  if (!r.ok) {
    const code = (r.cause as { code?: string }).code
    if (code === 'period_closed') return { error: 'Bu kayıt kapalı bir dönemde; işaret ancak dönem yeniden açılırsa kaldırılabilir. Mali müşavirinize sorun.' }
    if (r.stage === 'reverse') return { error: `İşaret kaldırılamadı, hiçbir şey değişmedi. ${explainLedger(r.cause)}` }
    revalidatePath('/')
    return { error: `Asıl kayıt ters kaydedildi ama yeniden yazılamadı. Fişler ekranından tamamlayın. ${explainLedger(r.cause)}` }
  }
  revalidatePath('/', 'layout')
  redirect(marked(back, mark))
}

/** "Deftere işle": the invoice's entry, when nothing blocks it. */
export async function postInvoiceFromSheet(invoiceId: string, mark: string, back: string): Promise<SlipResult> {
  const ctx = await requireCtx('/app')
  let r
  try {
    r = await postInvoice(flowClients(ctx), invoiceId)
  } catch (e) {
    return { error: `Fatura deftere işlenemedi. ${explainLedger(e)}` }
  }
  if (!r.entry) {
    const why = r.problems.filter((p) => p.blocking).map(problemText)
    return { error: `Fatura deftere işlenmedi; hiçbir şey yazılmadı.${why.length ? ` ${why.join(' ')}` : ''}` }
  }
  revalidatePath('/', 'layout')
  redirect(marked(back, mark))
}

/** A bank line is this invoice's payment: record it through the package, then match the line to its entry. */
export async function matchMovement(movementId: string, invoiceId: string, mark: string, back: string): Promise<SlipResult> {
  const ctx = await requireCtx('/app')
  const { ledger } = ctx
  let mv
  let inv
  try {
    ;[mv, inv] = await Promise.all([
      ledger.movements({ state: 'pending', limit: 10000 }).then((ms) => ms.find((m) => m.id === movementId)),
      ctx.invoice.get(invoiceId),
    ])
  } catch (e) {
    return { error: `Kayıtlar okunamadı. ${explainLedger(e)}` }
  }
  if (!mv) return { error: 'Bu banka hareketi artık bekleyenler arasında değil; sayfayı yenileyin.' }
  if (mv.amount <= 0) return { error: 'Bu hareket para çıkışı; bir faturanın tahsilatı olamaz.' }
  if (mv.currency !== inv.currency) return { error: `Hareket ${mv.currency}, fatura ${inv.currency}: para birimleri uyuşmuyor.` }
  let r
  try {
    r = await recordPayment(flowClients(ctx), {
      customer: inv.customer_id,
      amount: mv.amount,
      currency: mv.currency,
      date: mv.date,
      cash_account: mv.bank_account,
      invoice_ids: [invoiceId],
      idempotency_key: `movement:${mv.id}`,
      reference: mv.description.slice(0, 120),
      method: 'bank_transfer',
    })
  } catch (e) {
    return { error: `Tahsilat kaydedilemedi. ${explainLedger(e)}` }
  }
  if (!r.payment || hasBlocking(r.problems) || !r.entry) {
    const why = r.problems.filter((p) => p.blocking).map(problemText)
    return { error: `Tahsilat kaydedilmedi.${why.length ? ` ${why.join(' ')}` : ''}` }
  }
  try {
    await ledger.match(mv.id, { entry_id: r.entry.id })
  } catch (e) {
    revalidatePath('/', 'layout')
    return { error: `Tahsilat kaydedildi, banka satırı fişle eşlenemedi. Banka ekranından eşleyin. ${explainLedger(e)}` }
  }
  revalidatePath('/', 'layout')
  redirect(marked(back, mark))
}
