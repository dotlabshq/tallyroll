// Chart and record helpers: the next free sub-account under a root, and tallyroll's data on the
// shared services' records (`metadata.books`: which accounts a customer or a product is linked to,
// what a supplier usually posts to), read and written only here. Nothing here knows a country; the
// roots come from the pack.

import type { ChartAccount, CustomerLike, ExpenseDefaults, ProductLike } from './types.ts'

/** "120.01.01.007" is under "120.01.01.007" and under "120.01.01", not under "120.01.01.00". */
export const under = (code: string, root: string) => code === root || code.startsWith(`${root}.`)

export const isPostable = (a: ChartAccount) => a.postable !== false

export function findAccount(chart: ChartAccount[], code: string): ChartAccount | undefined {
  return chart.find((a) => a.code === code)
}

/** The first postable account under a root, by code (the root itself when it is a leaf). */
export function firstPostableUnder(chart: ChartAccount[], root: string): ChartAccount | undefined {
  return chart
    .filter((a) => isPostable(a) && under(a.code, root))
    .sort((a, b) => compareCodes(a.code, b.code))[0]
}

/** Codes in chart order: segment by segment, numerically. */
export function compareCodes(a: string, b: string): number {
  const x = a.split('.')
  const y = b.split('.')
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1
    if (y[i] === undefined) return 1
    const d = Number(x[i]) - Number(y[i])
    if (d !== 0) return d
    if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1
  }
  return 0
}

/**
 * The next free sub-account code under `root`, following the organization's own pattern: the
 * parent that holds the most postable sub-accounts under the root (on a tie, the one holding the
 * highest code), the next number after the highest child of that parent, padded like its
 * siblings. `<root>.01.001` when the root has no sub-account yet.
 *
 *   120.01.01.001 … 120.01.01.007  →  120.01.01.008
 *   (nothing under 340)             →  340.01.001
 */
export function nextSubAccount(chart: ChartAccount[], root: string): string {
  const subs = chart.filter((a) => isPostable(a) && a.code.startsWith(`${root}.`))
  if (!subs.length) return `${root}.01.001`
  const count = new Map<string, { n: number; top: string }>()
  for (const a of subs) {
    const parent = a.code.slice(0, a.code.lastIndexOf('.'))
    const c = count.get(parent)
    if (!c) count.set(parent, { n: 1, top: a.code })
    else {
      c.n += 1
      if (compareCodes(a.code, c.top) > 0) c.top = a.code
    }
  }
  const [parent] = [...count.entries()].sort((a, b) => b[1].n - a[1].n || compareCodes(b[1].top, a[1].top))[0]!
  // Every child of the parent counts for "taken", postable or not: a total cannot be reused either.
  const children = chart
    .map((a) => a.code)
    .filter((c) => c.startsWith(`${parent}.`) && !c.slice(parent.length + 1).includes('.'))
    .map((c) => c.slice(parent.length + 1))
  const width = Math.max(...children.map((s) => s.length))
  const next = Math.max(...children.map(Number)) + 1
  return `${parent}.${String(next).padStart(width, '0')}`
}

// ── tallyroll's data on a shared record: `metadata.books` ──────────────────────────────────────────
//
// The services tallyroll sits on serve products that keep no books, so everything tallyroll stores
// on their records sits under one metadata key, `books`, and this section is the only place that
// knows its shape:
//
//   customers-service:  books = { accounts: string[], expense?: { account, vat_rate, vat_account, reverse_charge } }
//   catalog-service:    books = { account, vat_rate, vat_account, price_includes_vat, subscription?: true }
//
// customers-service and catalog-service merge `metadata` shallowly on update (the stored object
// spread under the patch): a nested object is replaced as a whole and a top-level key can never be
// deleted. So each writer takes the record's current metadata and returns all of it, every other
// key as it was, with a whole new `books`: what the writer owns set from its argument (an absent or
// empty value removes the field), the rest of `books` kept, and `{}` when nothing is left.

const BOOKS = 'books'

type Bag = Record<string, unknown>

const isBag = (v: unknown): v is Bag => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The record's `books`, or an empty one when it has none (or something else under the key). */
const booksBag = (metadata: Bag | undefined): Bag => {
  const b = metadata?.[BOOKS]
  return isBag(b) ? b : {}
}

const code = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** A VAT rate as written: a whole number, not negative (the pack checks it is a rate there). */
const rate = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)

const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

/** Absent, null, '', [] and {} are "no value". */
const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (isBag(v) && !Object.keys(v).length)

const compact = (bag: Bag): Bag => Object.fromEntries(Object.entries(bag).filter(([, v]) => !empty(v)))

/** The whole metadata to send: `metadata` as it is, with `books` replaced by `books` without its empty fields. */
const withBooks = (metadata: Bag | undefined, books: Bag): Bag => ({ ...(metadata ?? {}), [BOOKS]: compact(books) })

// ── a customer's accounts ───────────────────────────────────────────────────────────────────────

/** The chart codes linked to a customer (or supplier), as written on its record. */
export function accountsOf(c: Pick<CustomerLike, 'metadata'>): string[] {
  const v = booksBag(c.metadata).accounts
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
}

/** The customer's first linked account under a root, or null. */
export function customerAccount(c: Pick<CustomerLike, 'metadata'>, root: string): string | null {
  return accountsOf(c).find((code) => under(code, root)) ?? null
}

/**
 * The customer's metadata with these linked accounts (trimmed, each once, in order), to send as
 * it is. An empty list removes them; the rest of the record's metadata and of its `books` is kept.
 */
export function withCustomerAccounts(metadata: Record<string, unknown> | undefined, accounts: readonly string[]): Record<string, unknown> {
  const list = [...new Set(accounts.map((a) => a.trim()).filter(Boolean))]
  return withBooks(metadata, { ...booksBag(metadata), accounts: list })
}

// ── a product's books ───────────────────────────────────────────────────────────────────────────

export interface ProductBooks {
  account: string | null
  /** As written: a number, unchecked against the pack (the planner checks it). */
  vatRate: number | null
  vatAccount: string | null
  /**
   * Whether the product's price is VAT-inclusive (a plan's price is: billing-service invoices it
   * as it stands). Absent when the record does not say; read it as `?? null`.
   */
  priceIncludesVat?: boolean
}

/** What `withProductBooks` writes: a product's books, and whether it stands for a billing plan. */
export interface ProductBooksInput {
  account?: string | null
  vatRate?: number | null
  vatAccount?: string | null
  priceIncludesVat?: boolean | null
  /** The product stands for a billing plan (its `sku` is the plan's code, see billing-lines.ts). */
  subscription?: boolean
}

/** The product's books, typed; anything missing or malformed is null. */
export function booksOf(p: Pick<ProductLike, 'metadata'>): ProductBooks {
  const b = booksBag(p.metadata)
  const inclusive = flag(b.price_includes_vat)
  return {
    account: code(b.account),
    vatRate: rate(b.vat_rate),
    vatAccount: code(b.vat_account),
    ...(inclusive !== null ? { priceIncludesVat: inclusive } : {}),
  }
}

/** Whether the product stands for a billing plan (billing-service's lines name it by its SKU). */
export function isSubscriptionProduct(p: Pick<ProductLike, 'metadata'>): boolean {
  return booksBag(p.metadata).subscription === true
}

/**
 * The product's metadata with these books, to send as it is. Every field is set from `books`: one
 * left out (or null, or empty) is removed, and `subscription` is kept only when true. Other keys
 * under `books` and the rest of the metadata are kept.
 */
export function withProductBooks(metadata: Record<string, unknown> | undefined, books: ProductBooksInput): Record<string, unknown> {
  return withBooks(metadata, {
    ...booksBag(metadata),
    account: code(books.account),
    vat_rate: rate(books.vatRate),
    vat_account: code(books.vatAccount),
    price_includes_vat: flag(books.priceIncludesVat),
    subscription: books.subscription === true ? true : null,
  })
}

// ── a supplier's expense defaults ───────────────────────────────────────────────────────────────

/**
 * What a supplier's last single-account expense took, so a screen can prefill the next one. Written
 * by `recordExpense`; anything missing or malformed is null. Unchecked: the planner checks what is
 * finally used.
 */
export function expenseDefaultsOf(c: Pick<CustomerLike, 'metadata'>): ExpenseDefaults {
  const e = booksBag(c.metadata).expense
  const x = isBag(e) ? e : {}
  return {
    account: code(x.account),
    vatRate: rate(x.vat_rate),
    vatAccount: code(x.vat_account),
    reverseCharge: flag(x.reverse_charge),
  }
}

/**
 * The supplier's metadata with these expense defaults, to send as it is. A null field is left out
 * (the VAT account at rate 0); null, or all fields null, removes the defaults. The linked accounts
 * and the rest of the metadata are kept.
 */
export function withExpenseDefaults(metadata: Record<string, unknown> | undefined, defaults: Partial<ExpenseDefaults> | null): Record<string, unknown> {
  const expense = defaults
    ? compact({ account: code(defaults.account), vat_rate: rate(defaults.vatRate), vat_account: code(defaults.vatAccount), reverse_charge: flag(defaults.reverseCharge) })
    : null
  return withBooks(metadata, { ...booksBag(metadata), expense })
}

// ── dates ───────────────────────────────────────────────────────────────────────────────────────

/** A calendar date, `YYYY-MM-DD`, that exists. */
export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * The epoch milliseconds a document dated `date` is stamped with: noon UTC, which is the same
 * calendar day in every time zone from UTC−11 to UTC+11 (Istanbul is UTC+3).
 */
export const epochOf = (date: string) => Date.parse(`${date}T12:00:00Z`)

/** The calendar date of a timestamp in a time zone. */
export function dateIn(epochMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epochMs))
}

/** An invoice's number as printed: the series' text, or the plain counter; null for a draft. */
export function invoiceNo(i: { number: number | null; number_text?: string | null }): string | null {
  return i.number_text || (i.number != null ? String(i.number) : null)
}
