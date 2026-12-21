// The sheet: the books as green-bar paper (docs/mock/yesil-serit-4.html, decision 19). This file is
// the CONTRACT between the pure derivations in this folder and the app's screens. A year of an
// organization's records in, the year as layers out:
//
//   L0 the year   a grid: subjects (rows) by months (columns), with quarter subtotals
//   L1 months     twelve bands: state, day ticks, net, closing balance, VAT
//   L2 a month    its days: one stripe each, with the money events ("trails") that touched it
//   L3 a day      each trail with its stations, documents and journal lines
//
// Every figure on every layer comes from `buildSheet`'s one input, so the layers always agree.
// Amounts are integer minor units. Dates are YYYY-MM-DD, months YYYY-MM. Nothing here does I/O
// and nothing here is Turkish text: the app turns codes and numbers into sentences.

import type { ChartAccount, CustomerLike, InvoiceLike } from '../types.ts'

// ── input ───────────────────────────────────────────────────────────────────────────────────────

/** A journal entry as ledger-service returns it (the fields the sheet reads). */
export interface SheetEntry {
  id: string
  date: string
  source: string
  source_ref?: string
  payee?: string
  description?: string
  flagged?: boolean
  todo?: string
  reversed_by?: string
  created_at: number
  lines: { account: string; debit: number; credit: number; currency?: string; amount?: number; rate?: string; memo?: string }[]
}

/** A bank statement line as ledger-service keeps it; `entry_id` empty means nobody explained it yet. */
export interface SheetMovement {
  id: string
  date: string
  description: string
  /** Minor units of `currency`; positive is money in. */
  amount: number
  currency: string
  bank_account: string
  suggested_account?: string
  entry_id?: string
}

export interface SheetPayment {
  id: string
  customer_id: string
  amount_cents: number
  currency: string
  status: string
  created_at: number
  /** pay-service's `invoice_id`: set when a payment settled one invoice alone. (Added: optional.) */
  invoice_id?: string | null
}

/** One payment recorded on an invoice, as invoice-service lists it (`invoice.transactions()`). */
export interface SheetInvoicePayment {
  invoice_id: string
  amount_cents: number
  /** `pay:<payment id>` when @tallyroll/flows recorded it (`invoicePaymentReference`). */
  reference: string | null
  created_at?: number
}

export interface SheetPeriod {
  id: string
  from: string
  to: string
  name: string
  status: 'open' | 'closing' | 'closed'
  closed_at?: number
}

export interface SheetInput {
  year: number
  /** Today, in the pack's time zone. Days after it are "future". */
  today: string
  functional_currency: string
  chart: ChartAccount[]
  /** EVERY entry of the organization (not only the year's): balances carry in from before. */
  entries: SheetEntry[]
  customers: CustomerLike[]
  /** Invoices of any status; drafts and voids are ignored. `due_at` is read when present. */
  invoices: (InvoiceLike & { due_at?: number | null; customer_name?: string | null })[]
  payments: SheetPayment[]
  /**
   * invoice-service's payment records (optional; added). With them a payment is tied to the
   * invoices it settled exactly; without them the sheet reads `invoice_id`, the payment entry's
   * `#<number>` memos, and last the oldest-first allocation the runners use.
   */
  invoice_payments?: SheetInvoicePayment[]
  movements: SheetMovement[]
  periods: SheetPeriod[]
  /** Ids of finalized or paid invoices with no sale entry (from `unpostedInvoices`). */
  unposted_invoice_ids: string[]
  /** With books not open there are no entries: the sheet is built from invoices and payments alone. */
  books: boolean
}

// ── trails ──────────────────────────────────────────────────────────────────────────────────────

export type TrailKind = 'sale' | 'expense' | 'bank' | 'entry'

/**
 * The stops a money event passes. A kind uses a subset: a sale goes recorded, invoiced, in_books,
 * paid, in_bank, sealed (booked at invoicing, paid later); an expense recorded, in_books, paid,
 * in_bank, sealed; a bank movement paid, in_bank, in_books, sealed.
 */
export type StationCode =
  | 'recorded' // the sale or the expense exists (an invoice, a supplier's bill)
  | 'invoiced' // the invoice is finalized (sales)
  | 'paid' // the payment is recorded (sale: collected; expense: paid out)
  | 'in_bank' // the money is seen on a bank statement line
  | 'in_books' // the journal entry is posted and not flagged
  | 'sealed' // the period it falls in is closed

export interface Station {
  code: StationCode
  done: boolean
  /** When it happened, when known. */
  date?: string
  /** A document's number or id worth showing at this stop (invoice number, entry id). */
  ref?: string
}

/** Who a trail is waiting on right now; null when it is finished. */
export type Holder = 'you' | 'agent' | 'customer' | 'accountant' | null

/** One thing only the person can decide. Answering it is an action the app performs. */
export interface Question {
  id: string
  /**
   * flagged_entry: an entry posted with a flag and a todo.
   * unposted_invoice: an invoice with no entry in the books.
   * unmatched_movement: a bank line nobody explained.
   */
  kind: 'flagged_entry' | 'unposted_invoice' | 'unmatched_movement'
  date: string
  /** The entry, invoice or movement it is about. */
  subject_id: string
  /** The todo text of a flagged entry, or the bank line's description. */
  text?: string
  amount?: number
  currency?: string
  cari_id?: string
  /** For a movement: open invoices of a matching amount, best first (ids). */
  candidates?: string[]
}

export interface Trail {
  id: string
  kind: TrailKind
  /** The day it started; it also appears on every later day one of its stations happened. */
  date: string
  days: string[]
  title: string
  cari_id?: string
  cari_name?: string
  /** Signed for the organization's cash: positive money in, negative money out. Minor units of `currency`. */
  amount: number
  currency: string
  /** The same in the functional currency, when the books say (0 with books off for a foreign amount). */
  functional: number
  stations: Station[]
  holder: Holder
  question?: Question
  /** What it is made of. */
  invoice_id?: string
  payment_ids: string[]
  entry_ids: string[]
  movement_ids: string[]

  // ── added (optional): what the figures are made of, so `filterSheet` can recompute them from a
  // sheet alone (after it crossed a JSON boundary) ──
  /** Every question on the trail (oldest first); `question` is the first of them. */
  question_ids?: string[]
  /** The date of each entry in `entry_ids`, same order (for a day's entry count). */
  entry_dates?: string[]
  /** Cash and bank effects, one per entry (or per payment with the books off). */
  cash?: CashFact[]
  /** VAT booked by the trail's entries: output positive, input negative, functional. */
  vat?: VatFact[]
  /** A sale's invoice due date and what is still unpaid on it (minor units of `currency`). */
  due?: string
  open?: number
}

/** One entry's (or payment's) effect on the organization's cash and bank accounts. */
export interface CashFact {
  date: string
  entry_id?: string
  payment_id?: string
  /**
   * False for an entry with no outside counterpart: a transfer between own cash accounts, or one
   * whose other lines are all exchange gains or losses. It moves the balances, not the flows.
   */
  external: boolean
  /** Per currency of the accounts' denomination, signed (money in positive), minor units of that currency. */
  money: Money
  /** The same lines' functional value, keyed by the same currency. */
  functional: Money
  /** For money out: the weight of each expense kind on the entry's other side (functional). */
  kinds?: Record<string, number>
}

export interface VatFact {
  date: string
  /** Functional VAT keyed by the line's currency; output positive, input negative. */
  by_currency: Money
}

// ── days, months, the year ──────────────────────────────────────────────────────────────────────

export type DayState = 'green' | 'amber' | 'blank' | 'future'

export interface Money {
  /** currency → minor units. Only currencies that occur. */
  [currency: string]: number
}

export interface Day {
  date: string
  state: DayState
  trail_ids: string[]
  question_ids: string[]
  /** Cash and bank movement that day, per currency of the accounts' own denomination. */
  net: Money
  /** Cash and bank balance at the end of the day. */
  balance: Money
  /** Entries dated that day, for L3's count. */
  entries: number
  /** Expected on a future day: an invoice due, per currency. */
  expected?: Money
}

export type MonthState = 'sealed' | 'awaiting_seal' | 'open' | 'future'

export interface MonthFigures {
  /** Money that came into cash and bank from outside (transfers between own accounts excluded), functional currency. */
  inflow: number
  /** Money that left, as a positive number, by kind. Kinds come from the pack. */
  outflow: number
  outflow_by_kind: Record<string, number>
  /** Month-end cash and bank, per currency. */
  bank: Money
  /** Receivables and payables at month end, functional currency (positive numbers). */
  receivable: number
  payable: number
  /** Output VAT minus input VAT booked in the month, functional currency (positive = to pay). */
  vat: number
  /** Count of trails that touched the month, and of those by row for L0's item counts. */
  items: number
  inflow_items: number
  outflow_items: number
  // ── added (optional) ──
  /** Trails with money out of each kind in the month. */
  outflow_items_by_kind?: Record<string, number>
  /** Trails that moved cash or bank in the month, and trails that booked VAT. */
  bank_items?: number
  vat_items?: number
  /** Caris with a positive receivable / payable at month end. */
  receivable_caris?: number
  payable_caris?: number
  /** Month-end cash and bank in the functional currency. */
  bank_functional?: number
  /**
   * The functional change of cash and bank that is not a flow (transfers between own accounts,
   * exchange-only entries): `inflow − outflow + internal` is the change of `bank_functional`.
   */
  internal?: number
}

export interface Month {
  /** YYYY-MM */
  month: string
  state: MonthState
  days: Day[]
  /** How many days are green / amber, for the ticks and the progress line. */
  green: number
  amber: number
  figures: MonthFigures
  period_id?: string
  sealed_at?: number
}

export interface CariStanding {
  id: string
  name: string
  /** They owe us (positive) per currency, and we owe them (positive) per currency. */
  owes_us: Money
  we_owe: Money
  /** Functional totals of the two sides, for sorting and the two-sided bar. */
  owes_us_functional: number
  we_owe_functional: number
  open_invoices: number
  /** Days the oldest open invoice is past its due date; 0 when none is. */
  overdue_days: number
  last_movement?: string
  /** Trail ids, newest first. */
  trail_ids: string[]
  /** (Added, optional.) The functional value of `owes_us` and `we_owe`, keyed by the same currency. */
  functional?: { owes_us: Money; we_owe: Money }
}

/** (Added.) A receivable or payable balance at a month's end or today, per cari and currency. */
export interface BalanceRow {
  /** A month (YYYY-MM: at its last day) or a date (today). */
  at: string
  side: 'receivable' | 'payable'
  cari_id?: string
  currency: string
  /** Minor units of `currency`, positive = owed to us (receivable) or by us (payable). */
  amount: number
  functional: number
}

export interface Sheet {
  year: number
  today: string
  functional_currency: string
  books: boolean
  months: Month[]
  trails: Record<string, Trail>
  questions: Question[]
  caris: CariStanding[]
  /** Today's three figures. */
  now: { bank: Money; receivable: Money; payable: Money; receivable_caris: number; overdue_caris: number; payable_this_week: number }
  /** Consecutive fully explained days up to yesterday (today counts only when it is green). */
  streak: number
  /** The trays: what waits on whom. */
  trays: { you: number; agent: number; accountant: number }

  // ── added (optional): the material `filterSheet` recomputes from ──
  /** The filter this sheet is narrowed to; absent for the whole books. */
  filter?: SheetFilter
  /** Reversed entries with their reversals: one finished thing each, out of the days and counts, in the balances. */
  reversals?: Record<string, Trail>
  /** Receivable and payable balances at each month end and today (`at`), unfiltered. */
  balances?: BalanceRow[]
  /** Cash and bank at the start of the year: per currency, its functional value per currency, and the functional total. Unfiltered. */
  opening?: { bank: Money; functional: Money; bank_functional: number }
}

/** L0: one cell of the year grid. */
export interface GridCell {
  /** A month (YYYY-MM) or a quarter (YYYY-Qn). */
  period: string
  value: number | Money
  /** The same figure for the period before, for the comparison bar. */
  previous?: number | Money
  items: number
  state: MonthState
  /** More than 10% above the previous period, for rows where more is worse. */
  above_previous: boolean
}

export type GridRowKey = 'inflow' | 'outflow' | `outflow:${string}` | 'bank' | 'receivable' | 'payable' | 'vat'

export interface Grid {
  /** Column order: the current month first, then earlier months newest first, future months last. */
  months: string[]
  quarters: string[]
  rows: { key: GridRowKey; parent?: GridRowKey; cells: Record<string, GridCell> }[]
}

export interface SheetFilter {
  cari_id?: string
  currency?: string
  direction?: 'in' | 'out'
}
