'use server'

// Faturalar's writes. A sale (Yeni satış) goes through `recordSale` and an invoice with no entry
// through `postInvoice`, both from @tallyroll/flows (decision 16): the package opens the customer's
// receivable when it has none, creates and finalizes the invoice and posts the entry; tallyroll's
// screen only reads the form and says what came back. The agent does the same through
// tallyroll_record_sale and tallyroll_post_invoice. With the organization's books not open a sale is
// its invoice alone (`entry: null`, the non-blocking `books_off`; decision 18): saved, no entry link.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { invoiceNo, hasBlocking, postInvoice, recordSale, type InvoiceOverrides, type PostInvoiceResult, type Problem, type SaleResult } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { flowClients } from '@/lib/flows'
import { blocking, problemText, warnings } from '@/lib/flow-text'
import { isOverrides, isSaleDraft } from './drafts'

export interface FlowFormState {
  error?: string
  /** The package's problems, as text; blocking ones first. */
  problems?: { text: string; blocking: boolean }[]
}

const SERVICE: Record<string, string> = {
  InvoiceError: 'invoice-service',
  LedgerError: 'ledger-service',
  CustomersError: 'customers-service',
  CatalogError: 'catalog-service',
}

function explain(e: unknown): string {
  const err = e as { name?: string; status?: number; code?: string; message?: string }
  const who = (err.name && SERVICE[err.name]) || 'Servis'
  switch (err.code) {
    case 'period_closed':
      return 'Satış tarihi kapalı bir döneme düşüyor. Tarihi değiştirin ya da Dönemler ekranından dönemi açın.'
    case 'unbalanced':
      return 'ledger-service fişi dengede bulmadı; kayıt yapılmadı.'
    case 'currency_mismatch':
      return `Döviz uyuşmuyor (ledger-service): ${err.message ?? 'dövizli hesaba kendi dövizinde satır girilmeli'}.`
    case 'unknown_account':
      return `Hesap planında olmayan hesap (ledger-service): ${err.message ?? ''}`
    case 'not_postable':
      return `Bu hesaba kayıt yapılamaz (ledger-service): ${err.message ?? ''}`
  }
  if (err.status === 403) return `Bu işlem için yetkiniz yok (${who} reddetti).`
  if (err.status === 404) return `Kayıt bulunamadı (${who}); silinmiş ya da başka organizasyonda olabilir.`
  if (err.status === 409) return `Çakışma (${who}): ${err.message ?? err.code ?? 'aynı kayıt zaten var'}.`
  if (err.status === 400 || err.status === 422) return `${who} kabul etmedi: ${err.message ?? err.code}.`
  return `${who} yanıt vermedi${err.message ? `: ${err.message}` : ''}.`
}

const texts = (ps: Problem[]) => [...blocking(ps), ...warnings(ps)].map((p) => ({ text: problemText(p), blocking: p.blocking }))

/** Warnings worth repeating after the redirect (the receivable that was opened, a reused invoice); not `books_off`, the normal state. */
const kept = (ps: Problem[]) => {
  const w = [...new Set(warnings(ps).map((p) => p.code).filter((c) => c !== 'books_off'))]
  return w.length ? `&w=${w.join(',')}` : ''
}

const savedHref = (kind: 'sale' | 'posted', number: string | null | undefined, entryId: string | null, ps: Problem[]) =>
  `/invoices?saved=${kind}&no=${number ?? ''}${entryId ? `&entry=${encodeURIComponent(entryId)}` : ''}${kept(ps)}`

/** Yeni satış: the hidden `sale` field is the panel's `SaleDraft`. */
export async function recordSaleAction(_: FlowFormState, f: FormData): Promise<FlowFormState> {
  let d: unknown
  try {
    d = JSON.parse(String(f.get('sale') ?? ''))
  } catch {
    return { error: 'Form okunamadı.' }
  }
  if (!isSaleDraft(d)) return { error: 'Form okunamadı.' }
  if (!d.lines.length) return { error: 'En az bir satır gerekli.' }

  const ctx = await requireCtx('/app/invoices')
  let r: SaleResult
  try {
    r = await recordSale(flowClients(ctx), {
      customer: d.customer,
      lines: d.lines,
      price_includes_vat: d.price_includes_vat,
      currency: d.currency,
      date: d.date,
      idempotency_key: d.idempotency_key,
      ...(d.rate !== undefined ? { rate: d.rate } : {}),
      ...(d.due_date ? { due_date: d.due_date } : {}),
      ...(d.external_number ? { external_number: d.external_number } : {}),
    })
  } catch (e) {
    // A run can stop after the invoice was created; saving again with the same draft finds it.
    return { error: `${explain(e)} Fatura kesildiyse tekrar kaydedince aynı fatura kullanılır; kesilip deftere işlenmediyse “Deftere işlenmemiş faturalar” listesinde görünür.` }
  }
  const booksOff = r.problems.some((p) => p.code === 'books_off')
  if (!r.invoice || hasBlocking(r.problems) || (!r.entry && !booksOff)) {
    return { error: 'Satış kaydedilmedi; hiçbir şey yazılmadı.', problems: texts(r.problems.filter((p) => p.code !== 'books_off')) }
  }
  revalidatePath('/invoices')
  redirect(savedHref('sale', invoiceNo(r.invoice), r.entry?.id ?? null, r.problems))
}

/**
 * Deftere işle: the entry of an invoice that exists. The hidden `overrides` field, when there is
 * one, is what the person gave in the post panel (books for unmapped lines, VAT inclusion, rate).
 */
export async function postInvoiceAction(id: string, _: FlowFormState, f: FormData): Promise<FlowFormState> {
  let overrides: InvoiceOverrides | undefined
  const raw = f.get('overrides')
  if (typeof raw === 'string' && raw) {
    let o: unknown
    try {
      o = JSON.parse(raw)
    } catch {
      return { error: 'Form okunamadı.' }
    }
    if (!isOverrides(o)) return { error: 'Form okunamadı.' }
    overrides = o
  }

  const ctx = await requireCtx('/app/invoices')
  let r: PostInvoiceResult
  try {
    r = await postInvoice(flowClients(ctx), id, overrides)
  } catch (e) {
    return { error: explain(e) }
  }
  if (!r.entry) return { error: 'Fatura deftere işlenmedi; hiçbir şey yazılmadı.', problems: texts(r.problems) }
  revalidatePath('/invoices')
  redirect(savedHref('posted', r.invoice ? invoiceNo(r.invoice) : null, r.entry.id, r.problems))
}
