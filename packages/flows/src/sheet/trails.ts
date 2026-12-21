// Trails: every money event of the books, built from the records once. Each finalized or paid
// invoice, payment, entry and bank movement ends up in exactly one trail (or, for a reversed entry
// and its reversal, in one reversal trail that never shows on a day). Linear in the input: every
// join goes through an index built once.
//
// How records are joined, strongest evidence first:
//
//   sale      the invoice; its entry `sale:<invoice id>`, else an `invoice_out` entry whose
//             source_ref is the invoice number (and whose lines touch the customer's accounts when
//             the customer has any linked). Its payments: pay-service's `invoice_id`, then
//             invoice-service's payment records (`reference` = `pay:<payment id>`), then the
//             `#<number>` memos on the payment entry `pay:<payment id>`, and last the runners' own
//             rule replayed: oldest invoice first among the customer's invoices in that currency,
//             up to what each invoice says was paid. A payment that settled several invoices
//             belongs to the first; the others still show it as their `paid` date. A payment's
//             entry `pay:<payment id>` goes with the payment. A failed payment moved no money and
//             is left out.
//   expense   an `invoice_in` entry. A supplier payment (a `bank` entry, `payout:…` or imported,
//             whose only other side is one debit on a payable account) is tied to it when exactly
//             one untied expense credited that account with that amount, in that currency, on or
//             before the payment's date; otherwise the payment is a bank trail of its own.
//   bank      a bank movement nobody explained (question `unmatched_movement`); a `bank` entry that
//             is no part of a sale or an expense; a payment that settled no invoice.
//   entry     everything else (manual, opening, imported entries). An imported `invoice_out` entry
//             no invoice claims is a sale trail made of the entry alone.
//
// A bank movement whose `entry_id` names an entry joins that entry's trail.

import { accountsOf, expenseDefaultsOf, invoiceNo, under } from '../chart.ts'
import type { ExpenseKind, RulePack } from '../pack.ts'
import type { ChartAccount, CustomerLike } from '../types.ts'
import type {
  CashFact, Holder, Money, Question, SheetEntry, SheetInput, SheetMovement, SheetPayment, SheetPeriod, Station, StationCode, Trail, TrailKind, VatFact,
} from './types.ts'
import { monthOfDate, uniqueSorted } from './util.ts'

type Invoice = SheetInput['invoices'][number]
type Line = SheetEntry['lines'][number]

/** Everything the builders look up, indexed once. */
export interface Ctx {
  pack: RulePack
  input: SheetInput
  functional: string
  books: boolean
  yearStart: string
  yearEnd: string
  today: string
  chart: Map<string, ChartAccount>
  customers: Map<string, CustomerLike>
  /** Chart code → the cari it is linked to (`accountsOf`). */
  cariByAccount: Map<string, string>
  /** A customer's name, folded → its id (for a payee or a bank line's description). */
  cariByName: Map<string, string>
  closed: SheetPeriod[]
  /** Does the organization keep bank statements at all (any movement)? `in_bank` is shown only then. */
  statements: boolean
  isCash(code: string): boolean
  isFx(code: string): boolean
  isReceivable(code: string): boolean
  isPayable(code: string): boolean
  isVat(code: string): 'output' | 'input' | null
  dateOf(epochMs: number | null | undefined): string | undefined
}

/** Names compared loosely: lower case in Turkish, letters folded, spaces squeezed. */
export const foldName = (s: string) =>
  s.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

export function context(pack: RulePack, input: SheetInput): Ctx {
  const memo = (test: (code: string) => boolean) => {
    const cache = new Map<string, boolean>()
    return (code: string) => {
      let v = cache.get(code)
      if (v === undefined) cache.set(code, (v = test(code)))
      return v
    }
  }
  const cariByAccount = new Map<string, string>()
  const cariByName = new Map<string, string>()
  for (const c of input.customers) {
    for (const a of accountsOf(c)) if (!cariByAccount.has(a)) cariByAccount.set(a, c.id)
    const n = foldName(c.name)
    if (n && !cariByName.has(n)) cariByName.set(n, c.id)
  }
  const payables = [...pack.payableRoots, pack.payablesRoot]
  // One formatter for the whole build (`dateIn` makes one per call): the same calendar date.
  const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: pack.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return {
    pack,
    input,
    functional: input.functional_currency,
    books: input.books,
    yearStart: `${input.year}-01-01`,
    yearEnd: `${input.year}-12-31`,
    today: input.today,
    chart: new Map(input.chart.map((a) => [a.code, a])),
    customers: new Map(input.customers.map((c) => [c.id, c])),
    cariByAccount,
    cariByName,
    closed: input.periods.filter((p) => p.status === 'closed'),
    statements: input.books && input.movements.length > 0,
    isCash: memo((c) => pack.cashRoots.some((r) => under(c, r))),
    isFx: memo((c) => under(c, pack.fxGainRoot) || under(c, pack.fxLossRoot)),
    isReceivable: memo((c) => pack.receivableRoots.some((r) => under(c, r))),
    isPayable: memo((c) => payables.some((r) => under(c, r))),
    isVat: (c) => (under(c, pack.outputVatRoot) ? 'output' : under(c, pack.inputVatRoot) ? 'input' : null),
    dateOf: (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? calendar.format(new Date(ms)) : undefined),
  }
}

// ── lines ──────────────────────────────────────────────────────────────────────────────────────

/** The currency a line counts in on its account: the account's denomination, else the line's own. */
export const denomination = (ctx: Ctx, l: Line) => ctx.chart.get(l.account)?.currency || l.currency || ctx.functional

/** The line's signed amount (debit positive) in `currency`: its functional value, or its foreign amount. */
export function amountIn(ctx: Ctx, l: Line, currency: string): number {
  if (currency === ctx.functional) return l.debit - l.credit
  const sign = l.debit > 0 ? 1 : l.credit > 0 ? -1 : 0
  return sign * Math.abs(l.amount ?? 0)
}

/** Is the date inside a closed period (any year). */
export const isClosed = (ctx: Ctx, date: string) => ctx.closed.some((p) => p.from <= date && date <= p.to)

function closedAt(ctx: Ctx, date: string): string | undefined {
  const p = ctx.closed.find((x) => x.from <= date && date <= x.to)
  return p?.closed_at !== undefined ? ctx.dateOf(p.closed_at) : undefined
}

/** The cari an entry is about: the first line on a linked account, else its payee by name. */
function cariOfEntry(ctx: Ctx, e: SheetEntry): string | undefined {
  for (const l of e.lines) {
    const c = ctx.cariByAccount.get(l.account)
    if (c) return c
  }
  return e.payee ? ctx.cariByName.get(foldName(e.payee)) : undefined
}

// ── facts ──────────────────────────────────────────────────────────────────────────────────────

const kindCache = new WeakMap<Ctx, Map<string, ExpenseKind>>()

function lineKind(ctx: Ctx, code: string): ExpenseKind {
  let cache = kindCache.get(ctx)
  if (!cache) kindCache.set(ctx, (cache = new Map()))
  let k = cache.get(code)
  if (k === undefined) cache.set(code, (k = classify(ctx, code)))
  return k
}

function classify(ctx: Ctx, code: string): ExpenseKind {
  const kind = ctx.pack.expenseKind(code, ctx.chart.get(code)?.name)
  if (kind !== 'suppliers') return kind
  // A supplier's payable: what the supplier usually posts to may say more.
  const cari = ctx.cariByAccount.get(code)
  const remembered = cari ? expenseDefaultsOf(ctx.customers.get(cari)!).account : null
  if (remembered) {
    const k = ctx.pack.expenseKind(remembered, ctx.chart.get(remembered)?.name)
    if (k === 'infrastructure' || k === 'people' || k === 'tax') return k
  }
  return kind
}

/**
 * The weights of each expense kind on the other side of a cash-out entry: its non-cash debit lines
 * (exchange lines left out; input VAT left out unless it is all there is, because the VAT on a
 * purchase is part of that purchase). With `settles` (the expense a supplier payment was tied to)
 * the expense's own lines decide, and what is only "other" there stays "suppliers".
 */
function kindWeights(ctx: Ctx, e: SheetEntry, settles?: SheetEntry): Record<string, number> {
  const from = settles ?? e
  const debits = from.lines.filter((l) => l.debit > 0 && !ctx.isCash(l.account) && !ctx.isFx(l.account) && (!settles || !ctx.isPayable(l.account)))
  const noVat = debits.filter((l) => ctx.isVat(l.account) !== 'input')
  const use = noVat.length ? noVat : debits
  const w: Record<string, number> = {}
  for (const l of use) {
    let k: string = lineKind(ctx, l.account)
    if (settles && k === 'other') k = 'suppliers'
    w[k] = (w[k] ?? 0) + l.debit
  }
  if (settles && !Object.keys(w).length) w.suppliers = 1
  return w
}

/**
 * One entry's effect on cash and bank, or null when it touches neither. `external` is false when
 * every other line is an exchange gain or loss (or there is none): a transfer between own accounts
 * or a revaluation moves balances, not flows.
 */
export function cashFact(ctx: Ctx, e: SheetEntry, settles?: SheetEntry): CashFact | null {
  const money: Money = {}
  const functional: Money = {}
  let touched = false
  let external = false
  for (const l of e.lines) {
    if (ctx.isCash(l.account)) {
      touched = true
      const c = denomination(ctx, l)
      money[c] = (money[c] ?? 0) + amountIn(ctx, l, c)
      functional[c] = (functional[c] ?? 0) + l.debit - l.credit
    } else if (!ctx.isFx(l.account)) external = true
  }
  if (!touched) return null
  const net = Object.values(functional).reduce((s, v) => s + v, 0)
  const kinds = external && net < 0 ? kindWeights(ctx, e, settles) : undefined
  return { date: e.date, entry_id: e.id, external, money, functional, ...(kinds && Object.keys(kinds).length ? { kinds } : {}) }
}

/**
 * VAT booked by an entry: output VAT lines credit − debit, input VAT lines the negative of debit −
 * credit, in the functional currency keyed by the line's currency. An entry that touches both
 * roots is the period's VAT offset (closing 391 against 191) and books no VAT of its own: left out.
 */
export function vatFact(ctx: Ctx, e: SheetEntry): VatFact | null {
  const by: Money = {}
  let out = false
  let inn = false
  for (const l of e.lines) {
    const v = ctx.isVat(l.account)
    if (!v) continue
    const c = l.currency || ctx.functional
    if (v === 'output') {
      out = true
      by[c] = (by[c] ?? 0) + l.credit - l.debit
    } else {
      inn = true
      by[c] = (by[c] ?? 0) - (l.debit - l.credit)
    }
  }
  if (!out && !inn) return null
  if (out && inn) return null
  return Object.values(by).some((v) => v !== 0) ? { date: e.date, by_currency: by } : null
}

// ── drafts ─────────────────────────────────────────────────────────────────────────────────────

interface Draft {
  id: string
  kind: TrailKind
  /** An imported sale: an `invoice_out` entry no invoice claims. */
  imported?: boolean
  invoice?: Invoice
  payments: SheetPayment[]
  entries: SheetEntry[]
  movements: SheetMovement[]
  cari_id?: string
  /** Dates the invoice was paid on (every payment attributed to it, the trail's own or not). */
  paid_dates: string[]
  /** An expense's payment: paid on the spot (the entry credits cash) or a tied supplier payment. */
  paid_on?: string
  /** The expense a tied supplier payment settles (for the payment's kinds). */
  settles?: Map<string, SheetEntry>
  questions: Question[]
}

const draft = (id: string, kind: TrailKind, extra: Partial<Draft> = {}): Draft => ({
  id, kind, payments: [], entries: [], movements: [], paid_dates: [], questions: [], ...extra,
})

const OPEN_STATUSES = new Set(['finalized', 'paid'])
const isOpenInvoice = (i: Invoice) => i.status === 'finalized' && i.amount_paid_cents < i.total_cents

export interface Built {
  /** Every trail, the ones outside the year included. */
  trails: Trail[]
  /** Reversed entries with their reversals. */
  reversals: Trail[]
  questions: Question[]
}

export function buildTrails(ctx: Ctx): Built {
  const { input, books } = ctx
  const entries = books ? input.entries : []
  const movements = books ? input.movements : []
  const byId = new Map(entries.map((e) => [e.id, e]))
  const claimed = new Map<string, Draft>() // entry id → its trail
  const drafts: Draft[] = []
  const reversalDrafts: Draft[] = []
  const add = (d: Draft) => (drafts.push(d), d)
  const claim = (d: Draft, e: SheetEntry) => {
    claimed.set(e.id, d)
    d.entries.push(e)
  }

  // ── reversed pairs ──
  for (const e of entries) {
    if (!e.reversed_by || claimed.has(e.id)) continue
    const r = byId.get(e.reversed_by)
    if (!r || r.id === e.id || claimed.has(r.id)) continue
    const d = draft(`reversal:${e.id}`, 'entry')
    claim(d, e)
    claim(d, r)
    d.cari_id = cariOfEntry(ctx, e)
    reversalDrafts.push(d)
  }

  // ── sales: invoices and their entries ──
  const outByRef = new Map<string, SheetEntry[]>()
  for (const e of entries) {
    if (e.source !== 'invoice_out' || !e.source_ref || claimed.has(e.id)) continue
    const list = outByRef.get(e.source_ref)
    if (list) list.push(e)
    else outByRef.set(e.source_ref, [e])
  }
  const saleOf = new Map<string, Draft>() // invoice id → trail
  const invoices = input.invoices.filter((i) => OPEN_STATUSES.has(i.status))
  for (const inv of invoices) {
    const d = add(draft(`sale:${inv.id}`, 'sale', { invoice: inv, cari_id: inv.customer_id }))
    saleOf.set(inv.id, d)
    if (!books) continue
    let e = byId.get(`sale:${inv.id}`)
    if (e && claimed.has(e.id)) e = undefined
    if (!e && invoiceNo(inv) !== null) {
      const linked = new Set(accountsOf(ctx.customers.get(inv.customer_id) ?? { metadata: {} }))
      e = (outByRef.get(invoiceNo(inv)!) ?? []).find((x) => !claimed.has(x.id) && (!linked.size || x.lines.some((l) => linked.has(l.account))))
    }
    if (e) claim(d, e)
  }

  // ── payments ──
  const payments = input.payments.filter((p) => p.status !== 'failed')
  const paidTo = new Map<string, number>() // invoice id → amount attributed so far
  const firstInvoice = new Map<string, string>() // payment id → the invoice whose trail it joins
  const attribute = (p: SheetPayment, invoiceId: string, amount: number) => {
    paidTo.set(invoiceId, (paidTo.get(invoiceId) ?? 0) + amount)
    if (!firstInvoice.has(p.id)) firstInvoice.set(p.id, invoiceId)
    const date = ctx.dateOf(p.created_at)
    if (date) saleOf.get(invoiceId)!.paid_dates.push(date)
  }
  const capacity = (i: Invoice) => Math.max(0, i.amount_paid_cents - (paidTo.get(i.id) ?? 0))
  const byRef = new Map<string, Array<{ invoice_id: string; amount_cents: number }>>()
  for (const t of input.invoice_payments ?? []) {
    if (!t.reference || !saleOf.has(t.invoice_id)) continue
    const list = byRef.get(t.reference)
    if (list) list.push(t)
    else byRef.set(t.reference, [t])
  }
  const invoiceByNumber = new Map<string, Invoice>() // `${customer}|${number}`
  for (const inv of invoices) if (invoiceNo(inv) !== null) invoiceByNumber.set(`${inv.customer_id}|${invoiceNo(inv)}`, inv)
  const pending: SheetPayment[] = []
  for (const p of payments) {
    if (p.invoice_id && saleOf.has(p.invoice_id)) {
      attribute(p, p.invoice_id, Math.min(p.amount_cents, capacity(saleOf.get(p.invoice_id)!.invoice!)))
      continue
    }
    const recorded = byRef.get(`pay:${p.id}`)
    if (recorded?.length) {
      for (const t of recorded) attribute(p, t.invoice_id, t.amount_cents)
      continue
    }
    const memos = (byId.get(`pay:${p.id}`)?.lines ?? [])
      .map((l) => /^#(.+)$/.exec(l.memo?.trim() ?? '')?.[1])
      .map((n) => (n ? invoiceByNumber.get(`${p.customer_id}|${n}`) : undefined))
      .filter((i): i is Invoice => !!i)
    if (memos.length) {
      let left = p.amount_cents
      for (const inv of memos) {
        const take = Math.min(left, capacity(inv)) || 0
        attribute(p, inv.id, take)
        left -= take
      }
      continue
    }
    pending.push(p)
  }
  // The runners' rule replayed: oldest invoice first, up to what each invoice says was paid.
  const oldestFirst = (a: Invoice, b: Invoice) => (a.issued_at ?? 0) - (b.issued_at ?? 0) || (a.number ?? 0) - (b.number ?? 0)
  const byCustomer = new Map<string, Invoice[]>()
  for (const inv of [...invoices].sort(oldestFirst)) {
    const k = `${inv.customer_id}|${inv.currency}`
    const list = byCustomer.get(k)
    if (list) list.push(inv)
    else byCustomer.set(k, [inv])
  }
  for (const p of pending.sort((a, b) => a.created_at - b.created_at)) {
    let left = p.amount_cents
    for (const inv of byCustomer.get(`${p.customer_id}|${p.currency}`) ?? []) {
      if (left <= 0) break
      const take = Math.min(left, capacity(inv))
      if (take <= 0) continue
      attribute(p, inv.id, take)
      left -= take
    }
  }
  for (const p of payments) {
    const inv = firstInvoice.get(p.id)
    const d = inv ? saleOf.get(inv)! : add(draft(`bank:payment:${p.id}`, 'bank', { cari_id: p.customer_id }))
    d.payments.push(p)
    const e = byId.get(`pay:${p.id}`)
    if (e && !claimed.has(e.id)) claim(d, e)
  }

  // ── expenses and the supplier payments tied to them ──
  const expenseKey = (account: string, currency: string, amount: number) => `${account}|${currency}|${amount}`
  const expensesByKey = new Map<string, Array<{ e: SheetEntry; d: Draft }>>()
  const tied = new Set<string>()
  for (const e of entries) {
    if (e.source !== 'invoice_in' || claimed.has(e.id)) continue
    const d = add(draft(`expense:${e.id}`, 'expense', { cari_id: cariOfEntry(ctx, e) }))
    claim(d, e)
    if (e.lines.some((l) => l.credit > 0 && ctx.isCash(l.account))) d.paid_on = e.date
    for (const l of e.lines) {
      if (!(l.credit > 0) || !ctx.isPayable(l.account)) continue
      const c = denomination(ctx, l)
      const k = expenseKey(l.account, c, -amountIn(ctx, l, c))
      const list = expensesByKey.get(k)
      if (list) list.push({ e, d })
      else expensesByKey.set(k, [{ e, d }])
    }
  }
  const payouts = entries
    .filter((e) => !claimed.has(e.id) && (e.source === 'bank' || e.id.startsWith('payout:')))
    .filter((e) => {
      const other = e.lines.filter((l) => !ctx.isCash(l.account))
      return other.length === 1 && other[0]!.debit > 0 && ctx.isPayable(other[0]!.account) && e.lines.some((l) => l.credit > 0 && ctx.isCash(l.account))
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.created_at - b.created_at))
  for (const e of payouts) {
    const l = e.lines.find((x) => !ctx.isCash(x.account))!
    const c = denomination(ctx, l)
    const candidates = (expensesByKey.get(expenseKey(l.account, c, amountIn(ctx, l, c))) ?? []).filter((x) => !tied.has(x.e.id) && x.e.date <= e.date)
    if (candidates.length !== 1) continue
    const { e: expense, d } = candidates[0]!
    tied.add(expense.id)
    claim(d, e)
    d.paid_on = e.date
    ;(d.settles ??= new Map()).set(e.id, expense)
  }

  // ── what is left: imported sales, bank entries, entries ──
  for (const e of entries) {
    if (claimed.has(e.id)) continue
    const cari = cariOfEntry(ctx, e)
    const d = e.source === 'invoice_out'
      ? add(draft(`sale:entry:${e.id}`, 'sale', { imported: true, cari_id: cari }))
      : e.source === 'bank'
        ? add(draft(`bank:${e.id}`, 'bank', { cari_id: cari }))
        : add(draft(`entry:${e.id}`, 'entry', { cari_id: cari }))
    claim(d, e)
  }

  // ── bank movements ──
  const candidatesFor = candidateFinder(ctx, invoices)
  for (const m of movements) {
    const d = m.entry_id ? claimed.get(m.entry_id) : undefined
    if (d) {
      d.movements.push(m)
      continue
    }
    const own = add(draft(`bank:movement:${m.id}`, 'bank'))
    own.movements.push(m)
    if (!m.entry_id) {
      own.questions.push({
        id: `q:movement:${m.id}`,
        kind: 'unmatched_movement',
        date: m.date,
        subject_id: m.id,
        text: m.description,
        amount: m.amount,
        currency: m.currency,
        candidates: candidatesFor(m),
      })
    }
  }

  // ── questions on entries and invoices ──
  for (const d of drafts) {
    for (const e of d.entries) {
      if (!e.flagged) continue
      d.questions.push({
        id: `q:flag:${e.id}`,
        kind: 'flagged_entry',
        date: e.date,
        subject_id: e.id,
        ...(e.todo ? { text: e.todo } : {}),
        amount: e.lines.reduce((s, l) => s + l.debit, 0),
        currency: ctx.functional,
        ...(d.cari_id ? { cari_id: d.cari_id } : {}),
      })
    }
  }
  if (books) {
    for (const id of input.unposted_invoice_ids) {
      const d = saleOf.get(id)
      if (!d) continue
      const inv = d.invoice!
      d.questions.push({
        id: `q:unposted:${id}`,
        kind: 'unposted_invoice',
        date: ctx.dateOf(inv.issued_at) ?? ctx.dateOf(inv.created_at) ?? ctx.today,
        subject_id: id,
        amount: inv.total_cents,
        currency: inv.currency,
        cari_id: inv.customer_id,
      })
    }
  }

  const trails = drafts.map((d) => finish(ctx, d))
  const reversals = reversalDrafts.map((d) => finish(ctx, d))
  const questions = drafts.flatMap((d) => d.questions).sort(byDateId)
  return { trails, reversals, questions }
}

const byDateId = (a: { date: string; id: string }, b: { date: string; id: string }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/**
 * Open invoices a bank line may be: those in its currency whose unpaid amount is the line's, oldest
 * first; then those in its currency whose customer's name appears in the description. Money in only.
 */
function candidateFinder(ctx: Ctx, invoices: Invoice[]): (m: SheetMovement) => string[] {
  const byCurrency = new Map<string, Array<{ id: string; open: number; name: string }>>()
  const open = invoices.filter(isOpenInvoice).sort((a, b) => (a.issued_at ?? 0) - (b.issued_at ?? 0))
  for (const i of open) {
    const name = i.customer_name ?? ctx.customers.get(i.customer_id)?.name
    const row = { id: i.id, open: i.total_cents - i.amount_paid_cents, name: name ? foldName(name) : '' }
    const list = byCurrency.get(i.currency)
    if (list) list.push(row)
    else byCurrency.set(i.currency, [row])
  }
  return (m) => {
    if (m.amount <= 0) return []
    const list = byCurrency.get(m.currency) ?? []
    const text = foldName(m.description)
    const byAmount = list.filter((i) => i.open === m.amount).map((i) => i.id)
    const byName = list.filter((i) => i.name.length >= 3 && text.includes(i.name)).map((i) => i.id)
    return [...new Set([...byAmount, ...byName])]
  }
}

// ── a draft becomes a trail ────────────────────────────────────────────────────────────────────

const st = (code: StationCode, done: boolean, date?: string, ref?: string): Station => ({
  code, done, ...(date ? { date } : {}), ...(ref ? { ref } : {}),
})

const maxOf = (xs: Array<string | undefined>) => xs.filter((x): x is string => !!x).sort().at(-1)

function finish(ctx: Ctx, d: Draft): Trail {
  const { books, functional } = ctx
  const inv = d.invoice
  const entryDates = d.entries.map((e) => e.date)
  const movementDates = d.movements.map((m) => m.date)
  const paymentDates = d.payments.map((p) => ctx.dateOf(p.created_at)).filter((x): x is string => !!x)
  const lastEntry = maxOf(entryDates)
  const inBooks = d.entries.length > 0 && d.entries.every((e) => !e.flagged)
  const sealed = books && d.entries.length > 0 && d.entries.every((e) => isClosed(ctx, e.date))
  const sealedStation = () => st('sealed', sealed, sealed && lastEntry ? closedAt(ctx, lastEntry) : undefined)
  const bankStation = () => st('in_bank', d.movements.length > 0, maxOf(movementDates))
  const booksStation = (ref?: string) => st('in_books', inBooks, lastEntry, ref)

  const stations: Station[] = []
  let amount = 0
  let currency = functional
  let fnl = 0
  let title = ''
  let due: string | undefined
  let open: number | undefined

  if (d.kind === 'sale' && inv) {
    const issued = ctx.dateOf(inv.issued_at)
    const paid = inv.total_cents > 0 && inv.amount_paid_cents >= inv.total_cents
    const saleEntry = d.entries.find((e) => e.source === 'invoice_out')
    // A back-dated invoice (entered after its date) is shown at its own date, so the trail reads in order.
    const created = ctx.dateOf(inv.created_at)
    stations.push(st('recorded', true, issued && (!created || issued < created) ? issued : created, inv.id))
    stations.push(st('invoiced', true, issued, invoiceNo(inv) ?? inv.id))
    // The sale is booked when it is invoiced (accrual), before any money comes: the books stop
    // follows the invoice, and the payment, with its own entry, comes after it.
    if (books) stations.push(booksStation(saleEntry?.id))
    stations.push(st('paid', paid, maxOf(d.paid_dates)))
    if (ctx.statements) stations.push(bankStation())
    if (books) stations.push(sealedStation())
    amount = inv.total_cents
    currency = inv.currency
    fnl = saleEntry
      ? saleEntry.lines.filter((l) => l.debit > 0 && ctx.isReceivable(l.account)).reduce((s, l) => s + l.debit, 0) || inv.total_cents * Number(currency === functional)
      : currency === functional ? inv.total_cents : 0
    title = inv.lines.find((l) => ctx.pack.readVatLine(l) === null)?.description ?? inv.customer_name ?? ctx.customers.get(inv.customer_id)?.name ?? String(inv.number ?? inv.id)
    due = ctx.dateOf(inv.due_at ?? undefined)
    if (inv.total_cents > inv.amount_paid_cents) open = inv.total_cents - inv.amount_paid_cents
  } else if (d.kind === 'sale') {
    // An imported sale: the entry alone. Whether it was paid is not known, so `paid` is left out.
    const e = d.entries[0]!
    stations.push(st('recorded', true, e.date, e.source_ref), st('invoiced', true, e.date, e.source_ref), booksStation(e.id), sealedStation())
    ;({ amount, currency, fnl } = side(ctx, e, 'debit', ctx.isReceivable))
    title = e.description || e.payee || e.source_ref || e.id
  } else if (d.kind === 'expense') {
    const e = d.entries.find((x) => x.source === 'invoice_in') ?? d.entries[0]!
    // The supplier's bill is booked when it arrives; paying it comes after.
    stations.push(st('recorded', true, e.date, e.source_ref || e.id), booksStation(e.id), st('paid', !!d.paid_on, d.paid_on))
    if (ctx.statements) stations.push(bankStation())
    stations.push(sealedStation())
    ;({ amount, currency, fnl } = side(ctx, e, 'credit', (c) => ctx.isPayable(c) || ctx.isCash(c)))
    amount = -amount
    fnl = -fnl
    title = e.description || e.payee || e.source_ref || e.id
  } else if (d.kind === 'bank') {
    if (d.payments.length) stations.push(st('paid', true, maxOf(paymentDates), d.payments[0]!.id))
    if (ctx.statements || d.movements.length) stations.push(bankStation())
    if (books) stations.push(booksStation(d.entries[0]?.id), sealedStation())
    const m = d.movements
    if (m.length && m.every((x) => x.currency === m[0]!.currency)) {
      currency = m[0]!.currency
      amount = m.reduce((s, x) => s + x.amount, 0)
      fnl = d.entries.length ? cashNet(ctx, d.entries).fnl : currency === functional ? amount : 0
    } else if (d.payments.length && !d.entries.length) {
      const p = d.payments[0]!
      currency = p.currency
      amount = d.payments.reduce((s, x) => s + x.amount_cents, 0)
      fnl = currency === functional ? amount : 0
    } else ({ amount, currency, fnl } = cashNet(ctx, d.entries))
    const e = d.entries[0]
    title = m[0]?.description || e?.description || e?.payee || (d.payments.length ? ctx.customers.get(d.payments[0]!.customer_id)?.name : undefined) || e?.source_ref || d.id
  } else {
    if (books) stations.push(booksStation(d.entries[0]?.id), sealedStation())
    ;({ amount, currency, fnl } = cashNet(ctx, d.entries))
    const e = d.entries[0]
    title = e?.description || e?.payee || e?.source_ref || e?.source || d.id
  }

  // ── facts ──
  const cash: CashFact[] = []
  const vat: VatFact[] = []
  if (books) {
    for (const e of d.entries) {
      const f = cashFact(ctx, e, d.settles?.get(e.id))
      if (f) cash.push(f)
      const v = vatFact(ctx, e)
      if (v) vat.push(v)
    }
  } else {
    for (const p of d.payments) {
      const date = ctx.dateOf(p.created_at)
      if (!date) continue
      cash.push({ date, payment_id: p.id, external: true, money: { [p.currency]: p.amount_cents }, functional: { [p.currency]: p.currency === functional ? p.amount_cents : 0 } })
    }
  }

  // ── when and who ──
  const questions = d.questions.sort(byDateId)
  const all = [...stations.map((s) => s.date), ...entryDates, ...movementDates, ...paymentDates, ...questions.map((q) => q.date)].filter((x): x is string => !!x)
  const start = all.length ? all.reduce((a, b) => (b < a ? b : a)) : ctx.today
  const days = uniqueSorted(all.filter((x) => x >= ctx.yearStart && x <= ctx.yearEnd))
  const cari = d.cari_id ? ctx.customers.get(d.cari_id) : undefined
  const trail: Trail = {
    id: d.id,
    kind: d.kind,
    date: start,
    days,
    title,
    ...(cari ? { cari_id: cari.id, cari_name: cari.name } : {}),
    amount,
    currency,
    functional: fnl,
    stations,
    holder: null,
    ...(questions[0] ? { question: questions[0], question_ids: questions.map((q) => q.id) } : {}),
    ...(inv ? { invoice_id: inv.id } : {}),
    payment_ids: d.payments.map((p) => p.id),
    entry_ids: d.entries.map((e) => e.id),
    movement_ids: d.movements.map((m) => m.id),
    entry_dates: entryDates,
    cash,
    vat,
    ...(due ? { due } : {}),
    ...(open ? { open } : {}),
  }
  trail.holder = holderOf(ctx, trail, d)
  return trail
}

/**
 * Who the trail waits on. `you` when it has a question; `customer` for a sale invoiced and not fully
 * paid; `accountant` when every stop but `sealed` is done and the month of its last stop has ended;
 * otherwise null: finished, or waiting on nobody in particular (an expense not yet paid, a payment
 * not yet on a statement). `agent` is never set: nothing in the records says an agent was asked.
 */
function holderOf(ctx: Ctx, t: Trail, d: Draft): Holder {
  if (t.question) return 'you'
  if (t.kind === 'sale' && d.invoice && !t.stations.find((s) => s.code === 'paid')?.done) return 'customer'
  const sealed = t.stations.find((s) => s.code === 'sealed')
  const rest = t.stations.filter((s) => s.code !== 'sealed')
  if (sealed && !sealed.done && rest.every((s) => s.done)) {
    const last = maxOf([...t.stations.map((s) => s.date), ...(t.entry_dates ?? [])]) ?? t.date
    if (monthOfDate(last) < monthOfDate(ctx.today)) return 'accountant'
  }
  return null
}

/** The amount on one side of an entry: the lines that pass `test` (all lines of the side when none does). */
function side(ctx: Ctx, e: SheetEntry, which: 'debit' | 'credit', test: (code: string) => boolean): { amount: number; currency: string; fnl: number } {
  const ofSide = e.lines.filter((l) => l[which] > 0)
  const picked = ofSide.filter((l) => test(l.account))
  const use = picked.length ? picked : ofSide
  const currencies = new Set(use.map((l) => denomination(ctx, l)))
  const currency = currencies.size === 1 ? [...currencies][0]! : ctx.functional
  const sign = which === 'debit' ? 1 : -1
  return {
    currency,
    amount: use.reduce((s, l) => s + sign * amountIn(ctx, l, currency), 0),
    fnl: use.reduce((s, l) => s + l[which], 0),
  }
}

/** Net cash and bank of some entries: in their one currency, else in the functional currency. */
function cashNet(ctx: Ctx, entries: SheetEntry[]): { amount: number; currency: string; fnl: number } {
  const money: Money = {}
  let fnl = 0
  for (const e of entries) {
    for (const l of e.lines) {
      if (!ctx.isCash(l.account)) continue
      const c = denomination(ctx, l)
      money[c] = (money[c] ?? 0) + amountIn(ctx, l, c)
      fnl += l.debit - l.credit
    }
  }
  const cs = Object.keys(money)
  if (cs.length === 1) return { amount: money[cs[0]!]!, currency: cs[0]!, fnl }
  return { amount: fnl, currency: ctx.functional, fnl }
}
