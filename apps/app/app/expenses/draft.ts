// Giderler's drafts: what the two panels ("Yeni gider", "Ödeme yap") send in their hidden `draft`
// field, and how each becomes the input of @tallyroll/flows. The same functions feed the browser's
// live preview (`planExpense`, `planSupplierPayment`) and the server actions' runners
// (`recordExpense`, `recordSupplierPayment`), so the preview is the plan the server will run.
// Nothing here is an accounting rule: accounts, VAT, reverse charge, rounding and the entry's
// identity are the package's. Safe to import from client components; no `@/` imports, so a plain
// node script (`node --experimental-strip-types`) can load it too.

import {
  planExpense, planSupplierPayment,
  type ChartAccount, type CustomerLike, type ExpenseInput, type ExpenseLine, type ExpensePlan, type RecordExpenseInput,
  type RecordSupplierPaymentInput, type RulePack, type SupplierPaymentInput, type SupplierPaymentPlan,
} from '@tallyroll/flows'
import { codeOf, parseMinor, rateOf } from '../invoices/drafts.ts'

/** What the page hands both panels; the runners read the same from the services. */
export interface ExpenseBooks {
  chart: ChartAccount[]
  functional: string
  /** Every cari, suppliers first; metadata holds only what the planners read (linked accounts, expense defaults). */
  suppliers: Array<CustomerLike & { currency: string | null }>
  /**
   * By cari id, then currency: what its payable account holds (credit-positive minor units), from
   * one trial balance. The functional figure is the payable's whole functional value; a foreign
   * one counts only the lines in that currency, as `prepareSupplierPayment` reads it.
   */
  owed: Record<string, Record<string, number>>
}

/** A trial-balance row as far as `heldBy` reads it (ledger-service's `TrialBalanceRow` is one). */
export interface TbRow {
  code: string
  debit_balance: number
  credit_balance: number
  /** Debit-positive, per foreign currency. */
  currency_balances?: Record<string, number>
}

/**
 * What the given accounts (and their sub-accounts) hold in a trial balance's leaf rows,
 * credit-positive: the functional figure under the functional code, each foreign currency's
 * lines under its own. Reading a report, not a rule: a payable holds what is owed.
 */
export function heldBy(accounts: string[], rows: TbRow[], functional: string): Record<string, number> {
  const out: Record<string, number> = {}
  if (!accounts.length) return out
  const under = (code: string, root: string) => code === root || code.startsWith(`${root}.`)
  for (const r of rows) {
    if (!accounts.some((a) => under(r.code, a))) continue
    out[functional] = (out[functional] ?? 0) + r.credit_balance - r.debit_balance
    for (const [c, v] of Object.entries(r.currency_balances ?? {})) if (c !== functional) out[c] = (out[c] ?? 0) - v
  }
  return out
}

// ── Yeni gider ──────────────────────────────────────────────────────────────────────────────────

/** One line as the panel holds it (typed text). */
export interface ExpenseRow {
  key: number
  description: string
  /** "770.01 Kira" or "770.01": the first word is the code. */
  account: string
  vatRate: number
  /** "191.01.020 …" or ""; empty means the package's suggestion for the rate. */
  vatAccount: string
  amount: string
}

export interface ExpenseForm {
  /** customers-service id; empty with `noSupplier`. */
  supplier: string
  /** "Tedarikçisiz, peşin ödendi": no supplier, `paidFrom` required. */
  noSupplier: boolean
  documentNo: string
  date: string
  currency: string
  rate: string
  rows: ExpenseRow[]
  includesVat: boolean
  reverseCharge: boolean
  /** "Peşin ödendi". */
  paid: boolean
  paidFrom: string
}

/** What the panel sends: `RecordExpenseInput` with the supplier's id, keyed by the open draft. */
export interface ExpenseDraft {
  /** One per open draft: the entry's identity when there is no supplier invoice number. */
  key: string
  supplier?: string
  document_no?: string
  date: string
  currency: string
  rate?: string
  lines: ExpenseLine[]
  price_includes_vat: boolean
  reverse_charge: boolean
  paid_from?: string
  /** The bank line this expense explains: saving matches it to the entry. */
  movement?: string
}

/** Something the panel could not read; `row` is the form row's index. */
export interface Issue {
  row?: number
  text: string
}

/**
 * The draft for a form, and what could not be read. Only rows that read are in `draft.lines`;
 * `rowOf[i]` is the form row of draft line i. The rate goes only with a non-functional currency;
 * a VAT account only when one is given (the planner reports a missing one at a rate above 0).
 */
export function expenseDraft(form: ExpenseForm, key: string, functional: string, movement?: string): { draft: ExpenseDraft; issues: Issue[]; rowOf: number[] } {
  const issues: Issue[] = []
  const lines: ExpenseLine[] = []
  const rowOf: number[] = []
  if (!form.noSupplier && !form.supplier) issues.push({ text: 'Tedarikçi seçin ya da “Tedarikçisiz, peşin ödendi”yi açın.' })
  const paid = form.noSupplier || form.paid
  if (paid && !form.paidFrom) issues.push({ text: 'Nereden ödendiğini seçin.' })
  form.rows.forEach((r, i) => {
    const amount = parseMinor(r.amount)
    if (amount === undefined) {
      issues.push({ row: i, text: 'Tutar girin.' })
      return
    }
    if (amount === null) {
      issues.push({ row: i, text: 'Tutar okunamadı (örnek: 1.234,56).' })
      return
    }
    const vatAccount = codeOf(r.vatAccount)
    lines.push({
      description: r.description.trim(),
      account: codeOf(r.account),
      vat_rate: r.vatRate,
      amount,
      ...(vatAccount ? { vat_account: vatAccount } : {}),
    })
    rowOf.push(i)
  })
  const supplier = form.noSupplier ? '' : form.supplier
  const doc = form.documentNo.trim()
  const rate = form.currency !== functional && form.rate.trim() ? rateOf(form.rate) : undefined
  return {
    draft: {
      key,
      ...(supplier ? { supplier } : {}),
      ...(doc ? { document_no: doc } : {}),
      date: form.date,
      currency: form.currency,
      ...(rate !== undefined ? { rate } : {}),
      lines,
      price_includes_vat: form.includesVat,
      reverse_charge: form.reverseCharge,
      ...(paid && form.paidFrom ? { paid_from: form.paidFrom } : {}),
      ...(movement ? { movement } : {}),
    },
    issues,
    rowOf,
  }
}

/** The draft as `planExpense` takes it in the browser. Null when the supplier is not among the page's caris. */
export function expenseInput(d: ExpenseDraft, b: ExpenseBooks): ExpenseInput | null {
  let supplier: CustomerLike | undefined
  if (d.supplier) {
    supplier = b.suppliers.find((s) => s.id === d.supplier)
    if (!supplier) return null
  }
  return {
    lines: d.lines,
    price_includes_vat: d.price_includes_vat,
    currency: d.currency,
    date: d.date,
    chart: b.chart,
    functional_currency: b.functional,
    idempotency_key: d.key,
    ...(d.reverse_charge ? { reverse_charge: true } : {}),
    ...(supplier ? { supplier } : {}),
    ...(d.rate !== undefined ? { rate: d.rate } : {}),
    ...(d.document_no ? { document_no: d.document_no } : {}),
    ...(d.paid_from ? { paid_from: d.paid_from } : {}),
  }
}

/** The plan the server will run for this draft. Pure. */
export function expensePreview(pack: RulePack, d: ExpenseDraft, b: ExpenseBooks): ExpensePlan | null {
  const input = expenseInput(d, b)
  return input ? planExpense(pack, input) : null
}

/** The server: `recordExpense`'s input. */
export function recordExpenseInput(d: ExpenseDraft): RecordExpenseInput {
  return {
    lines: d.lines,
    price_includes_vat: d.price_includes_vat,
    currency: d.currency,
    date: d.date,
    idempotency_key: d.key,
    ...(d.reverse_charge ? { reverse_charge: true } : {}),
    ...(d.supplier ? { supplier: d.supplier } : {}),
    ...(d.rate !== undefined ? { rate: d.rate } : {}),
    ...(d.document_no ? { document_no: d.document_no } : {}),
    ...(d.paid_from ? { paid_from: d.paid_from } : {}),
  }
}

// ── Ödeme yap ───────────────────────────────────────────────────────────────────────────────────

export interface PayoutDraft {
  /** One per open draft: the entry is `payout:<key>`. */
  key: string
  supplier: string
  /** Minor units of `currency`. */
  amount: number
  currency: string
  rate?: string
  date: string
  cash_account: string
  /** The bank reference; the entry's source_ref. */
  reference?: string
  /** The bank line this payment explains: saving matches it to the entry. */
  movement?: string
}

/**
 * The draft as `planSupplierPayment` takes it in the browser; `owed` is what the page read from
 * the trial balance for this supplier and currency. Null when the supplier is not among the caris.
 */
export function payoutInput(d: PayoutDraft, b: ExpenseBooks): SupplierPaymentInput | null {
  const supplier = b.suppliers.find((s) => s.id === d.supplier)
  if (!supplier) return null
  return {
    supplier,
    amount: d.amount,
    currency: d.currency,
    date: d.date,
    cash_account: d.cash_account,
    owed: b.owed[supplier.id]?.[d.currency] ?? 0,
    idempotency_key: d.key,
    chart: b.chart,
    functional_currency: b.functional,
    ...(d.rate !== undefined ? { rate: d.rate } : {}),
    ...(d.reference ? { reference: d.reference } : {}),
  }
}

export function payoutPreview(pack: RulePack, d: PayoutDraft, b: ExpenseBooks): SupplierPaymentPlan | null {
  const input = payoutInput(d, b)
  return input ? planSupplierPayment(pack, input) : null
}

/** The server: `recordSupplierPayment`'s input (it reads what is owed itself, at the payment's date). */
export function recordPayoutInput(d: PayoutDraft): RecordSupplierPaymentInput {
  return {
    supplier: d.supplier,
    amount: d.amount,
    currency: d.currency,
    date: d.date,
    cash_account: d.cash_account,
    idempotency_key: d.key,
    ...(d.rate !== undefined ? { rate: d.rate } : {}),
    ...(d.reference ? { reference: d.reference } : {}),
  }
}

// ── the hidden fields, checked for shape only (the planners check the values) ───────────────────

const str = (v: unknown): v is string => typeof v === 'string'
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const optStr = (v: unknown) => v === undefined || str(v)
const goodKey = (v: unknown) => str(v) && v.length >= 8 && v.length <= 100

function parse(raw: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw)
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function readExpenseDraft(raw: string): ExpenseDraft | null {
  const d = parse(raw)
  if (!d || !goodKey(d.key) || !str(d.date) || !str(d.currency)) return null
  if (!optStr(d.supplier) || !optStr(d.document_no) || !optStr(d.rate) || !optStr(d.paid_from) || !optStr(d.movement)) return null
  if (typeof d.price_includes_vat !== 'boolean' || typeof d.reverse_charge !== 'boolean') return null
  if (!Array.isArray(d.lines) || d.lines.length > 200) return null
  for (const l of d.lines as unknown[]) {
    const x = l as Record<string, unknown>
    if (typeof x !== 'object' || x === null) return null
    if (!str(x.description) || !str(x.account) || !num(x.vat_rate) || !num(x.amount)) return null
    if (x.vat_account !== undefined && x.vat_account !== null && !str(x.vat_account)) return null
    if (x.quantity !== undefined || x.unit_price !== undefined) return null
  }
  return d as unknown as ExpenseDraft
}

export function readPayoutDraft(raw: string): PayoutDraft | null {
  const d = parse(raw)
  if (!d || !goodKey(d.key) || !str(d.supplier) || !num(d.amount) || !str(d.currency) || !str(d.date) || !str(d.cash_account)) return null
  if (!optStr(d.rate) || !optStr(d.reference) || !optStr(d.movement)) return null
  return d as unknown as PayoutDraft
}
