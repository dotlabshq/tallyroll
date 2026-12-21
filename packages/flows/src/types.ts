// The shapes the planners speak. Inputs are the smallest structural slices of the services' own
// records (a `Customer` from customers-service is a `CustomerLike`, an `Invoice` from
// invoice-service is an `InvoiceLike`), so a planner can be fed real records or test literals.

import type { PostEntryInput } from '@baseworks/ledger'

export type { PostEntryInput, JournalLine } from '@baseworks/ledger'

/** Every problem a planner can report. Stable: the UI translates by code. */
export type ProblemCode =
  // input
  | 'bad_date'
  | 'bad_currency'
  | 'bad_amount'
  | 'bad_quantity'
  | 'no_lines'
  | 'line_no_description'
  | 'zero_total'
  | 'rate_required'
  | 'bad_rate'
  | 'rate_ignored'
  // accounts
  | 'account_unknown'
  | 'account_not_postable'
  | 'account_wrong_kind'
  | 'account_currency_mismatch'
  | 'receivable_will_open'
  | 'advances_will_open'
  | 'customer_no_receivable'
  | 'fx_account_missing'
  // products and lines
  | 'product_not_found'
  | 'product_no_account'
  | 'product_no_vat_rate'
  | 'product_no_vat_account'
  | 'product_no_price'
  | 'line_no_account'
  | 'bad_vat_rate'
  | 'line_no_vat_account'
  | 'line_unmapped'
  | 'vat_line_missing'
  | 'vat_line_orphan'
  | 'vat_account_ambiguous'
  | 'vat_differs'
  | 'totals_differ'
  // invoices and payments
  | 'invoice_not_postable'
  | 'invoice_not_found'
  | 'invoice_not_open'
  | 'invoice_other_customer'
  | 'invoice_currency_mismatch'
  | 'cash_account_not_cash'
  | 'advance_remainder'
  | 'booked_rate_unknown'
  | 'settle_rate_required'
  | 'fx_difference'
  | 'invoice_reused'
  | 'bad_external_number'
  | 'external_number_taken'
  | 'payment_failed'
  | 'idempotency_conflict'
  | 'invoice_has_payments'
  | 'sale_entry_missing'
  | 'idempotency_key_required'
  | 'customer_not_found'
  // expenses and supplier payments
  | 'supplier_required'
  | 'supplier_not_found'
  | 'not_a_supplier'
  | 'payable_will_open'
  | 'supplier_advances_will_open'
  | 'supplier_no_payable'
  | 'reverse_charge_inclusive'
  | 'reverse_charge_account_missing'
  | 'already_recorded'
  | 'advance_paid'
  | 'fx_not_computed'
  | 'supplier_not_owed_in_currency'
  // books not open (an empty chart of accounts, see `booksOpen`)
  | 'books_off'
  | 'payment_unallocated'

export interface Problem {
  code: ProblemCode
  /** English; the UI shows its own text for the code and may fall back to this. */
  message: string
  /** A blocking problem means nothing may be written. */
  blocking: boolean
  /** The input line it is about (0-based), when it is about one. */
  line?: number
  account?: string
  invoice_id?: string
}

export const hasBlocking = (problems: Problem[]) => problems.some((p) => p.blocking)

/** A chart account as the planners need it (ledger-service's `AccountRow` is one). */
export interface ChartAccount {
  code: string
  name: string
  /** Absent means postable. */
  postable?: boolean
  /** The account's denomination (ADR 0002); null or absent takes any currency. */
  currency?: string | null
}

export interface CustomerLike {
  id: string
  name: string
  metadata: Record<string, unknown>
  /** customers-service's roles (`customer`, `supplier`, …); absent when not known. */
  roles?: readonly string[]
}

export interface ProductLike {
  id: string
  name: string
  /** catalog-service's caller-side code; a plan's product has the plan's code here. */
  sku?: string | null
  price_cents?: number | null
  currency?: string | null
  metadata: Record<string, unknown>
}

export interface InvoiceLineLike {
  description: string
  quantity: number
  unit_price_cents: number
  amount_cents: number
  product_id: string | null
}

export interface InvoiceLike {
  id: string
  /** The series counter; null for a draft and for an invoice whose number came from another system. */
  number: number | null
  /** The number as printed (`BSF2026000000148`, an e-Fatura portal's number, or `"7"`); see `invoiceNo`. */
  number_text?: string | null
  /** A number another system gave the invoice (an e-Fatura portal's); then it is `number_text` too. */
  external_number?: string | null
  status: string
  customer_id: string
  customer_name?: string | null
  currency: string
  lines: InvoiceLineLike[]
  total_cents: number
  amount_paid_cents: number
  issued_at: number | null
  created_at?: number
}

/** A chart account a runner must open before it posts, and whether it is linked to the customer. */
export interface AccountToOpen {
  code: string
  name: string
  /** Add the code to the customer's (or supplier's) linked accounts (`withCustomerAccounts`). */
  link_to_customer: boolean
}

/** A line for invoice-service. Its `quantity × unit_price_cents` is exact (no rounding on the service side). */
export interface PlannedInvoiceLine {
  description: string
  quantity: number
  unit_price_cents: number
  product_id?: string
}

/** What a sale becomes: the invoice to create, the entry to post, and what is wrong with it. */
export interface SalePlan {
  /** Absent when the plan is blocked. Every line is an invoice-service `InvoiceLineInput`. */
  invoice?: { customer_id: string; currency: string; lines: PlannedInvoiceLine[] }
  /**
   * ledger-service's own input. `id` and `source_ref` are the runner's: the invoice does not exist
   * yet. With the books not open it has no lines (and there is a `books_off` warning): never post it.
   */
  entry: PostEntryInput
  open: AccountToOpen[]
  problems: Problem[]
  /**
   * The figures, for a screen to show before the person confirms. Minor units of the sale currency;
   * `functional_gross` is 0 with the books not open (there is no functional value to book).
   */
  totals: { net: number; vat: number; gross: number; functional_gross: number }
}

export interface Allocation {
  invoice_id: string
  invoice_number: number | null
  /** Minor units of the payment currency. */
  amount: number
  /** Whether it pays the invoice's whole remaining balance. */
  settles: boolean
  /**
   * Set when the invoice is in another currency than the payment (a payment in the functional
   * currency settling a foreign invoice): what it takes off the invoice, in minor units of
   * `invoice_currency`. This is what is recorded on the invoice; `amount` is the part of the payment it used.
   */
  invoice_amount?: number
  invoice_currency?: string
}

export interface PaymentPlan {
  allocations: Allocation[]
  /**
   * What settles no invoice and goes to the advances account. Minor units of the payment currency.
   * With the books not open there is no advances account: any remainder is a blocking `payment_unallocated`.
   */
  remainder: number
  /** With the books not open it has no lines (and there is a `books_off` warning): never post it. */
  entry: PostEntryInput
  open: AccountToOpen[]
  problems: Problem[]
}

export interface InvoiceEntryPlan {
  entry: PostEntryInput
  open: AccountToOpen[]
  problems: Problem[]
}

/** What a supplier's expenses usually take, as kept on its record (see `expenseDefaultsOf`). */
export interface ExpenseDefaults {
  account: string | null
  vatRate: number | null
  /** Null at rate 0. */
  vatAccount: string | null
  reverseCharge: boolean | null
}

/** What an expense becomes: one entry, and what is wrong with it. */
export interface ExpensePlan {
  /** ledger-service's own input. `id` is set when the expense has an identity (see `expenseEntryId`). */
  entry: PostEntryInput
  open: AccountToOpen[]
  problems: Problem[]
  /**
   * The figures, minor units of the expense currency. Under reverse charge the supplier is owed the
   * net, so `vat` is 0 and `gross` the net; the VAT owed as the responsible party is
   * `reverse_charge_vat`, in functional minor units (it is a tax in the functional currency).
   */
  totals: { net: number; vat: number; gross: number; functional_gross: number; reverse_charge_vat: number }
  /** What to remember on the supplier for its next expense; null without a supplier or with more than one account, rate or VAT account. */
  defaults: ExpenseDefaults | null
}

export interface SupplierPaymentPlan {
  /** What the supplier's payable held before this payment, minor units of the payment currency (as the runner read it). */
  owed: number
  /** What settles the payable. */
  to_payable: number
  /** What exceeds the payable and goes to the supplier-advances account. */
  remainder: number
  entry: PostEntryInput
  open: AccountToOpen[]
  problems: Problem[]
}
