// Server-only: Yeşil şerit's one read (decision 19). Everything the home shows comes from
// `buildSheet` in @tallyroll/flows over the organization's records, read here once per request
// (React's `cache`): the chart, the settings, every entry, the caris, the invoices (all pages, any
// status), the payments, invoice-service's payment records, the bank movements, the periods and
// the invoices with no entry. Each read is tolerant: an optional service that fails gives an empty
// list and a quiet notice on the page, never a crash. With the books not open (decision 18) no
// ledger data is read at all and the sheet is built from invoices and payments alone.
//
// What the page needs beyond the sheet is the records' own words for L3 (an entry's lines, an
// account's name, an invoice's number): kept here as lookups, never summed.

import { cache } from 'react'
import { invoiceNo,
  agree,
  buildGrid,
  buildSheet,
  hasBlocking,
  packFor,
  unpostedInvoices,
  type ChartAccount,
  type Sheet,
  type SheetEntry,
  type SheetInput,
  type SheetInvoicePayment,
  type SheetMovement,
  type SheetPayment,
  type SheetPeriod,
} from '@tallyroll/flows'
import type { Invoice } from '@baseworks/invoice'
import { booksAreOpen } from './books'
import { allCaris } from './cari'
import { flowClients } from './flows'
import { allEntries } from './paging'
import type { Ctx } from './server'

export interface LoadedSheet {
  sheet: Sheet
  books: boolean
  /** Entry id → the entry, for L3's journal lines (books open only). */
  entries: Map<string, SheetEntry>
  /** Account code → name. */
  accountName: Map<string, string>
  /** Invoice id → its number (null while draft). */
  invoiceNo: Map<string, string | null>
  /** Bank movement id → the line as the bank wrote it. */
  movements: Map<string, SheetMovement>
  /** Unposted invoices whose posting the package would refuse as they stand (they need the post panel). */
  unpostedBlocked: Set<string>
  /** Reads that failed, in Turkish; the page shows them quietly. */
  notices: string[]
  /** Milliseconds: reading the services, and building the sheet. */
  timing: { read: number; build: number }
}

export const pack = packFor()

/** Today in the pack's time zone, YYYY-MM-DD. */
export function todayIn(tz = pack.timeZone): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

const slot = cache((_org: string, _year: number): { p?: Promise<LoadedSheet> } => ({}))

/** The sheet of `year` for the open organization, read once per request. */
export function loadSheet(ctx: Ctx, year: number): Promise<LoadedSheet> {
  const s = slot(ctx.org.id, year)
  return (s.p ??= read(ctx, year))
}

async function read(ctx: Ctx, year: number): Promise<LoadedSheet> {
  const t0 = performance.now()
  const notices: string[] = []
  const soft = async <T>(what: string, p: Promise<T>, empty: T): Promise<T> => {
    try {
      return await p
    } catch (e) {
      console.warn(`[sheet] ${what} okunamadı:`, (e as Error).message ?? e)
      notices.push(what)
      return empty
    }
  }
  const books = await booksAreOpen(ctx)

  const [customers, invoices, payments, transactions, ledgerPart, unposted] = await Promise.all([
    allCaris(ctx.customers),
    soft('Faturalar', allInvoices(ctx), [] as Invoice[]),
    soft('Tahsilatlar', ctx.pay.list(), []),
    soft('Fatura ödemeleri', allTransactions(ctx), [] as SheetInvoicePayment[]),
    books ? readLedger(ctx, soft) : Promise.resolve(null),
    books ? soft('Deftere işlenmemiş faturalar', unpostedInvoices(flowClients(ctx)), []) : Promise.resolve([]),
  ])
  const t1 = performance.now()

  const input: SheetInput = {
    year,
    today: todayIn(),
    functional_currency: ledgerPart?.functional ?? 'TRY',
    chart: ledgerPart?.chart ?? [],
    entries: ledgerPart?.entries ?? [],
    customers: customers.map((c) => ({ id: c.id, name: c.name, metadata: (c.metadata ?? {}) as Record<string, unknown>, ...(c.roles ? { roles: c.roles } : {}) })),
    invoices: invoices.map((i) => ({
      id: i.id,
      number: i.number,
      number_text: i.number_text,
      status: i.status,
      customer_id: i.customer_id,
      customer_name: i.customer_name,
      currency: i.currency,
      lines: i.lines,
      total_cents: i.total_cents,
      amount_paid_cents: i.amount_paid_cents,
      issued_at: i.issued_at,
      created_at: i.created_at,
      due_at: i.due_at,
    })),
    payments: payments.map(
      (p): SheetPayment => ({
        id: p.id,
        customer_id: p.customer_id,
        amount_cents: p.amount_cents,
        currency: p.currency,
        status: p.status,
        created_at: p.created_at,
        invoice_id: p.invoice_id,
      }),
    ),
    invoice_payments: transactions,
    movements: ledgerPart?.movements ?? [],
    periods: ledgerPart?.periods ?? [],
    unposted_invoice_ids: unposted.map((u) => u.invoice.id),
    books,
  }

  const sheet = buildSheet(pack, input)
  const t2 = performance.now()
  const timing = { read: Math.round(t1 - t0), build: Math.round(t2 - t1) }
  console.log(
    `[sheet] ${ctx.org.slug} ${year}: read ${timing.read} ms, build ${timing.build} ms; ${input.entries.length} entries, ${Object.keys(sheet.trails).length} trails, ${sheet.questions.length} questions`,
  )
  if (process.env.NODE_ENV !== 'production') {
    const bad = agree(sheet, buildGrid(pack, sheet))
    if (bad.length) console.error(`[sheet] agree: ${bad.length} violated invariants`, bad.slice(0, 10))
  }

  return {
    sheet,
    books,
    entries: new Map(input.entries.map((e) => [e.id, e])),
    accountName: new Map(input.chart.map((a) => [a.code, a.name])),
    invoiceNo: new Map(invoices.map((i) => [i.id, invoiceNo(i)])),
    movements: new Map(input.movements.map((m) => [m.id, m])),
    unpostedBlocked: new Set(unposted.filter((u) => hasBlocking(u.problems)).map((u) => u.invoice.id)),
    notices,
    timing,
  }
}

type Soft = <T>(what: string, p: Promise<T>, empty: T) => Promise<T>

async function readLedger(ctx: Ctx, soft: Soft) {
  const { ledger } = ctx
  // The chart and the entries are the books themselves: without them there is no sheet to show,
  // so their failure is the page's error. The rest is optional.
  const [accounts, entries, settings, movements, periods] = await Promise.all([
    ledger.accounts(),
    allEntries(ledger),
    soft('Defter ayarları', ledger.settings(), { functional_currency: 'TRY' }),
    soft('Banka hareketleri', ledger.movements({ limit: 10000 }), []),
    soft('Dönemler', ledger.periods(), { periods: [], locked_through: null }),
  ])
  const chart: ChartAccount[] = accounts.map((a) => ({ code: a.code, name: a.name, postable: a.postable, currency: a.currency }))
  const sheetEntries: SheetEntry[] = entries.map((e) => ({
    id: e.id,
    date: e.date,
    source: e.source,
    ...(e.source_ref ? { source_ref: e.source_ref } : {}),
    ...(e.payee ? { payee: e.payee } : {}),
    ...(e.description ? { description: e.description } : {}),
    ...(e.flagged ? { flagged: true } : {}),
    ...(e.todo ? { todo: e.todo } : {}),
    ...(e.reversed_by ? { reversed_by: e.reversed_by } : {}),
    created_at: e.created_at,
    lines: e.lines,
  }))
  const sheetMovements: SheetMovement[] = movements.map((m) => ({
    id: m.id,
    date: m.date,
    description: m.description,
    amount: m.amount,
    currency: m.currency,
    bank_account: m.bank_account,
    ...(m.suggested_account ? { suggested_account: m.suggested_account } : {}),
    ...(m.entry_id ? { entry_id: m.entry_id } : {}),
  }))
  const sheetPeriods: SheetPeriod[] = periods.periods.map((p) => ({
    id: p.id,
    from: p.from,
    to: p.to,
    name: p.name,
    status: p.status as SheetPeriod['status'],
    ...(p.closed_at ? { closed_at: p.closed_at } : {}),
  }))
  return { chart, entries: sheetEntries, functional: settings.functional_currency, movements: sheetMovements, periods: sheetPeriods }
}

const PAGE = 500

/** Every invoice, any status, page by page. */
async function allInvoices(ctx: Ctx): Promise<Invoice[]> {
  const out: Invoice[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = await ctx.invoice.list({ limit: PAGE, offset })
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

/** invoice-service's payment records, for tying a payment to the invoices it settled. */
async function allTransactions(ctx: Ctx): Promise<SheetInvoicePayment[]> {
  const out: SheetInvoicePayment[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = await ctx.invoice.transactions({ limit: PAGE, offset })
    for (const t of page)
      if (!t.kind || t.kind === 'payment') out.push({ invoice_id: t.invoice_id, amount_cents: t.amount_cents, reference: t.reference ?? null, created_at: t.created_at })
    if (page.length < PAGE) return out
  }
}
