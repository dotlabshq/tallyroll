// tallyroll's own tools for its MCP server (decisions 16, 17 and 18): a sale or a payment received
// becomes the invoice or payment in its service AND the journal entry, in one call; an expense or a
// payment to a supplier becomes its entry (there is no payables service). Each tool is a thin
// wrapper over `@tallyroll/flows`, the same functions the app's screens call; no accounting rule
// lives here.
//
// Books are optional (decision 18): an organization whose chart of accounts is empty still records
// a sale (the invoice) and a payment (pay-service and the invoice), with no entry; the expense and
// supplier-payment tools and tallyroll_post_invoice are then a blocked result (`books_off`). Each
// result says `books: 'open' | 'off'` when the package's result tells (a `books_off` problem, or a
// plan or entry made with the books open); tallyroll_status says it up front.
//
//   import { tallyrollTools } from './flows-tools.ts'
//   composeTools(..., tallyrollTools())
//   // ctx.clients holds ledger (with `balance` and `entriesPage`), customers, catalog, invoice and pay: the services' own clients
//
// The shape is the services' tool sets' (`@baseworks/<service>/mcp`): zod input, a description
// written for a model, `access: 'write'` on anything that writes (a read-only grant neither sees
// nor may call it: @baseworks/mcp refuses it with 403 insufficient_scope), a plain result. A run
// the plan blocks is a normal result with `blocked: true` and its `problems` (code, message, line,
// account), for the agent to fix or ask the person about; a service refusing a call is thrown and
// becomes the house tool error (its code and message).
//
// The plan tools are the runners' own dry runs (`prepareSale`, `preparePayment`, …): the same
// reads the run makes, nothing written.

import { z } from 'zod'
import { defineTool, type McpTool } from '@baseworks/mcp'
import { invoiceNo, RateError, tcmbRate, type TcmbBulletin } from '@tallyroll/flows'
import {
  RATE_PATTERN, booksOpen, expenseEntryId, hasBlocking, postInvoice, prepareExpense, preparePayment, prepareSale, prepareSupplierPayment,
  recordExpense, recordPayment, recordSale, recordSupplierPayment, unpostedInvoices, voidSale,
  type CustomerLike, type ExpenseLine, type ExpensePlan, type InvoiceLike, type InvoiceOverrides, type PaymentLike, type PaymentPlan, type Problem,
  type RecordSaleLine, type SalePlan, type SaleResult, type SupplierPaymentClients, type SupplierPaymentPlan,
} from '@tallyroll/flows'

/** tallyroll_status's one extra ledger read: a page of flagged entries (`LedgerClient.entriesPage`). */
export interface StatusLedgerPort {
  entriesPage(o?: { flagged?: boolean; limit?: number; offset?: number }): Promise<{ entries: unknown[]; next_offset: number | null }>
}

/**
 * What `ctx.clients` must hold for these tools: a supplier payment also reads a balance, so the
 * ledger is `LedgerPort & LedgerBalancePort`, and tallyroll_status lists flagged entries. The
 * services' own clients fit (packages/flows/src/ports.check.ts; `LedgerClient.entriesPage` takes `flagged`).
 */
export type TallyrollMcpClients = SupplierPaymentClients & { ledger: StatusLedgerPort }
type Ctx = { clients: TallyrollMcpClients }

// ── inputs ──────────────────────────────────────────────────────────────────────────────────────

const Date_ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'ISO date, e.g. 2026-11-20')
const Currency = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. TRY, USD').describe('ISO 4217 code, e.g. TRY or USD.')
const Rate = z.string().regex(RATE_PATTERN, 'a decimal string, e.g. "34.5612"')
  .describe('Functional (TRY) units per 1 unit of `currency`, a decimal string ("34.5612"). Required when `currency` is not the books\' functional currency; ignored (with a warning) when it is.')
const CustomerRef = z.string().min(1).describe('The customer: id, short id or external id from the customer directory (customers_*).')
const Key = z.string().min(1)

const ProductLine = z.object({
  product: z.string().min(1).describe('The catalog product: id, short id or SKU (catalog_*). Its VAT rate, and with the books open its revenue account, come from its record (`metadata.books`, set up in the app); none is needed from you.'),
  quantity: z.number().positive().describe('How many.'),
  unit_price: z.number().int().nonnegative().optional().describe('Per unit, integer minor units of `currency` (20.00 USD is 2000). Default: the product\'s list price, when it is in the same currency.'),
  description: z.string().min(1).optional().describe('The invoice line\'s text. Default: the product\'s name.'),
}).strict()

const FreeLine = z.object({
  description: z.string().min(1).describe('The invoice line\'s text.'),
  account: z.string().min(1).optional().describe('The postable revenue account to credit, e.g. 600.01.01.001 (ledger_accounts { postable: true }). Required with the books open (a blocking `line_no_account` otherwise); not used when they are off.'),
  vat_rate: z.number().int().nonnegative().optional().describe('VAT (KDV) percent: 0, 1, 10 or 20. Required with the books open; with them off a line without it is sold at its price with no VAT.'),
  vat_account: z.string().min(1).optional().describe('The postable output VAT account for that rate (under 391). May be left out at rate 0, and always with the books off.'),
  quantity: z.number().positive().describe('How many.'),
  unit_price: z.number().int().nonnegative().describe('Per unit, integer minor units of `currency`.'),
}).strict()

const SaleLines = z.array(z.union([ProductLine, FreeLine])).min(1)
  .describe('What was sold: catalog products (`product`, `quantity`, optional `unit_price`), or a free line (`description`, `quantity`, `unit_price`, and with the books open its `account`, `vat_rate`, `vat_account`), never both on one line. Prefer a catalog product.')

const sale = {
  customer: CustomerRef,
  lines: SaleLines,
  price_includes_vat: z.boolean().describe('true when the prices given (or the list prices) already include VAT. Ask the person if it is not clear.'),
  currency: Currency,
  rate: Rate.optional(),
  date: Date_.describe('The sale\'s day (YYYY-MM-DD): the invoice\'s issue date and the entry\'s date.'),
}

const payment = {
  customer: CustomerRef,
  amount: z.number().int().positive().describe('The money received, integer minor units of `currency` (500,00 TL is 50000).'),
  currency: Currency,
  rate: Rate.optional(),
  date: Date_.describe('The day the money arrived (YYYY-MM-DD).'),
  cash_account: z.string().min(1).optional().describe('The postable cash or bank account the money came into (under 100 or 102), e.g. 102.01.001; a USD account takes only a USD payment. Needed only when the books are open (tallyroll_status says `books`): left out then, the result is blocked with `account_unknown`. Not used when the books are off. Find it with ledger_accounts { postable: true } by the bank\'s name the person gives; never ask the person for a code.'),
  invoice_ids: z.array(z.string().min(1)).min(1).optional().describe('The invoices it settles, in order (id or short id). Default: the customer\'s open invoices in that currency, oldest first. A TL payment for a USD or EUR invoice (common in Turkey) must name that invoice here: it is never matched to another currency on its own.'),
  settle_rate: Rate.optional().describe('Only for a TL payment that names a foreign-currency invoice: TL per one unit of the invoice\'s currency at which the payment is taken off the invoice. Leave it out when the customer paid the invoice\'s booked TL value (it then closes with no difference, within a kuruş); pass the day\'s rate (tallyroll_exchange_rate) or the rate the parties agreed when the customer paid at that rate. The difference to the booked value goes to 646/656 with a non-blocking `fx_difference`: tell the person a kur farkı invoice may be due.'),
}

type SaleArgs = { customer: string; lines: RecordSaleLine[]; price_includes_vat: boolean; currency: string; rate?: string; date: string }
type PaymentArgs = { customer: string; amount: number; currency: string; rate?: string; date: string; cash_account?: string; invoice_ids?: string[]; settle_rate?: string }

const SupplierRef = z.string().min(1).describe('The supplier: id, short id or external id of its record in the customer directory (customers_*, a record with the supplier role).')

const expenseLineBooks = {
  description: z.string().min(1).describe('The line\'s text, as on the supplier\'s invoice or receipt.'),
  account: z.string().min(1).describe('The postable account debited for the net (ledger_accounts { postable: true }): an expense account (the class 7 cost centres 710-797, e.g. 770 general administration, or class 6 630-632, 653-661, 680-689 for a company without class 7), stock 150-157, a fixed asset 250-268, or prepaid 180 / 280.'),
  vat_rate: z.number().int().nonnegative().describe('VAT (KDV) percent: 0, 1, 10 or 20. Under reverse charge, the rate the KDV-2 is computed at (20 for most services).'),
  vat_account: z.string().min(1).optional().describe('The postable input VAT account for that rate (under 191); under reverse charge the one for VAT paid as the responsible party ("sorumlu sıfatıyla", KDV-2). May be left out only at rate 0.'),
}

const ExpenseLine_ = z.union([
  z.object({
    ...expenseLineBooks,
    unit_price: z.number().int().nonnegative().describe('Per unit, integer minor units of `currency`.'),
    quantity: z.number().positive().optional().describe('How many; default 1.'),
  }).strict(),
  z.object({
    ...expenseLineBooks,
    amount: z.number().int().nonnegative().describe('The line\'s total, integer minor units of `currency`.'),
  }).strict(),
])

const expense = {
  supplier: SupplierRef.optional().describe('The supplier: id, short id or external id of its record in the customer directory (customers_*, a record with the supplier role). Required unless `paid_from` is given; its payable (under 320) is credited, and a supplier with none gets a sub-account opened and linked.'),
  lines: z.array(ExpenseLine_).min(1)
    .describe('The invoice\'s or receipt\'s lines: each with `description`, `account`, `vat_rate`, `vat_account`, and either `unit_price` (with an optional `quantity`) or `amount` (the line total), never both.'),
  price_includes_vat: z.boolean().describe('true when the amounts given already include VAT (a receipt\'s total usually does; a supplier invoice\'s lines usually do not). Never true with `reverse_charge`. Ask the person if it is not clear.'),
  currency: Currency,
  rate: Rate.optional(),
  date: Date_.describe('The supplier invoice\'s (or receipt\'s) date (YYYY-MM-DD): the entry\'s date.'),
  document_no: z.string().min(1).optional().describe('The supplier\'s invoice number: the entry\'s source_ref and, with `supplier`, its identity (the same supplier invoice is never entered twice).'),
  paid_from: z.string().min(1).optional().describe('Paid on the spot: the postable cash or bank account (under 100 or 102) the money left; it is credited instead of the supplier\'s payable, and no supplier is needed (a bank fee, a receipt paid by card).'),
  reverse_charge: z.boolean().optional().describe('true for a service bought from abroad (hosting, domains, SaaS: Hetzner, NameSilo, a foreign subscription): the supplier is owed the net only, and the KDV is posted as reverse charge (KDV-2), debited to input VAT and credited to the reverse-charge account under 360. Default false.'),
  reverse_charge_account: z.string().min(1).optional().describe('The postable reverse-charge VAT account (under 360). Default: the one the chart names for it; none is a blocking problem.'),
}

type ExpenseArgs = {
  supplier?: string; lines: ExpenseLine[]; price_includes_vat: boolean; currency: string; rate?: string; date: string
  document_no?: string; paid_from?: string; reverse_charge?: boolean; reverse_charge_account?: string; idempotency_key?: string
}

const supplierPayment = {
  supplier: SupplierRef,
  amount: z.number().int().positive().describe('The money paid, integer minor units of `currency` (1.200,00 TL is 120000).'),
  currency: Currency,
  rate: Rate.optional(),
  date: Date_.describe('The day the money left (YYYY-MM-DD); what the supplier is owed is read as of that day.'),
  cash_account: z.string().min(1).describe('The postable cash or bank account the money left (under 100 or 102), e.g. 102.01.001. A USD account takes only a USD payment. When a partner paid the supplier out of their own pocket, the partner\'s account under 331 (Ortaklara borçlar), e.g. 331.01: the company then owes the partner; paying the partner back later is a ledger entry 331 / 102.'),
  reference: z.string().min(1).optional().describe('The bank\'s reference: the entry\'s source_ref. Default: the idempotency key.'),
  settle_currency: Currency.optional().describe('Only for a TL payment of a debt kept in USD or EUR (an invoice the supplier issued in that currency, paid in TL): that currency. The payable comes off at what the debt is carried at; anything the TL is worth beyond it goes to the supplier\'s advances. Without it a TL payment settles only the TL debt.'),
  settle_rate: Rate.optional().describe('With `settle_currency`: TL per one unit of it at which the bank converted the payment. Leave it out when the TL paid is the booked value of the debt. The difference to the booked value goes to 646/656 with a non-blocking `fx_difference`.'),
}

type SupplierPaymentArgs = { supplier: string; amount: number; currency: string; rate?: string; date: string; cash_account: string; reference?: string; idempotency_key?: string; settle_currency?: string; settle_rate?: string }

const LineOverride = z.object({
  index: z.number().int().nonnegative().describe('The invoice line, 0-based, as invoice_get lists them.'),
  account: z.string().min(1).describe('The postable revenue account for that line.'),
  vat_rate: z.number().int().nonnegative().describe('VAT percent of that line: 0, 1, 10 or 20.'),
  vat_account: z.string().min(1).optional().describe('The output VAT account for that rate; may be left out at rate 0.'),
}).strict()

// ── results ─────────────────────────────────────────────────────────────────────────────────────

type Entry = NonNullable<SaleResult['entry']>

const invoiceOut = (i: InvoiceLike) => ({
  id: i.id, number: invoiceNo(i), status: i.status, customer_id: i.customer_id, currency: i.currency,
  total_cents: i.total_cents, amount_paid_cents: i.amount_paid_cents,
})

const paymentOut = (p: PaymentLike) => ({
  id: p.id, ...(p.short_id ? { short_id: p.short_id } : {}), customer_id: p.customer_id, amount_cents: p.amount_cents, currency: p.currency, status: p.status,
})

const entryOut = (e: Entry) => ({
  id: e.id, date: e.date, source: e.source, source_ref: e.source_ref, payee: e.payee, description: e.description,
  flagged: e.flagged, ...(e.todo ? { todo: e.todo } : {}), lines: e.lines,
})

const blocked = (problems: Problem[]) => ({ blocked: hasBlocking(problems), problems })

type BooksState = 'open' | 'off'
const isBooksOff = (problems: Problem[]) => problems.some((p) => p.code === 'books_off')
/**
 * `books` as far as the package's result tells, with no extra call: a `books_off` problem says
 * off; a plan or an entry made without one says open (`known`); otherwise (the customer was not
 * found before the chart was read, say) it is left out.
 */
const booksState = (problems: Problem[], known: boolean): { books?: BooksState } =>
  isBooksOff(problems) ? { books: 'off' } : known ? { books: 'open' } : {}
const keyRequired = (message: string): Problem => ({ code: 'idempotency_key_required', message, blocking: true })

const supplierOut = (s: CustomerLike) => ({ id: s.id, name: s.name, metadata: s.metadata })

// With the books off a sale's or payment's planned entry has no lines and is never posted: shown as null.
const plannedEntry = <E>(entry: E | undefined, problems: Problem[]): E | null => (entry && !isBooksOff(problems) ? entry : null)

const salePlanOut = (plan: SalePlan | null, problems: Problem[]) => ({
  ...blocked(problems),
  ...booksState(problems, plan !== null),
  invoice: plan?.invoice ?? null,
  totals: plan?.totals ?? null,
  entry: plannedEntry(plan?.entry, problems),
  accounts_to_open: plan?.open ?? [],
})

const paymentPlanOut = (plan: PaymentPlan | null, problems: Problem[], done: Entry | null) => ({
  ...blocked(problems),
  ...booksState(problems, plan !== null || done !== null),
  allocations: plan?.allocations ?? [],
  remainder: plan?.remainder ?? 0,
  entry: plannedEntry(plan?.entry, problems),
  accounts_to_open: plan?.open ?? [],
  ...(done ? { existing_entry: entryOut(done) } : {}),
})

const expensePlanOut = (plan: ExpensePlan | null, problems: Problem[], supplier: CustomerLike | null, existing: Entry | null) => ({
  ...blocked(problems),
  ...booksState(problems, plan !== null || existing !== null),
  entry: plan?.entry ?? null,
  totals: plan?.totals ?? null,
  accounts_to_open: plan?.open ?? [],
  supplier: supplier ? supplierOut(supplier) : null,
  ...(existing ? { existing_entry: entryOut(existing) } : {}),
})

const supplierPaymentPlanOut = (plan: SupplierPaymentPlan | null, problems: Problem[], supplier: CustomerLike | null, done: Entry | null) => ({
  ...blocked(problems),
  ...booksState(problems, plan !== null || done !== null),
  owed: plan?.owed ?? null,
  to_payable: plan?.to_payable ?? 0,
  remainder: plan?.remainder ?? 0,
  entry: plan?.entry ?? null,
  accounts_to_open: plan?.open ?? [],
  supplier: supplier ? supplierOut(supplier) : null,
  ...(done ? { existing_entry: entryOut(done) } : {}),
})

// ── the tools ───────────────────────────────────────────────────────────────────────────────────

/** How many rows tallyroll_status reads for a count: one page, never more. A count that fills it is "at least". */
export const STATUS_PAGE = 200

/** A read that a ledger not there for this organization (404) answers with null. */
async function ledgerOrNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    const status = typeof e === 'object' && e !== null ? (e as { status?: unknown }).status : undefined
    if (status === 404) return null
    throw e
  }
}

/** TCMB bulletins of past days, which never change; shared by every caller of this process. */
const TCMB_CACHE = new Map<string, TcmbBulletin | null>()

export function tallyrollTools(): McpTool<TallyrollMcpClients>[] {
  return [
    defineTool({
      name: 'tallyroll_exchange_rate',
      title: 'TCMB exchange rate for a date',
      description:
        'The Central Bank of Turkey (TCMB) rate of a currency against the lira for a date, fetched by tallyroll (you have no internet: use this instead of asking the person or guessing). ' +
        'By default (`mode: in_force`) it is the rate in force on that date, from the bulletin announced on the last business day before it: what a foreign-currency invoice of that date is converted at under Turkish rules (VUK 280; use `forex_buying`). ' +
        '`mode: announced` gives the bulletin announced on the date itself (or the last one before it). Returns `rate` with `forex_buying`, `forex_selling`, `banknote_buying`, `banknote_selling` as decimal strings per `unit` (JPY is per 100), and `announced_on`, the bulletin date. ' +
        'Pass `forex_buying` as the line `rate` of a sale, payment or expense when the person has no bank rate of their own; if they give the rate their bank applied, use theirs and say which you used. Read only.',
      input: z.object({
        currency: z.string().regex(/^[A-Za-z]{3}$/).describe('ISO code, e.g. USD or EUR'),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD; default today'),
        mode: z.enum(['in_force', 'announced']).optional(),
      }),
      access: 'read',
      run: async (_ctx: Ctx, args: { currency: string; date?: string; mode?: 'in_force' | 'announced' }) => {
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })
        try {
          return await tcmbRate(args.currency, args.date ?? today, { mode: args.mode ?? 'in_force', today, cache: TCMB_CACHE })
        } catch (e) {
          if (e instanceof RateError) return { error: e.code, message: e.message }
          throw e
        }
      },
    }),

    defineTool({
      name: 'tallyroll_status',
      title: 'Where the books stand (call this first)',
      description:
        'One call to make first in a conversation: says whether the organization keeps books and what is waiting. Returns `books` (`open`: the chart of accounts is loaded, sales and payments get journal entries and expenses can be recorded; `off`: no chart, so a sale is only its invoice and a payment only its payment, there is no entry, the expense and supplier-payment tools are refused with `books_off`, and nothing about accounts should be asked of the person), ' +
        '`functional_currency` (what the books count in, TRY unless set; null when the organization has no ledger), `country` (the rule pack, TR), and `counts`: `open_invoices` (issued and not fully paid) and `flagged_entries` (entries posted with something undecided, for the accountant). ' +
        'Each count reads one page of at most 200; a count named in `at_least` filled its page and may be higher. Invoices with no journal entry are not counted here (that needs every invoice read): call tallyroll_unposted_invoices when the person asks about them. An error `ledger_refused` means the ledger refused access, not that the books are off: record nothing and tell the person. Read only.',
      input: z.object({}),
      access: 'read',
      run: async (ctx: Ctx) => {
        const open = await booksOpen(ctx.clients)
        const settings = await ledgerOrNull(ctx.clients.ledger.settings())
        const invoices = await ctx.clients.invoice.list({ status: 'finalized', limit: STATUS_PAGE })
        const flagged = open ? await ctx.clients.ledger.entriesPage({ flagged: true, limit: STATUS_PAGE }) : { entries: [], next_offset: null }
        const at_least = [
          ...(flagged.next_offset !== null ? ['flagged_entries'] : []),
          ...(invoices.length >= STATUS_PAGE ? ['open_invoices'] : []),
        ]
        return {
          books: (open ? 'open' : 'off') satisfies BooksState,
          functional_currency: settings?.functional_currency ?? null,
          country: 'TR',
          counts: { open_invoices: invoices.length, flagged_entries: flagged.entries.length },
          ...(at_least.length ? { at_least } : {}),
        }
      },
    }),

    defineTool({
      name: 'tallyroll_plan_sale',
      title: 'Plan a sale (nothing written)',
      description:
        'Shows what tallyroll_record_sale would do with the same input, WITHOUT writing anything: the invoice it would raise (`invoice`: its lines, including one "KDV %N" line per VAT rate so the invoice total is the gross), the journal entry it would post (`entry`: lines with account, debit, credit, in kuruş; null when the books are off), `totals` (net, vat, gross in the sale currency; functional_gross in TRY), the accounts it would open for a customer that has none (`accounts_to_open`), `books` (open or off) and `problems`. ' +
        'Use it to show the person what will be created (who, what, amount, VAT) before recording, or when you are unsure of a price or whether it includes VAT. `blocked: true` means tallyroll_record_sale would refuse it: each problem says what is missing (`code`, `message`, the input `line` or `account` it is about). A product with no revenue account (`product_no_account`) is a setup step on the product in the app, not something to pick yourself. Read only.',
      input: z.object(sale),
      access: 'read',
      run: async (ctx: Ctx, a: SaleArgs) => {
        const prep = await prepareSale(ctx.clients, a)
        return salePlanOut(prep.plan, prep.problems)
      },
    }),

    defineTool({
      name: 'tallyroll_record_sale',
      title: 'Record a sale: invoice and journal entry',
      description:
        'Records a sale in one call: creates and finalizes the invoice in invoice-service and, when the books are open, posts its sale entry (receivable / revenue / output VAT, id `sale:<invoice id>`, source invoice_out, the invoice number as source_ref). WRITES, and the invoice is permanent. Do NOT also post a ledger entry for it. ' +
        'With the books off (an empty chart of accounts) only the invoice is raised: `entry` is null, a non-blocking `books_off` says so, no account or rate is needed, and the invoice is posted later from the app once the books open. ' +
        'Products bring their own VAT rate and revenue account (their `metadata.books`, set up in the app); the customer brings its receivable (its `metadata.books`), and a customer with none gets a new sub-account under 120 opened and linked (said in `problems` as a warning). Never ask the person about accounts. ' +
        'Amounts are integer minor units of `currency`; a foreign-currency sale needs `rate` when the books are open. Find the customer and product with customers_list and catalog_list rather than asking; ask the person only what you cannot find (which product, the price, whether it includes VAT). Run tallyroll_plan_sale first and show the person what will be created. ' +
        '`idempotency_key` makes a retry safe: the same key with the same sale finds the invoice already raised and records nothing new (also when you add `external_number` or another date on the retry), and the same key with other lines or currency is a blocking `idempotency_conflict`; so name this one sale with it and reuse it when you retry. ' +
        'The invoice number comes from the organization\'s series (Faturalar → Fatura serisi; 1, 2, 3 without one); for an invoice already issued elsewhere pass its `external_number`. ' +
        'Returns `invoice` (id, number as printed, total_cents), `entry` (id, date, lines; null with the books off), `totals`, `books`, `problems` and `blocked`. When `blocked` is true NOTHING was written: read `problems` (code, message, line, account), fix what they name or ask the person, then call again. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        ...sale,
        due_date: Date_.optional().describe('When the invoice is due (YYYY-MM-DD).'),
        idempotency_key: Key.describe('Names this one sale; the same key never raises a second invoice for it.'),
        external_number: z.string().min(1).max(64).optional().describe('The number the invoice already has in another system, e.g. the e-Fatura portal\'s BSF2026000000148: the invoice keeps it as its number (the organization\'s own series does not advance). Unique: the same number again finds the invoice already recorded; another sale with it is refused with `external_number_taken`. Leave it out for an invoice tallyroll numbers itself.'),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: SaleArgs & { due_date?: string; idempotency_key: string; external_number?: string }) => {
        const r = await recordSale(ctx.clients, a)
        return {
          ...blocked(r.problems),
          ...booksState(r.problems, r.plan !== null),
          invoice: r.invoice ? invoiceOut(r.invoice) : null,
          entry: r.entry ? entryOut(r.entry) : null,
          ...(r.plan ? { totals: r.plan.totals } : {}),
        }
      },
    }),

    defineTool({
      name: 'tallyroll_plan_payment',
      title: 'Plan a payment received (nothing written)',
      description:
        'Shows what tallyroll_record_payment would do with the same input, WITHOUT writing anything: which invoices it would settle and by how much (`allocations`, in the payment currency), what is left over for the customer\'s advances account (`remainder`), the bank entry it would post (`entry`: lines with account, debit, credit in kuruş, with an FX gain or loss line for a foreign invoice paid at another rate; null when the books are off), accounts it would open (`accounts_to_open`), `books` (open or off) and `problems`. ' +
        'Without `invoice_ids` it shows which of the customer\'s open invoices the money would settle, oldest first: the quickest way to see whether a payment matches an invoice. Use it when you are unsure which invoices a payment is for, or when the person should confirm first. `blocked: true` means tallyroll_record_payment would refuse it; each problem says why. With the books off, an amount that settles no invoice is a blocking `payment_unallocated`: raise the invoice first (tallyroll_record_sale, after asking what it was for). ' +
        'Pass the `idempotency_key` you will record it with when an earlier tallyroll_record_payment with that key may have run (a retry after an error): the plan then counts what that run already recorded on the invoices, as the record call will, and when that run finished it returns its entry as `existing_entry` (recording again would write nothing). Read only.',
      input: z.object({
        ...payment,
        idempotency_key: Key.optional().describe('The key tallyroll_record_payment will be (or was) called with; optional here. With it, what an earlier run with that key did is taken into account.'),
      }),
      access: 'read',
      run: async (ctx: Ctx, a: PaymentArgs & { idempotency_key?: string }) => {
        const prep = await preparePayment(ctx.clients, a)
        return paymentPlanOut(prep.plan, prep.problems, prep.done?.entry ?? null)
      },
    }),

    defineTool({
      name: 'tallyroll_record_payment',
      title: 'Record a payment received: payment, invoices and journal entry',
      description:
        'Records money received from a customer in one call: the payment in pay-service (provider manual), the payment on each invoice it settles in invoice-service and, when the books are open, the bank entry (cash or bank / receivable, anything left over to the customer\'s advances account and flagged, id `pay:<payment id>`, source bank). WRITES, and the payment is permanent. Do NOT also post a ledger entry or call pay_charge / invoice_record_payment for it. ' +
        'By default it settles the customer\'s open invoices in that currency oldest first; pass `invoice_ids` to name them. A TL payment closes a USD or EUR invoice only when that invoice is named (see `settle_rate`); `allocations` then carry `invoice_amount` and `invoice_currency`, what was taken off the invoice. Amounts are integer minor units; a foreign-currency payment needs `rate` when the books are open. ' +
        'With the books open `cash_account` is required (left out, the result is blocked with `account_unknown`): find it with ledger_accounts { postable: true } from the bank the person names. With the books off no account is used: `entry` is null with a non-blocking `books_off`, and an amount that settles no invoice is a blocking `payment_unallocated` (raise the invoice first). Run tallyroll_plan_payment first when unsure. ' +
        '`idempotency_key` makes it safe to retry: the same key returns the payment already recorded and finishes whatever a failed run left undone, recording nothing twice; name this one receipt with it (a bank reference) and reuse it when you retry. ' +
        'Returns `payment`, `invoices` (as they stand after it), `allocations`, `remainder`, `entry` (null with the books off), `books`, `problems` and `blocked`. When `blocked` is true nothing was written (except, for `idempotency_conflict` or `payment_failed`, the payment that key already names): read `problems`, fix what they name or ask the person. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        ...payment,
        reference: z.string().min(1).optional().describe('The bank\'s or receipt\'s reference: the entry\'s source_ref. Default: the payment\'s short id.'),
        idempotency_key: Key.describe('Names this one receipt; the same key never records it twice.'),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: PaymentArgs & { reference?: string; idempotency_key: string }) => {
        const r = await recordPayment(ctx.clients, a)
        return {
          ...blocked(r.problems),
          ...booksState(r.problems, r.plan !== null || r.entry !== null),
          payment: r.payment ? paymentOut(r.payment) : null,
          invoices: r.invoices.map(invoiceOut),
          ...(r.plan ? { allocations: r.plan.allocations, remainder: r.plan.remainder } : {}),
          entry: r.entry ? entryOut(r.entry) : null,
        }
      },
    }),

    defineTool({
      name: 'tallyroll_unposted_invoices',
      title: 'Invoices with no journal entry',
      description:
        'Lists finalized or paid invoices that have no sale entry in the books yet: invoices raised outside tallyroll_record_sale (by subscriptions in billing-service, or with invoice_* tools directly). Each comes with the `problems` tallyroll_post_invoice would report for it without overrides (`blocked` says whether it can be posted as it is): a foreign-currency invoice asks for its `rate`, a line with no product asks for its account and VAT rate. ' +
        'With the books off it is always empty (nothing is posted until the books open). It reads every finalized and paid invoice, so call it when the person asks about invoices missing from the books, not on every turn. ' +
        'Returns `{ invoices: [{ invoice, blocked, problems }] }`. Read only.',
      input: z.object({}),
      access: 'read',
      run: async (ctx: Ctx) => ({
        invoices: (await unpostedInvoices(ctx.clients)).map((u) => ({ invoice: invoiceOut(u.invoice), ...blocked(u.problems) })),
      }),
    }),

    defineTool({
      name: 'tallyroll_post_invoice',
      title: 'Post the journal entry of an existing invoice',
      description:
        'Posts the sale entry (id `sale:<invoice id>`) of an invoice that already exists but has none: one listed by tallyroll_unposted_invoices. WRITES. Lines naming a catalog product use the product\'s books (its `metadata.books`); the "KDV %N" lines give the VAT; anything else needs `overrides`. With the books off it is a blocking `books_off` and nothing is read or written. ' +
        'An invoice that already has its entry gets that entry back and nothing is written, so a retry is safe. Returns `invoice`, `entry`, `books`, `problems` and `blocked`; when `blocked` is true nothing was written: give the `overrides` the problems ask for (a `rate` for a foreign invoice, `lines` books for a line with no product, `price_includes_vat` when the invoice has no VAT line for a rate) or ask the person. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        invoice: z.string().min(1).describe('The invoice\'s id or its short id.'),
        overrides: z.object({
          lines: z.array(LineOverride).optional().describe('Books for invoice lines, by index; they win over the product\'s.'),
          price_includes_vat: z.boolean().optional().describe('For lines whose VAT rate has no "KDV %N" line on the invoice: true reads their amounts as VAT-inclusive and splits them.'),
          rate: Rate.optional(),
          date: Date_.optional().describe('The entry\'s date; default the invoice\'s issue date.'),
        }).strict().optional(),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: { invoice: string; overrides?: { lines?: Array<z.infer<typeof LineOverride>>; price_includes_vat?: boolean; rate?: string; date?: string } }) => {
        const r = await postInvoice(ctx.clients, a.invoice, toOverrides(a.overrides))
        return {
          ...blocked(r.problems),
          ...booksState(r.problems, r.invoice !== null),
          invoice: r.invoice ? invoiceOut(r.invoice) : null,
          entry: r.entry ? entryOut(r.entry) : null,
        }
      },
    }),

    defineTool({
      name: 'tallyroll_void_sale',
      title: 'Void an invoice and take its sale out of the books',
      description:
        'Voids an invoice AND, with the books open, reverses its sale entry (`sale:<invoice id>`) in the same call, so the receivable, revenue and VAT leave the books with it. Use it instead of invoice_void for any invoice tallyroll recorded or posted. WRITES. ' +
        'An invoice with money on it is refused (`invoice_has_payments`): a payment is undone first, and that is the person\'s step. An invoice that had no sale entry is voided with a non-blocking `sale_entry_missing`. Safe to retry: a void invoice is not voided twice and a reversed entry is not reversed twice (the reversal already posted comes back), so a run that failed between the two steps is finished by calling again. ' +
        'Confirm with the person first, naming the invoice and its total: a voided invoice cannot be brought back (a new one is raised instead). Returns `invoice`, `reversal` (null with the books off or no entry), `problems` and `blocked`. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        invoice: z.string().min(1).describe('The invoice\'s id or its short id.'),
        reason: z.string().min(1).max(500).describe('Why it is voided, in the person\'s words; kept on the invoice and on the reversal.'),
        date: Date_.optional().describe('The reversal\'s date; default today. A closed period cannot take it: then give a date in an open one.'),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: { invoice: string; reason: string; date?: string }) => {
        const r = await voidSale(ctx.clients, a)
        return {
          ...blocked(r.problems),
          invoice: r.invoice ? invoiceOut(r.invoice) : null,
          reversal: r.reversal ? entryOut(r.reversal) : null,
        }
      },
    }),

    defineTool({
      name: 'tallyroll_plan_expense',
      title: 'Plan an expense (nothing written)',
      description:
        'Shows what tallyroll_record_expense would do with the same input, WITHOUT writing anything: the journal entry it would post (`entry`: lines with account, debit, credit in kuruş; foreign lines with currency, amount, rate), `totals` (net, vat, gross in the expense currency; functional_gross in TRY; reverse_charge_vat in kuruş), the accounts it would open for a supplier that has no payable (`accounts_to_open`), the `supplier` record, `books` and `problems`. With the books off it is a blocking `books_off` (an expense is an entry only and cannot be recorded). ' +
        'When the entry already exists (the same supplier and `document_no`, or the same `idempotency_key`) it is returned as `existing_entry`: recording would write nothing. ' +
        'Use it to show the person what will be recorded, or when you are unsure of an account, a VAT rate, whether amounts include VAT or whether it is reverse charge. Read the supplier with customers_get first: what it usually posts to is remembered on its record under `metadata.books.expense` (`account`, `vat_rate`, `vat_account`, `reverse_charge`); reuse it rather than asking. `blocked: true` means tallyroll_record_expense would refuse it; each problem says what is missing (`code`, `message`, the input `line` or `account`). Read only.',
      input: z.object({
        ...expense,
        idempotency_key: Key.optional().describe('The key tallyroll_record_expense will be called with, when the expense has no supplier invoice number.'),
      }),
      access: 'read',
      run: async (ctx: Ctx, a: ExpenseArgs) => {
        const prep = await prepareExpense(ctx.clients, a)
        return expensePlanOut(prep.plan, prep.problems, prep.supplier, prep.existing)
      },
    }),

    defineTool({
      name: 'tallyroll_record_expense',
      title: 'Record an expense: its journal entry',
      description:
        'Records an expense or purchase (a supplier\'s invoice, a receipt, a bank fee) as its journal entry, in one call (only when the books are open: with them off it is a blocking `books_off` and nothing is written): each line\'s account debited for its net, input VAT (191) for its VAT, and the supplier\'s payable (320) credited for the gross, or `paid_from` (a cash or bank account) when it was paid on the spot. Source invoice_in, the supplier\'s invoice number as source_ref. WRITES. It creates an entry only: there is no supplier-invoice record anywhere else (invoice_* is sales only), so do NOT also post a ledger entry or raise an invoice for it. A supplier with no payable gets a sub-account under 320 opened and linked (a warning in `problems`). ' +
        'Reverse charge (`reverse_charge: true`) is for a service bought from abroad (hosting, domains, SaaS: Hetzner, NameSilo, a foreign subscription): the supplier is owed the net only, and the KDV is posted debit input VAT / credit the reverse-charge account (360), in TRY. Withholding tax (stopaj: rent paid to a person, a freelancer\'s invoice) is NOT handled: record such an expense with ledger_post_entry, with its 360 withholding line. ' +
        'Amounts are integer minor units of `currency`; a foreign-currency expense needs `rate`. Ask the person for the supplier, what it was for, the amount and whether it includes VAT; read the supplier with customers_get to reuse what it posted to last time (`metadata.books.expense`: `account`, `vat_rate`, `vat_account`, `reverse_charge`, remembered after each single-account expense); when it has none, take the postable expense account (ledger_accounts { postable: true }) whose name plainly matches what was bought; when none plainly does, do not guess: say the accountant should choose it (Giderler in the app). Never ask the person for an account code. Run tallyroll_plan_expense first when unsure. ' +
        'Identity: with `supplier` and `document_no` the entry is that supplier invoice, so entering it again returns the existing entry with a non-blocking `already_recorded` problem and writes nothing. Without both, `idempotency_key` is required: name this one expense with it and reuse it when you retry. ' +
        'Returns `entry`, `totals`, `supplier` (as it stands after it), `books`, `problems` and `blocked`. When `blocked` is true NOTHING was written: read `problems` (code, message, line, account), fix what they name or ask the person, then call again. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        ...expense,
        idempotency_key: Key.optional().describe('Names this one expense; required unless both `supplier` and `document_no` are given (they are its identity then). The same key never records it twice.'),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: ExpenseArgs) => {
        // The package's identity rule: without one, every call would be a new expense.
        if (!expenseEntryId({ supplier_id: a.supplier ?? null, document_no: a.document_no ?? null, idempotency_key: a.idempotency_key ?? null })) {
          return { ...blocked([keyRequired('an expense with no supplier invoice number (supplier and document_no) needs an idempotency_key')]), entry: null, supplier: null }
        }
        const r = await recordExpense(ctx.clients, a)
        return {
          ...blocked(r.problems),
          ...booksState(r.problems, r.plan !== null || r.entry !== null),
          entry: r.entry ? entryOut(r.entry) : null,
          ...(r.plan ? { totals: r.plan.totals } : {}),
          supplier: r.supplier ? supplierOut(r.supplier) : null,
        }
      },
    }),

    defineTool({
      name: 'tallyroll_plan_supplier_payment',
      title: 'Plan a payment to a supplier (nothing written)',
      description:
        'Shows what tallyroll_record_supplier_payment would do with the same input, WITHOUT writing anything: what the supplier\'s payable holds on that date in the payment\'s currency (`owed`), how much of the payment settles it (`to_payable`) and what is left over for the supplier\'s advances account (`remainder`), the bank entry it would post (`entry`), accounts it would open (`accounts_to_open`), the `supplier` record, `books` and `problems`. With the books off it is a blocking `books_off`. ' +
        'With the `idempotency_key` of an earlier tallyroll_record_supplier_payment that already posted, its entry comes back as `existing_entry` (recording again would write nothing). `blocked: true` means tallyroll_record_supplier_payment would refuse it; each problem says why. Read only.',
      input: z.object({
        ...supplierPayment,
        idempotency_key: Key.optional().describe('The key tallyroll_record_supplier_payment will be (or was) called with; optional here.'),
      }),
      access: 'read',
      run: async (ctx: Ctx, a: SupplierPaymentArgs) => {
        const prep = await prepareSupplierPayment(ctx.clients, a)
        return supplierPaymentPlanOut(prep.plan, prep.problems, prep.supplier, prep.done)
      },
    }),

    defineTool({
      name: 'tallyroll_record_supplier_payment',
      title: 'Record a payment to a supplier: its journal entry',
      description:
        'Records money paid to a supplier as its bank entry, in one call (only when the books are open: with them off it is a blocking `books_off` and nothing is written): the supplier\'s payable (320) debited up to what it holds on that date, the cash or bank account credited; anything paid beyond what is owed goes to the supplier\'s advances account (159, opened and linked when missing) and the entry is flagged with a to-do. Id `payout:<idempotency_key>`, source bank. WRITES. It creates an entry only: pay_* is for money received and is not called, so do NOT also post a ledger entry for it. ' +
        'It settles what the payable holds, not named invoices. A foreign-currency payment of a debt in the same currency debits the payable at what the debt is carried at and books the exchange difference to 646/656 (`fx_difference`); a TL payment of a USD or EUR debt names that currency in `settle_currency`. Withholding tax (stopaj) is not handled. Ask the person for the supplier, the amount and the account the money left; run tallyroll_plan_supplier_payment first when unsure. ' +
        '`idempotency_key` makes it safe to retry: the same key returns the entry already posted and writes nothing, and the same key for another amount or account is a blocking `idempotency_conflict`; name this one payment with it (a bank reference) and reuse it when you retry. ' +
        'Returns `entry`, `owed`, `to_payable`, `remainder`, `supplier`, `books`, `problems` and `blocked`. When `blocked` is true NOTHING was written: read `problems`, fix what they name or ask the person. It is recorded as you, the agent acting for the person who connected you.',
      input: z.object({
        ...supplierPayment,
        idempotency_key: Key.describe('Names this one payment; the same key never posts it twice.'),
      }),
      access: 'write',
      run: async (ctx: Ctx, a: SupplierPaymentArgs & { idempotency_key: string }) => {
        const r = await recordSupplierPayment(ctx.clients, a)
        return {
          ...blocked(r.problems),
          ...booksState(r.problems, r.plan !== null || r.entry !== null),
          entry: r.entry ? entryOut(r.entry) : null,
          ...(r.plan ? { owed: r.plan.owed, to_payable: r.plan.to_payable, remainder: r.plan.remainder } : {}),
          supplier: r.supplier ? supplierOut(r.supplier) : null,
        }
      },
    }),
  ]
}

function toOverrides(o: { lines?: Array<z.infer<typeof LineOverride>>; price_includes_vat?: boolean; rate?: string; date?: string } | undefined): InvoiceOverrides | undefined {
  if (!o) return undefined
  const { lines, ...rest } = o
  return {
    ...rest,
    ...(lines?.length
      ? { lines: Object.fromEntries(lines.map(({ index, ...books }) => [index, books])) }
      : {}),
  }
}
