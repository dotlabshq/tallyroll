'use server'

// Giderler's writes, from its two panels. "Hetzner's invoice came, 50 USD" (Yeni gider) goes
// through `recordExpense`; "we paid NameSilo 30 USD" (Ödeme yap) through `recordSupplierPayment`,
// both from @tallyroll/flows (decisions 16 and 17). The package opens and links the supplier's
// payable (or advances) account when it has none, posts the entry and remembers the supplier's
// usual account and VAT rate; this file only reads the panel's draft and says what came back.
// Both runners are keyed: the same supplier invoice (supplier + document no) or the same open
// draft is never posted twice, so saving again after a failure is safe.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { recordExpense, recordSupplierPayment, type ExpenseResult, type Problem, type SupplierPaymentResult } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { flowClients } from '@/lib/flows'
import { blocking, problemText, warnings } from '@/lib/flow-text'
import { readExpenseDraft, readPayoutDraft, recordExpenseInput, recordPayoutInput } from './draft'

export interface ExpenseFormState {
  error?: string
  /** The package's problems, as text; blocking ones first. */
  problems?: { text: string; blocking: boolean }[]
}

const SERVICE: Record<string, string> = {
  LedgerError: 'ledger-service',
  CustomersError: 'customers-service',
}

/** A shared service refused or did not answer: say which, in Turkish. */
function explain(e: unknown): string {
  const err = e as { name?: string; status?: number; code?: string; message?: string }
  const who = (err.name && SERVICE[err.name]) || 'Servis'
  switch (err.code) {
    case 'period_closed':
      return 'Bu tarih kapalı bir döneme düşüyor. Tarihi değiştirin ya da Dönemler ekranından dönemi açın.'
    case 'unbalanced':
      return 'ledger-service fişi dengede bulmadı; kayıt yapılmadı.'
    case 'currency_mismatch':
      return `Döviz uyuşmuyor (ledger-service): ${err.message ?? 'dövizli hesaba kendi dövizinde satır girilmeli'}.`
    case 'unknown_account':
      return `Hesap planında olmayan hesap (ledger-service): ${err.message ?? ''}`
    case 'not_postable':
      return `Bu hesaba kayıt yapılamaz (ledger-service): ${err.message ?? ''}`
  }
  if (err.status === 401) return 'Oturumun süresi dolmuş; sayfayı yenileyip yeniden girin.'
  if (err.status === 403) return `Bu işlem için yetkiniz yok (${who} reddetti).`
  if (err.status === 404) return `Kayıt bulunamadı (${who}).`
  if (err.status === 409) return `Çakışma (${who}): ${err.message ?? err.code ?? 'aynı kayıt zaten var'}.`
  if (err.status === 400 || err.status === 422) return `${who} kabul etmedi: ${err.message ?? err.code}.`
  return `${who} yanıt vermedi${err.message ? `: ${err.message}` : ''}.`
}

const texts = (ps: Problem[]) => [...blocking(ps), ...warnings(ps)].map((p) => ({ text: problemText(p), blocking: p.blocking }))

/**
 * The bank line the panel was opened for (Yeşil şerit's question slip): matched to the new entry,
 * so the question closes. The entry stands either way; a refusal only leaves the line to match by hand.
 */
async function matchLine(ledger: { match(id: string, body: { entry_id: string }): Promise<unknown> }, movement: string | undefined, entryId: string): Promise<boolean | null> {
  if (!movement) return null
  try {
    await ledger.match(movement, { entry_id: entryId })
    return true
  } catch {
    return false
  }
}

/** Warnings worth repeating after the redirect (an account that was opened, a payment that went to advances). */
function savedHref(kind: 'expense' | 'payout' | 'dup', entryId: string, ps: Problem[], matched: boolean | null = null): string {
  const q = new URLSearchParams({ saved: kind, entry: entryId })
  if (matched !== null) q.set('m', matched ? '1' : '0')
  const w = [...new Set(warnings(ps).map((p) => p.code))].filter((c) => c !== 'already_recorded')
  if (w.length) q.set('w', w.join(','))
  return `/expenses?${q}`
}

/** Yeni gider: the hidden `draft` field is the panel's `ExpenseDraft`. */
export async function recordExpenseAction(_: ExpenseFormState, f: FormData): Promise<ExpenseFormState> {
  const d = readExpenseDraft(String(f.get('draft') ?? ''))
  if (!d) return { error: 'Form okunamadı; paneli kapatıp yeniden açın.' }
  if (!d.lines.length) return { error: 'En az bir satır gerekli.' }

  const ctx = await requireCtx('/app/expenses?panel=new')
  let r: ExpenseResult
  try {
    r = await recordExpense(flowClients(ctx), recordExpenseInput(d))
  } catch (e) {
    return { error: `Gider kaydedilemedi. ${explain(e)} Yeniden kaydederseniz aynı fatura ikinci kez yazılmaz.` }
  }
  if (!r.entry) return { error: 'Gider kaydedilmedi; hiçbir şey yazılmadı.', problems: texts(r.problems) }
  revalidatePath('/expenses')
  // The same supplier invoice was entered before: show that entry's row and say so.
  const dup = r.problems.some((p) => p.code === 'already_recorded')
  const matched = await matchLine(ctx.ledger, d.movement, r.entry.id)
  revalidatePath('/', 'layout')
  redirect(savedHref(dup ? 'dup' : 'expense', r.entry.id, r.problems, matched))
}

/** Ödeme yap: the hidden `draft` field is the panel's `PayoutDraft`. */
export async function recordSupplierPaymentAction(_: ExpenseFormState, f: FormData): Promise<ExpenseFormState> {
  const d = readPayoutDraft(String(f.get('draft') ?? ''))
  if (!d) return { error: 'Form okunamadı; paneli kapatıp yeniden açın.' }
  if (!d.supplier) return { error: 'Tedarikçi seçin.' }

  const ctx = await requireCtx('/app/expenses?panel=pay')
  let r: SupplierPaymentResult
  try {
    // A supplier payment also reads a balance: the real ledger client has it (`SupplierPaymentClients`).
    r = await recordSupplierPayment({ ...flowClients(ctx), ledger: ctx.ledger }, recordPayoutInput(d))
  } catch (e) {
    return { error: `Ödeme kaydedilemedi. ${explain(e)} Yeniden kaydederseniz aynı ödeme ikinci kez yazılmaz.` }
  }
  if (!r.entry) return { error: 'Ödeme kaydedilmedi; hiçbir şey yazılmadı.', problems: texts(r.problems) }
  revalidatePath('/expenses')
  const ps = r.entry.flagged && !r.problems.some((p) => p.code === 'advance_paid')
    ? [...r.problems, { code: 'advance_paid' as const, message: '', blocking: false }]
    : r.problems
  const matched = await matchLine(ctx.ledger, d.movement, r.entry.id)
  revalidatePath('/', 'layout')
  redirect(savedHref('payout', r.entry.id, ps, matched))
}
