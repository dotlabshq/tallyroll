// Runners: load what a planner needs from the services, run the plan, and be safe to retry.
// They hold no rule of their own. Each one writes nothing when the plan has a blocking problem.
//
// Each runner has a public preparation step (`prepareSale`, `preparePayment`, `prepareExpense`,
// `prepareSupplierPayment`): it reads everything the run needs, writes nothing, and returns the
// plan and its problems. A dry run (a plan tool, a confirmation screen) calls it; the runner calls
// it too, so there is one loading path.
//
// The clients are the services' own (`LedgerClient`, `CustomersClient`, `CatalogClient`,
// `InvoiceClient`, `PayClient`); the interfaces below are the slices of them used here, so tests
// can hand in small fakes.
//
// Books are optional. Each call reads the chart once; an empty one (or a ledger that is not there,
// see `booksOpen`) means the organization keeps no books: a sale is its invoice, a payment its
// pay-service payment recorded on its invoices, nothing is posted and no account is asked for; an
// expense, a supplier payment and posting an invoice are a blocking `books_off`.

import type { JournalEntry, PostEntryInput } from '@baseworks/ledger'
import { readBillingLine } from './billing-lines.ts'
import { accountsOf, customerAccount, dateIn, epochOf, expenseDefaultsOf, invoiceNo, isDate, under, withCustomerAccounts, withExpenseDefaults } from './chart.ts'
import { BOOKS_OFF, isCurrencyCode } from './common.ts'
import { planExpense, type ExpenseLine } from './expense.ts'
import { packFor, type RulePack } from './pack.ts'
import { paymentEntryId, planPayment, type BookedValue } from './payment.ts'
import { planInvoiceEntry, planSale, saleEntryId, type FreeSaleLine, type InvoiceOverrides, type SaleLine } from './sale.ts'
import { planSupplierPayment, supplierPaymentEntryId } from './supplier-payment.ts'
import type {
  AccountToOpen, ChartAccount, CustomerLike, ExpenseDefaults, ExpensePlan, InvoiceEntryPlan, InvoiceLike, PaymentPlan, PlannedInvoiceLine, Problem,
  ProductLike, SalePlan, SupplierPaymentPlan,
} from './types.ts'
import { hasBlocking } from './types.ts'

// ── the clients, as far as the runners use them ─────────────────────────────────────────────────

export interface LedgerPort {
  accounts(o?: { postable?: boolean; class?: string }): Promise<ChartAccount[]>
  settings(): Promise<{ functional_currency: string }>
  importChart(accounts: Array<{ code: string; name: string }>): Promise<unknown>
  entry(id: string): Promise<JournalEntry>
  entriesPage(o?: { source?: string; limit?: number; offset?: number }): Promise<{ entries: Array<{ id: string }>; next_offset: number | null }>
  post(input: PostEntryInput): Promise<JournalEntry>
  /** Posts the mirror of an entry and marks it reversed (`reversed_by`); a second reversal is refused. */
  reverse(id: string, o?: { date?: string; reason?: string }): Promise<{ original: JournalEntry; reversal: JournalEntry }>
}

/** The one more ledger read a supplier payment needs (`LedgerClient.balance`). */
export interface LedgerBalancePort {
  /** What an account holds at the end of a day; `books` is debit-positive, minor units of `currency` (default functional). */
  balance(account: string, date: string, o?: { currency?: string }): Promise<{ books: number }>
  /** An account's lines through `to` (rolled up under it); with `currency`, its lines in that currency only. `debit`/`credit` functional, `amount` in the line's currency. */
  accountLedger(account: string, o?: { to?: string; currency?: string }): Promise<{ rows: Array<{ debit: number; credit: number; amount?: number; currency?: string }> }>
}

export interface CustomersPort {
  get(ref: string): Promise<CustomerLike>
  update(ref: string, input: { metadata?: Record<string, unknown> }): Promise<CustomerLike>
}

export interface CatalogPort {
  get(ref: string): Promise<ProductLike>
  /** The product with this SKU; a 404 when there is none. */
  getBySku(sku: string): Promise<ProductLike>
}

export interface InvoicePort {
  list(opts?: { limit?: number; offset?: number; status?: string; external_number?: string }): Promise<InvoiceLike[]>
  get(ref: string): Promise<InvoiceLike>
  create(input: { customer_id?: string; currency: string; lines: PlannedInvoiceLine[]; external_number?: string }): Promise<InvoiceLike>
  finalize(ref: string, input?: { issued_at?: number; due_at?: number }): Promise<InvoiceLike>
  recordPayment(ref: string, input: { amount_cents?: number; method?: string; reference?: string }): Promise<InvoiceLike>
  void(ref: string, reason?: string): Promise<InvoiceLike>
  transactions(opts?: { limit?: number; offset?: number }): Promise<Array<{ invoice_id: string; amount_cents: number; reference: string | null }>>
}

export interface PaymentLike {
  id: string
  short_id?: string
  customer_id: string
  amount_cents: number
  currency: string
  status: string
  idempotency_key: string
}

export interface PayPort {
  charge(input: { customer_id: string; amount_cents: number; currency: string; invoice_id?: string; provider?: 'manual'; idempotency_key: string }): Promise<PaymentLike>
  list(opts?: { customer_id?: string }): Promise<PaymentLike[]>
}

export interface FlowClients {
  ledger: LedgerPort
  customers: CustomersPort
  catalog: CatalogPort
  invoice: InvoicePort
  pay: PayPort
}

/** The clients a supplier payment runs on: the same, with a ledger that can read a balance. */
export type SupplierPaymentClients = FlowClients & { ledger: LedgerBalancePort }

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────

const isNotFound = (e: unknown) => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 404

async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    if (isNotFound(e)) return null
    throw e
  }
}

const missing = (code: Problem['code'], message: string, extra: Partial<Problem> = {}): Problem => ({ code, message, blocking: true, ...extra })

const PAGE = 200
/** At most this many pages of a list are read when looking for something (40 000 invoices). */
const MAX_PAGES = 200

async function invoicesWhere(invoice: InvoicePort, status: string): Promise<InvoiceLike[]> {
  const out: InvoiceLike[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await invoice.list({ status, limit: PAGE, offset: page * PAGE })
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

/** Open the plan's new accounts and link them to the customer or supplier (its other metadata kept). */
async function openAccounts(clients: FlowClients, customer: CustomerLike, open: AccountToOpen[]): Promise<CustomerLike> {
  if (!open.length) return customer
  await clients.ledger.importChart(open.map(({ code, name }) => ({ code, name })))
  const link = open.filter((a) => a.link_to_customer).map((a) => a.code)
  const have = accountsOf(customer)
  const add = link.filter((c) => !have.includes(c))
  if (!add.length) return customer
  return clients.customers.update(customer.id, { metadata: withCustomerAccounts(customer.metadata, [...have, ...add]) })
}

/** The ledger answered 403 for the chart: whether the organization keeps books is not known. */
export class LedgerRefused extends Error {
  readonly code = 'ledger_refused'
  readonly status = 403
  constructor(cause?: unknown) {
    super('the ledger refused to show this organization\'s chart of accounts, so it is not known whether it keeps books; nothing was written. Check the person\'s role in the organization, or try again later', { cause })
    this.name = 'LedgerRefused'
  }
}

/**
 * The chart, or null when the organization has no ledger to read it from (it answers 404). Any
 * other error is thrown, a refusal (403, `LedgerRefused`) and a ledger that does not answer
 * included: neither says there are no books, and must stop a sale, not quietly raise its invoice
 * without the entry.
 */
async function readChart(ledger: Pick<LedgerPort, 'accounts'>): Promise<ChartAccount[] | null> {
  try {
    return await ledger.accounts()
  } catch (e) {
    const status = typeof e === 'object' && e !== null ? (e as { status?: unknown }).status : undefined
    if (status === 404) return null
    if (status === 403) throw new LedgerRefused(e)
    throw e
  }
}

/**
 * Whether the organization's books are open: its chart of accounts holds at least one account.
 * There is no other switch. A ledger that answers 404 for the chart counts as not open; any other
 * error is thrown, a refusal (`LedgerRefused`) and one that does not answer included.
 */
export async function booksOpen(clients: { ledger: Pick<LedgerPort, 'accounts'> }): Promise<boolean> {
  return ((await readChart(clients.ledger)) ?? []).length > 0
}

/** What every call reads once: the chart and, when the books are open, the functional currency. */
type Books = { open: true; chart: ChartAccount[]; functional: string } | { open: false; chart: []; functional: null }

async function books(clients: FlowClients): Promise<Books> {
  const chart = await readChart(clients.ledger)
  if (!chart?.length) return { open: false, chart: [], functional: null }
  return { open: true, chart, functional: (await clients.ledger.settings()).functional_currency }
}

// ── a sale ──────────────────────────────────────────────────────────────────────────────────────

/** A sale line as a caller gives it: a catalog product by ref, or a free line with its books. */
export type RecordSaleLine = { product: string; quantity: number; unit_price?: number; description?: string } | FreeSaleLine

export interface RecordSaleInput {
  /** customers-service ref: id, short id or external id. */
  customer: string
  lines: RecordSaleLine[]
  price_includes_vat: boolean
  currency: string
  rate?: string
  /** `YYYY-MM-DD`: the invoice's issue date and the entry's date. */
  date: string
  /** `YYYY-MM-DD`. */
  due_date?: string
  /** Makes a retry find its own invoice instead of raising a second one. See `recordSale`. */
  idempotency_key?: string
  /**
   * The number another system already gave this invoice (an e-Fatura portal's, `BSF2026000000148`):
   * the invoice keeps it as its number and the series does not advance. Unique among the
   * organization's invoices, so it also finds its own invoice on a retry.
   */
  external_number?: string
  /** Default `TR`. */
  country?: string
}

export interface SaleResult {
  invoice: InvoiceLike | null
  entry: JournalEntry | null
  problems: Problem[]
  /** Null when the customer or a product could not be read. */
  plan: SalePlan | null
}

const keyMemo = (key: string) => `key:${key}`

export interface PreparedSale {
  /** Null when the customer or a product could not be read. */
  plan: SalePlan | null
  /** The plan's problems, plus `invoice_reused` when a retry will finish on an invoice an earlier run left. */
  problems: Problem[]
  customer: CustomerLike | null
  /** With an `idempotency_key`: the invoice an earlier run left, and its sale entry when it has one (then nothing is left to do). */
  found: { invoice: InvoiceLike; entry: JournalEntry | null } | null
  /** Whether the books are open (`booksOpen`); false when the customer or a product could not be read (nothing else was). */
  books: boolean
}

/** Everything `recordSale` reads before it writes: the customer, the products, the books, an earlier run's invoice. Writes nothing. */
export async function prepareSale(clients: FlowClients, input: RecordSaleInput): Promise<PreparedSale> {
  const pack = packFor(input.country)
  const problems: Problem[] = []
  const customer = await orNull(clients.customers.get(input.customer))
  if (!customer) problems.push(missing('customer_not_found', `customer ${input.customer} was not found`))
  const refs = [...new Set(input.lines.flatMap((l) => (typeof l.product === 'string' ? [l.product] : [])))]
  const products = new Map<string, ProductLike>()
  for (const ref of refs) {
    const pr = await orNull(clients.catalog.get(ref))
    if (pr) products.set(ref, pr)
    else problems.push(missing('product_not_found', `product ${ref} was not found`))
  }
  if (!customer || problems.length) return { plan: null, problems, customer, found: null, books: false }

  const { open, chart, functional } = await books(clients)
  const lines: SaleLine[] = input.lines.map((l) =>
    typeof l.product === 'string'
      ? { product: products.get(l.product)!, quantity: l.quantity, ...(l.unit_price !== undefined ? { unit_price: l.unit_price } : {}), ...(l.description ? { description: l.description } : {}) }
      : l,
  )
  const plan = planSale(pack, {
    customer, lines, price_includes_vat: input.price_includes_vat, currency: input.currency, date: input.date,
    functional_currency: functional ?? '', chart, books: open, ...(input.rate !== undefined ? { rate: input.rate } : {}),
  })
  if (hasBlocking(plan.problems) || !plan.invoice) return { plan, problems: plan.problems, customer, found: null, books: open }

  const ext = input.external_number?.trim()
  if (input.external_number !== undefined && (!ext || ext.length > 64 || /\s/.test(ext))) {
    return { plan, problems: [...plan.problems, missing('bad_external_number', 'external_number is 1 to 64 characters with no spaces')], customer, found: null, books: open }
  }
  let found: { invoice: InvoiceLike; entry: JournalEntry | null } | null = null
  if (ext) {
    // The external number is unique: an invoice that has it is this sale's (a retry) or a conflict.
    const same = (await clients.invoice.list({ external_number: ext, limit: 5 })).find((i) => i.status !== 'void')
    if (same) {
      if (same.customer_id !== customer.id || same.currency !== plan.invoice.currency || !sameLines(same.lines, plan.invoice.lines)) {
        return { plan, problems: [...plan.problems, missing('external_number_taken', `invoice number ${ext} is already used by another invoice (${same.id})`)], customer, found: null, books: open }
      }
      found = { invoice: same, entry: open ? await orNull(clients.ledger.entry(saleEntryId(same.id))) : null }
    }
  }
  const out = [...plan.problems]
  if (!found && input.idempotency_key) {
    const own = await findOwnInvoice(clients, pack, input.idempotency_key, customer.id, plan, input.date, open)
    if (own && 'conflict' in own) {
      return { plan, problems: [...out, missing('idempotency_conflict', `idempotency key ${input.idempotency_key} already names another sale (invoice ${invoiceNo(own.conflict) ?? own.conflict.id}): not the same customer lines or currency`)], customer, found: null, books: open }
    }
    found = own
    if (found?.entry && ext && found.invoice.external_number !== ext) {
      out.push({ code: 'invoice_reused', message: `this sale is already invoice ${invoiceNo(found.invoice) ?? found.invoice.id} (same idempotency key); it keeps that number, ${ext} was not given to it and no second invoice was raised`, blocking: false, invoice_id: found.invoice.id })
    }
  }
  if (found && !found.entry) {
    out.push({ code: 'invoice_reused', message: `invoice ${invoiceNo(found.invoice) ?? found.invoice.id} matched this sale and was used instead of raising a second one`, blocking: false, invoice_id: found.invoice.id })
  }
  return { plan, problems: out, customer, found, books: open }
}

/**
 * Record a sale: open and link the customer's receivable when it has none, create and finalize
 * the invoice, post the entry (`sale:<invoice id>`, source `invoice_out`, source_ref the invoice
 * number, payee the customer).
 *
 * Retrying. The entry is keyed by the invoice, so one invoice never gets two entries. The invoice
 * is the weak point: invoice-service 1.0.0 takes no idempotency key and keeps no metadata on an
 * invoice. With an `idempotency_key`, a retry looks among the customer's invoices: one whose sale
 * entry carries this key (in the receivable line's memo) is this sale whatever its date, and with
 * other lines or another currency it is a blocking `idempotency_conflict`, never a second invoice.
 * Failing that it takes one of the same currency and lines that is a draft (a run that died before
 * finalizing) or a finalized invoice with no sale entry issued that day (a run that died before
 * posting). Without a key every call is a new sale.
 *
 * With the books not open: the invoice is created and finalized as above, nothing is opened,
 * linked or posted, and `entry` is null (the plan says `books_off`). A retry recognizes its invoice
 * by the same customer, currency, lines and issue date alone, since no entry carries the key:
 * a draft or a finalized invoice that matches is taken. The risk left: a second sale identical in
 * all of these on the same day, under another key, is taken for the first and raises no invoice
 * (it says `invoice_reused`). The invoice shows in `unpostedInvoices` once the books are open.
 */
export async function recordSale(clients: FlowClients, input: RecordSaleInput): Promise<SaleResult> {
  const { plan, problems, customer, found, books: open } = await prepareSale(clients, input)
  if (!plan || !customer || hasBlocking(problems) || !plan.invoice) return { invoice: null, entry: null, problems, plan }
  if (found?.entry) return { invoice: found.invoice, entry: found.entry, problems, plan }

  const linked = open ? await openAccounts(clients, customer, plan.open) : customer
  const ext = input.external_number?.trim()
  let invoice = found?.invoice ?? (await clients.invoice.create({ ...plan.invoice, ...(ext ? { external_number: ext } : {}) }))
  if (invoice.status === 'draft') {
    invoice = await clients.invoice.finalize(invoice.id, {
      issued_at: epochOf(input.date),
      ...(input.due_date ? { due_at: epochOf(input.due_date) } : {}),
    })
  }
  if (!open) return { invoice, entry: null, problems, plan }
  const entry = await clients.ledger.post({
    ...plan.entry,
    id: saleEntryId(invoice.id),
    source_ref: (invoiceNo(invoice) ?? invoice.id),
    payee: linked.name,
    lines: plan.entry.lines.map((l, i) => (i === 0 && input.idempotency_key ? { ...l, memo: keyMemo(input.idempotency_key) } : l)),
  })
  return { invoice, entry, problems, plan }
}

const sameLines = (a: InvoiceLike['lines'], b: PlannedInvoiceLine[]) =>
  a.length === b.length &&
  a.every((l, i) => {
    const m = b[i]!
    return l.description === m.description && l.quantity === m.quantity && l.unit_price_cents === m.unit_price_cents && (l.product_id ?? null) === (m.product_id ?? null)
  })

async function findOwnInvoice(
  clients: FlowClients, pack: RulePack, key: string, customerId: string, plan: SalePlan, date: string, open: boolean,
): Promise<{ invoice: InvoiceLike; entry: JournalEntry | null } | { conflict: InvoiceLike } | null> {
  const want = plan.invoice!
  let loose: { invoice: InvoiceLike; entry: JournalEntry | null } | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await clients.invoice.list({ limit: PAGE, offset: page * PAGE })
    for (const inv of rows) {
      if (inv.customer_id !== customerId || inv.status === 'void') continue
      const same = inv.currency === want.currency && sameLines(inv.lines, want.lines)
      if (inv.status === 'draft') {
        if (same && !loose) loose = { invoice: inv, entry: null }
        continue
      }
      if (inv.status !== 'finalized' && inv.status !== 'paid') continue
      // The key in a sale entry's memo names that sale whatever its lines or date: the same sale
      // again is that invoice, another one under the key is a conflict, never a second invoice.
      const entry = open ? await orNull(clients.ledger.entry(saleEntryId(inv.id))) : null
      if (entry?.lines.some((l) => l.memo === keyMemo(key))) return same ? { invoice: inv, entry } : { conflict: inv }
      if (loose || !same || entry) continue
      // A finalized invoice with no entry (a run that died before posting), issued that day.
      // With the books not open no invoice has an entry: the match alone is the evidence.
      if (inv.issued_at && dateIn(inv.issued_at, pack.timeZone) === date) loose = { invoice: inv, entry: null }
    }
    if (rows.length < PAGE) break
  }
  return loose
}

// ── voiding a sale ──────────────────────────────────────────────────────────────────────────────

export interface VoidSaleInput {
  /** invoice-service ref (id or number). */
  invoice: string
  /** Why: kept on the invoice and on the reversal. */
  reason: string
  /** The reversal's date (default: the ledger's, today). */
  date?: string
}

export interface VoidSaleResult {
  invoice: InvoiceLike | null
  /** The mirror of the sale entry; null with the books off or when the invoice had no entry. */
  reversal: JournalEntry | null
  problems: Problem[]
}

/**
 * Void a sale: the invoice is voided and, with the books open, its `sale:<invoice id>` entry is
 * reversed, so the receivable, revenue and VAT leave the books with it. An invoice with money on
 * it is refused (`invoice_has_payments`): the payment is undone first, by a person. Safe to run
 * again: a void invoice is not voided twice and a reversed entry is not reversed twice (the
 * existing reversal comes back), so a run that died between the two steps is finished by the next.
 */
export async function voidSale(clients: FlowClients, input: VoidSaleInput): Promise<VoidSaleResult> {
  const inv = await orNull(clients.invoice.get(input.invoice))
  if (!inv) return { invoice: null, reversal: null, problems: [missing('invoice_not_found', `invoice ${input.invoice} was not found`)] }
  if (inv.amount_paid_cents > 0) {
    return { invoice: inv, reversal: null, problems: [missing('invoice_has_payments', `invoice ${invoiceNo(inv) ?? inv.id} has payments on it; undo them before voiding it`, { invoice_id: inv.id })] }
  }
  const reason = input.reason.trim()
  // Before the void: a ledger that refuses or does not answer must not leave the entry behind.
  const { open } = await books(clients)
  const voided = inv.status === 'void' ? inv : await clients.invoice.void(inv.id, reason)
  if (!open) return { invoice: voided, reversal: null, problems: [] }
  const entry = await orNull(clients.ledger.entry(saleEntryId(inv.id)))
  if (!entry) {
    return { invoice: voided, reversal: null, problems: [{ code: 'sale_entry_missing', message: `invoice ${invoiceNo(inv) ?? inv.id} had no sale entry; nothing to reverse`, blocking: false, invoice_id: inv.id }] }
  }
  if (entry.reversed_by) return { invoice: voided, reversal: await orNull(clients.ledger.entry(entry.reversed_by)), problems: [] }
  const { reversal } = await clients.ledger.reverse(entry.id, { ...(input.date ? { date: input.date } : {}), reason: `invoice ${invoiceNo(inv) ?? inv.id} voided: ${reason}` })
  return { invoice: voided, reversal, problems: [] }
}

// ── a payment ───────────────────────────────────────────────────────────────────────────────────

export interface RecordPaymentInput {
  customer: string
  /** Minor units of `currency`. */
  amount: number
  currency: string
  rate?: string
  date: string
  /** Required with the books open (a blocking problem without it); ignored when they are not. */
  cash_account?: string
  /** invoice-service refs to settle, in order; default the open invoices oldest first. */
  invoice_ids?: string[]
  /** A payment in the functional currency settling a named foreign invoice: the rate it is settled at (see `planPayment`). */
  settle_rate?: string
  /** Required: pay-service's key, and what makes a retry find its own payment. */
  idempotency_key: string
  /** The caller's reference (a bank reference, a receipt number): the entry's source_ref. */
  reference?: string
  /** Recorded on each invoice payment. Default `manual`. */
  method?: string
  country?: string
}

export interface PaymentResult {
  payment: PaymentLike | null
  /** The invoices the payment was recorded on, as they stand after it. */
  invoices: InvoiceLike[]
  entry: JournalEntry | null
  problems: Problem[]
  plan: PaymentPlan | null
}

/** The reference a payment is recorded under on an invoice; unique per payment, so a retry can see it. */
export const invoicePaymentReference = (paymentId: string) => `pay:${paymentId}`

/** `RecordPaymentInput` for a dry run: the key is optional (without it no earlier run is looked for). */
export type PreparePaymentInput = Omit<RecordPaymentInput, 'idempotency_key'> & { idempotency_key?: string }

export interface PreparedPayment {
  /** Null when the customer or a named invoice could not be read, or when an earlier run finished (`done`). */
  plan: PaymentPlan | null
  problems: Problem[]
  customer: CustomerLike | null
  /** The payment an earlier run with this key charged. */
  prior: PaymentLike | null
  /** By invoice id: what that earlier run already recorded on the invoice. */
  recorded: Map<string, number>
  /**
   * Set when an earlier run with this key finished: its invoices and its entry; nothing is left to
   * do. Never set with the books not open (no entry says a run finished): a retry re-plans against
   * the invoices as they were and records nothing twice.
   */
  done: { invoices: InvoiceLike[]; entry: JournalEntry } | null
  /** Whether the books are open (`booksOpen`); false when the customer could not be read (nothing else was). */
  books: boolean
}

/**
 * Everything `recordPayment` reads before it writes: the customer, what an earlier run with the
 * key already did, the open invoices as they stood before this payment, the books, and the booked
 * value of each foreign invoice it settles. Writes nothing.
 */
export async function preparePayment(clients: FlowClients, input: PreparePaymentInput): Promise<PreparedPayment> {
  const pack = packFor(input.country)
  const recorded = new Map<string, number>()
  const customer = await orNull(clients.customers.get(input.customer))
  if (!customer) return { plan: null, problems: [missing('customer_not_found', `customer ${input.customer} was not found`)], customer: null, prior: null, recorded, done: null, books: false }
  const { open, chart, functional } = await books(clients)

  // What an earlier run with this key already did.
  const prior = input.idempotency_key ? ((await clients.pay.list({ customer_id: customer.id })).find((x) => x.idempotency_key === input.idempotency_key) ?? null) : null
  if (prior) {
    const done = open ? await orNull(clients.ledger.entry(paymentEntryId(prior.id))) : null
    const ref = invoicePaymentReference(prior.id)
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await clients.invoice.transactions({ limit: 500, offset: page * 500 })
      for (const t of rows) if (t.reference === ref) recorded.set(t.invoice_id, (recorded.get(t.invoice_id) ?? 0) + t.amount_cents)
      if (rows.length < 500) break
    }
    if (done) {
      const invoices = await Promise.all([...recorded.keys()].map((id) => clients.invoice.get(id)))
      return { plan: null, problems: [], customer, prior, recorded, done: { invoices, entry: done }, books: open }
    }
  }

  const problems: Problem[] = []
  const pool = new Map<string, InvoiceLike>()
  for (const inv of await invoicesWhere(clients.invoice, 'finalized')) if (inv.customer_id === customer.id) pool.set(inv.id, inv)
  const ids: string[] = []
  for (const ref of input.invoice_ids ?? []) {
    const inv = await orNull(clients.invoice.get(ref))
    if (!inv) problems.push(missing('invoice_not_found', `invoice ${ref} was not found`))
    else {
      pool.set(inv.id, inv)
      ids.push(inv.id)
    }
  }
  for (const id of recorded.keys()) if (!pool.has(id)) pool.set(id, await clients.invoice.get(id))
  // As they stood before this payment.
  const before = [...pool.values()].map((inv) => {
    const mine = recorded.get(inv.id)
    if (!mine) return inv
    const paid = inv.amount_paid_cents - mine
    return { ...inv, amount_paid_cents: paid, status: inv.status === 'paid' && paid < inv.total_cents ? 'finalized' : inv.status }
  })
  if (problems.length) return { plan: null, problems, customer, prior, recorded, done: null, books: open }

  const base = {
    customer, amount: input.amount, currency: input.currency, date: input.date,
    open_invoices: before, chart, functional_currency: functional ?? '', books: open,
    ...(input.cash_account !== undefined ? { cash_account: input.cash_account } : {}),
    ...(input.rate !== undefined ? { rate: input.rate } : {}),
    ...(input.settle_rate !== undefined ? { settle_rate: input.settle_rate } : {}),
    ...(ids.length ? { invoice_ids: ids } : {}),
  }
  let plan = planPayment(pack, base)
  // The booked value of every foreign invoice it settles or names (a TL payment may name a USD invoice).
  const foreignIds = new Set([...plan.allocations.map((a) => a.invoice_id), ...ids].filter((id) => {
    const inv = pool.get(id)
    return inv && inv.currency !== functional
  }))
  if (open && foreignIds.size) {
    const booked: Record<string, BookedValue> = {}
    for (const id of foreignIds) {
      const entry = await orNull(clients.ledger.entry(saleEntryId(id)))
      const b = entry ? bookedValue(pack, entry, pool.get(id)!.currency) : null
      if (b) booked[id] = b
    }
    plan = planPayment(pack, { ...base, booked })
  }
  return { plan, problems: plan.problems, customer, prior, recorded, done: null, books: open }
}

/**
 * Record a payment received: plan it, charge pay-service (provider `manual`, the caller's key),
 * record it on each settled invoice, post the entry (`pay:<payment id>`, source `bank`).
 *
 * Retrying. pay-service returns the same payment for the same key; each invoice payment is
 * recorded under `pay:<payment id>` and skipped when it is already there; the entry is keyed by
 * the payment. A retry after a partial run therefore plans against the invoices as they were
 * before this payment (its own recorded amounts are added back) and finishes the job.
 *
 * With the books not open: charged and recorded on its invoices the same way (and retried the same
 * way, by the key and the invoice payments' references), nothing is opened or posted, `entry` is
 * null, and no cash account is needed. An amount that settles no invoice is a blocking
 * `payment_unallocated`, found before anything is charged.
 */
export async function recordPayment(clients: FlowClients, input: RecordPaymentInput): Promise<PaymentResult> {
  const prep = await preparePayment(clients, input)
  const { customer, prior, recorded, books: open } = prep
  if (!customer) return { payment: null, invoices: [], entry: null, problems: prep.problems, plan: null }
  if (!input.idempotency_key) {
    return { payment: null, invoices: [], entry: null, problems: [missing('idempotency_key_required', 'a payment needs an idempotency_key')], plan: null }
  }
  if (prep.done) return { payment: prior, invoices: prep.done.invoices, entry: prep.done.entry, problems: [], plan: null }
  const plan = prep.plan
  if (!plan || hasBlocking(prep.problems)) return { payment: null, invoices: [], entry: null, problems: prep.problems, plan }
  const out = [...plan.problems]

  const linked = open ? await openAccounts(clients, customer, plan.open) : customer
  const only = plan.allocations.length === 1 && plan.remainder === 0 ? { invoice_id: plan.allocations[0]!.invoice_id } : {}
  const payment = prior ?? (await clients.pay.charge({
    customer_id: customer.id, amount_cents: input.amount, currency: input.currency, provider: 'manual', idempotency_key: input.idempotency_key, ...only,
  }))
  if (payment.amount_cents !== input.amount || payment.currency !== input.currency) {
    out.push(missing('idempotency_conflict', `idempotency key ${input.idempotency_key} already names a payment of ${payment.amount_cents} ${payment.currency}`))
    return { payment, invoices: [], entry: null, problems: out, plan }
  }
  if (payment.status !== 'succeeded') {
    out.push(missing('payment_failed', `the payment was recorded as ${payment.status}`))
    return { payment, invoices: [], entry: null, problems: out, plan }
  }

  const invoices: InvoiceLike[] = []
  for (const a of plan.allocations) {
    if (recorded.has(a.invoice_id)) invoices.push(await clients.invoice.get(a.invoice_id))
    else invoices.push(await clients.invoice.recordPayment(a.invoice_id, { amount_cents: a.invoice_amount ?? a.amount, method: input.method ?? 'manual', reference: invoicePaymentReference(payment.id) }))
  }
  if (!open) return { payment, invoices, entry: null, problems: out, plan }
  const entry = await clients.ledger.post({
    ...plan.entry,
    id: paymentEntryId(payment.id),
    source_ref: input.reference ?? payment.short_id ?? payment.id,
    payee: linked.name,
  })
  return { payment, invoices, entry, problems: out, plan }
}

/** What a foreign invoice is carried at: the receivable line of its sale entry. */
export function bookedValue(pack: RulePack, entry: JournalEntry, currency: string): BookedValue | null {
  const l = entry.lines.find((x) => x.debit > 0 && x.currency === currency && x.rate && under(x.account, pack.receivablesRoot))
  return l?.rate ? { rate: l.rate, functional: l.debit } : null
}

// ── an expense ──────────────────────────────────────────────────────────────────────────────────

export interface RecordExpenseInput {
  /** customers-service ref of the supplier: id, short id or external id. Optional only with `paid_from`. */
  supplier?: string
  lines: ExpenseLine[]
  price_includes_vat: boolean
  currency: string
  rate?: string
  /** `YYYY-MM-DD`: the supplier invoice's date, the entry's date. */
  date: string
  /** The supplier's invoice number. With the supplier, the entry's identity: the same invoice is never booked twice. */
  document_no?: string
  /** A cash or bank account the expense was paid from on the spot. */
  paid_from?: string
  /** A service bought from abroad, VAT paid as the responsible party (KDV-2). */
  reverse_charge?: boolean
  reverse_charge_account?: string
  /** The entry's identity when there is no supplier invoice number. See `recordExpense`. */
  idempotency_key?: string
  country?: string
}

export interface PreparedExpense {
  /** Null when the supplier could not be read, or the books are not open (a blocking `books_off`). */
  plan: ExpensePlan | null
  /** The plan's problems, plus `already_recorded` when this supplier invoice is in the books already. */
  problems: Problem[]
  supplier: CustomerLike | null
  /** The entry this expense already has (same supplier invoice, or same key): nothing is left to do. */
  existing: JournalEntry | null
}

export interface ExpenseResult {
  entry: JournalEntry | null
  /** The supplier as it stands after the run (accounts linked, defaults remembered). */
  supplier: CustomerLike | null
  problems: Problem[]
  plan: ExpensePlan | null
}

/** Everything `recordExpense` reads before it writes: the supplier, the books, the entry this expense may already have. Writes nothing. */
export async function prepareExpense(clients: FlowClients, input: RecordExpenseInput): Promise<PreparedExpense> {
  const pack = packFor(input.country)
  const { open, chart, functional } = await books(clients)
  if (!open) return { plan: null, problems: [missing('books_off', `${BOOKS_OFF}: an expense is an entry only and cannot be recorded`)], supplier: null, existing: null }
  let supplier: CustomerLike | null = null
  if (input.supplier) {
    supplier = await orNull(clients.customers.get(input.supplier))
    if (!supplier) return { plan: null, problems: [missing('supplier_not_found', `supplier ${input.supplier} was not found`)], supplier: null, existing: null }
  }
  const plan = planExpense(pack, {
    lines: input.lines, price_includes_vat: input.price_includes_vat, currency: input.currency, date: input.date, chart, functional_currency: functional,
    ...(supplier ? { supplier } : {}),
    ...(input.rate !== undefined ? { rate: input.rate } : {}),
    ...(input.document_no !== undefined ? { document_no: input.document_no } : {}),
    ...(input.paid_from !== undefined ? { paid_from: input.paid_from } : {}),
    ...(input.reverse_charge !== undefined ? { reverse_charge: input.reverse_charge } : {}),
    ...(input.reverse_charge_account !== undefined ? { reverse_charge_account: input.reverse_charge_account } : {}),
    ...(input.idempotency_key !== undefined ? { idempotency_key: input.idempotency_key } : {}),
  })
  if (hasBlocking(plan.problems) || !plan.entry.id) return { plan, problems: plan.problems, supplier, existing: null }
  const existing = await orNull(clients.ledger.entry(plan.entry.id))
  if (!existing) return { plan, problems: plan.problems, supplier, existing: null }
  const doc = input.document_no?.trim()
  const problems = supplier && doc
    ? [...plan.problems, { code: 'already_recorded' as const, message: `${supplier.name}'s invoice ${doc} is already in the books (entry ${existing.id}); it was not posted again`, blocking: false }]
    : plan.problems
  return { plan, problems, supplier, existing }
}

/**
 * Record an expense: open and link the supplier's payable when it has none, post the entry
 * (source `invoice_in`, source_ref the supplier's invoice number, payee the supplier), then
 * remember on the supplier what a single-account expense took (`withExpenseDefaults`, its other
 * metadata kept), so `expenseDefaultsOf` can prefill the next one. With the books not open it is a
 * blocking `books_off` and nothing is read or written: an expense is nothing but an entry.
 *
 * Retrying. The entry id is the identity (`expenseEntryId`): with the supplier and its invoice
 * number, the same supplier invoice entered twice gets the existing entry back with a non-blocking
 * `already_recorded`; else with an `idempotency_key`, a retry gets its entry back. With neither,
 * every call is a new expense. The defaults are written after the post: a run that dies in between
 * leaves them as they were (they are a convenience, not books).
 */
export async function recordExpense(clients: FlowClients, input: RecordExpenseInput): Promise<ExpenseResult> {
  const { plan, problems, supplier, existing } = await prepareExpense(clients, input)
  if (!plan || hasBlocking(problems)) return { entry: null, supplier, problems, plan }
  if (existing) return { entry: existing, supplier, problems, plan }
  const linked = supplier ? await openAccounts(clients, supplier, plan.open) : null
  const entry = await clients.ledger.post({ ...plan.entry, ...(linked ? { payee: linked.name } : {}) })
  const after = linked && plan.defaults ? await rememberDefaults(clients, linked, plan.defaults) : linked
  return { entry, supplier: after, problems, plan }
}

/** Write the supplier's expense defaults when they changed, every other metadata key kept. */
async function rememberDefaults(clients: FlowClients, supplier: CustomerLike, d: ExpenseDefaults): Promise<CustomerLike> {
  const now = expenseDefaultsOf(supplier)
  if (now.account === d.account && now.vatRate === d.vatRate && now.vatAccount === d.vatAccount && now.reverseCharge === d.reverseCharge) return supplier
  return clients.customers.update(supplier.id, { metadata: withExpenseDefaults(supplier.metadata, d) })
}

// ── a payment to a supplier ─────────────────────────────────────────────────────────────────────

export interface RecordSupplierPaymentInput {
  /** customers-service ref of the supplier. */
  supplier: string
  /** Minor units of `currency`. */
  amount: number
  currency: string
  rate?: string
  date: string
  /** The cash or bank account the money left. */
  cash_account: string
  /** A payment in the functional currency of a debt kept in this foreign currency (see `planSupplierPayment`). */
  settle_currency?: string
  /** With `settle_currency`: the rate it is settled at; default the debt's carrying rate. */
  settle_rate?: string
  /** The caller's reference (a bank reference): the entry's source_ref. Default the key. */
  reference?: string
  /** Required: the entry's identity, `payout:<key>`. */
  idempotency_key: string
  country?: string
}

/** `RecordSupplierPaymentInput` for a dry run: the key is optional (without it no earlier run is looked for). */
export type PrepareSupplierPaymentInput = Omit<RecordSupplierPaymentInput, 'idempotency_key'> & { idempotency_key?: string }

export interface PreparedSupplierPayment {
  /** Null when the supplier could not be read, the key names another payment, an earlier run finished (`done`), or the books are not open (a blocking `books_off`). */
  plan: SupplierPaymentPlan | null
  problems: Problem[]
  supplier: CustomerLike | null
  /** The entry an earlier run with this key posted: nothing is left to do. */
  done: JournalEntry | null
}

/**
 * Everything `recordSupplierPayment` reads before it writes: the supplier, the entry an earlier run
 * with the key posted, the books, and what the supplier's payable holds at the payment's date
 * (`ledger.balance`). Writes nothing.
 */
export async function prepareSupplierPayment(clients: SupplierPaymentClients, input: PrepareSupplierPaymentInput): Promise<PreparedSupplierPayment> {
  const pack = packFor(input.country)
  const { open, chart, functional } = await books(clients)
  if (!open) return { plan: null, problems: [missing('books_off', `${BOOKS_OFF}: a supplier payment is an entry only and cannot be recorded`)], supplier: null, done: null }
  const supplier = await orNull(clients.customers.get(input.supplier))
  if (!supplier) return { plan: null, problems: [missing('supplier_not_found', `supplier ${input.supplier} was not found`)], supplier: null, done: null }
  const key = input.idempotency_key?.trim()
  const earlier = key ? await orNull(clients.ledger.entry(supplierPaymentEntryId(key))) : null
  if (earlier) {
    // The same key for another payment is a conflict, not a retry.
    const cash = earlier.lines.find((l) => l.account === input.cash_account && l.credit > 0)
    const same = cash !== undefined && (cash.currency && cash.currency !== functional
      ? cash.currency === input.currency && cash.amount === input.amount
      : input.currency === functional && cash.credit === input.amount)
    if (!same) return { plan: null, problems: [missing('idempotency_conflict', `idempotency key ${key} already names another supplier payment (entry ${earlier.id})`)], supplier, done: null }
    return { plan: null, problems: [], supplier, done: earlier }
  }
  // What is owed: the payable's credit balance in the payment's currency. Read only when the
  // query is well formed; otherwise the planner reports what is wrong.
  const payable = customerAccount(supplier, pack.payablesRoot)
  const owed = payable && isDate(input.date) && isCurrencyCode(input.currency)
    ? Math.max(0, -(await clients.ledger.balance(payable, input.date, { currency: input.currency })).books)
    : 0
  // What the payable holds in the foreign currency it settles, and what that is carried at.
  const settleCur = input.settle_currency?.trim() || (input.currency !== functional ? input.currency : '')
  let held: { currency: string; amount: number; functional: number } | undefined
  if (payable && settleCur && isCurrencyCode(settleCur) && isDate(input.date)) {
    // The functional-currency page: each row's debit/credit is what the line is carried at (TL) and
    // `amount` its foreign figure. The page asked in `settleCur` gives debit/credit in that currency
    // and no carrying value, so it cannot say what the debt is carried at.
    const { rows } = await clients.ledger.accountLedger(payable, { to: input.date })
    let amount = 0
    let carried = 0
    for (const r of rows) {
      if (r.currency !== settleCur || r.amount === undefined) continue
      carried += r.credit - r.debit
      amount += (r.credit > 0 ? 1 : -1) * (r.amount ?? 0)
    }
    if (amount > 0 && carried > 0) held = { currency: settleCur, amount, functional: carried }
  }
  const plan = planSupplierPayment(pack, {
    supplier, amount: input.amount, currency: input.currency, date: input.date, cash_account: input.cash_account, owed, chart, functional_currency: functional,
    ...(input.rate !== undefined ? { rate: input.rate } : {}),
    ...(held ? { held } : {}),
    ...(input.settle_currency !== undefined ? { settle_currency: input.settle_currency } : {}),
    ...(input.settle_rate !== undefined ? { settle_rate: input.settle_rate } : {}),
    ...(key ? { idempotency_key: key } : {}),
    ...(input.reference !== undefined ? { reference: input.reference } : {}),
  })
  return { plan, problems: plan.problems, supplier, done: null }
}

export interface SupplierPaymentResult {
  entry: JournalEntry | null
  supplier: CustomerLike | null
  problems: Problem[]
  plan: SupplierPaymentPlan | null
}

/**
 * Record a payment to a supplier: debit its payable for what it owes, credit the cash or bank
 * account, post the entry (`payout:<key>`, source `bank`). What exceeds the payable goes to the
 * supplier's advances account (opened and linked when it has none) and the entry is flagged.
 * pay-service is for money received and is not called.
 *
 * Retrying. The entry is keyed by the caller's key: a retry gets the posted entry back and writes
 * nothing; the same key with another amount or cash account is an `idempotency_conflict`. With the
 * books not open it is a blocking `books_off` and nothing is written.
 */
export async function recordSupplierPayment(clients: SupplierPaymentClients, input: RecordSupplierPaymentInput): Promise<SupplierPaymentResult> {
  const prep = await prepareSupplierPayment(clients, input)
  const { supplier, plan } = prep
  if (!supplier) return { entry: null, supplier: null, problems: prep.problems, plan: null }
  if (!input.idempotency_key?.trim()) {
    return { entry: null, supplier, problems: [missing('idempotency_key_required', 'a supplier payment needs an idempotency_key')], plan: null }
  }
  if (prep.done) return { entry: prep.done, supplier, problems: [], plan: null }
  if (!plan || hasBlocking(prep.problems)) return { entry: null, supplier, problems: prep.problems, plan }
  const linked = await openAccounts(clients, supplier, plan.open)
  const entry = await clients.ledger.post({ ...plan.entry, id: supplierPaymentEntryId(input.idempotency_key.trim()), payee: linked.name })
  return { entry, supplier: linked, problems: prep.problems, plan }
}

// ── invoices that exist without an entry ────────────────────────────────────────────────────────

export interface PostInvoiceResult {
  invoice: InvoiceLike | null
  entry: JournalEntry | null
  problems: Problem[]
  plan: InvoiceEntryPlan | null
}

interface InvoiceCache {
  chart: ChartAccount[]
  functional: string
  customers: Map<string, CustomerLike | null>
  /** By product id. */
  products: Map<string, ProductLike | null>
  /** By SKU, for billing-service's lines; null is "no product with that SKU". */
  skus: Map<string, ProductLike | null>
}

const invoiceCache = (chart: ChartAccount[], functional: string): InvoiceCache =>
  ({ chart, functional, customers: new Map(), products: new Map(), skus: new Map() })

/**
 * Load what `planInvoiceEntry` needs for one invoice: the customer, the products its lines name by
 * id, and by SKU the products billing-service's lines name by code (billing-lines.ts; a code with
 * no product leaves its line unmapped).
 */
async function invoicePlan(
  clients: FlowClients, pack: RulePack, invoice: InvoiceLike, overrides: InvoiceOverrides | undefined, cache: InvoiceCache,
): Promise<{ customer: CustomerLike | null; plan: InvoiceEntryPlan | null; problems: Problem[] }> {
  if (!cache.customers.has(invoice.customer_id)) cache.customers.set(invoice.customer_id, await orNull(clients.customers.get(invoice.customer_id)))
  const customer = cache.customers.get(invoice.customer_id)!
  if (!customer) return { customer: null, plan: null, problems: [missing('customer_not_found', `customer ${invoice.customer_id} was not found`, { invoice_id: invoice.id })] }
  const products: ProductLike[] = []
  for (const id of new Set(invoice.lines.flatMap((l) => (l.product_id ? [l.product_id] : [])))) {
    if (!cache.products.has(id)) cache.products.set(id, await orNull(clients.catalog.get(id)))
    const pr = cache.products.get(id)
    if (pr) products.push(pr)
  }
  const codes = invoice.lines.flatMap((l, i) => {
    const billed = overrides?.lines?.[i] ? null : readBillingLine(l)
    return billed ? [billed.sku] : []
  })
  for (const sku of new Set(codes)) {
    if (!cache.skus.has(sku)) cache.skus.set(sku, await orNull(clients.catalog.getBySku(sku)))
    const pr = cache.skus.get(sku)
    if (pr) products.push({ ...pr, sku })
  }
  const plan = planInvoiceEntry(pack, {
    invoice, customer, products, chart: cache.chart, functional_currency: cache.functional, ...(overrides ? { overrides } : {}),
  })
  return { customer, plan, problems: plan.problems }
}

/**
 * Post the sale entry of an invoice that exists (`sale:<invoice id>`). Idempotent: an invoice
 * that already has its entry gets that entry back and nothing is written. With the books not open
 * it is a blocking `books_off` (nothing else is read).
 */
export async function postInvoice(clients: FlowClients, invoiceRef: string, overrides?: InvoiceOverrides, opts: { country?: string } = {}): Promise<PostInvoiceResult> {
  const pack = packFor(opts.country)
  const b = await books(clients)
  if (!b.open) return { invoice: null, entry: null, problems: [missing('books_off', `${BOOKS_OFF}: an invoice is posted once they are`)], plan: null }
  const invoice = await orNull(clients.invoice.get(invoiceRef))
  if (!invoice) return { invoice: null, entry: null, problems: [missing('invoice_not_found', `invoice ${invoiceRef} was not found`)], plan: null }
  const existing = await orNull(clients.ledger.entry(saleEntryId(invoice.id)))
  if (existing) return { invoice, entry: existing, problems: [], plan: null }
  const { customer, plan, problems } = await invoicePlan(clients, pack, invoice, overrides, invoiceCache(b.chart, b.functional))
  if (!customer || !plan || hasBlocking(problems)) return { invoice, entry: null, problems, plan }
  await openAccounts(clients, customer, plan.open)
  const entry = await clients.ledger.post(plan.entry)
  return { invoice, entry, problems, plan }
}

export interface UnpostedInvoice {
  invoice: InvoiceLike
  /** What `postInvoice` would say about it without overrides (a foreign invoice asks for its rate). */
  problems: Problem[]
}

/**
 * Finalized or paid invoices with no `sale:<id>` entry, each with what is missing to post it. None
 * with the books not open: the invoices raised meanwhile show up here once they are.
 */
export async function unpostedInvoices(clients: FlowClients, opts: { country?: string } = {}): Promise<UnpostedInvoice[]> {
  const pack = packFor(opts.country)
  const b = await books(clients)
  if (!b.open) return []
  const posted = new Set<string>()
  let offset: number | null = 0
  while (offset !== null) {
    const page: { entries: Array<{ id: string }>; next_offset: number | null } = await clients.ledger.entriesPage({ source: 'invoice_out', limit: 10_000, offset })
    for (const e of page.entries) posted.add(e.id)
    offset = page.next_offset
  }
  const invoices = [...(await invoicesWhere(clients.invoice, 'finalized')), ...(await invoicesWhere(clients.invoice, 'paid'))]
    .filter((inv) => !posted.has(saleEntryId(inv.id)))
  if (!invoices.length) return []
  const cache = invoiceCache(b.chart, b.functional)
  const out: UnpostedInvoice[] = []
  for (const invoice of invoices) out.push({ invoice, problems: (await invoicePlan(clients, pack, invoice, undefined, cache)).problems })
  return out
}
