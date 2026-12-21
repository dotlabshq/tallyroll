// A sale as an invoice and its entry, and the entry of an invoice that already exists.

import { readBillingLine } from './billing-lines.ts'
import { booksOf, dateIn, invoiceNo, isDate } from './chart.ts'
import { BOOKS_OFF, Problems, add, checkAccount, currencyOnly, partyAccount, resolveRate, saleLines } from './common.ts'
import { isMinor, lineAmount, vatSplit } from './money.ts'
import type { RulePack } from './pack.ts'
import type {
  AccountToOpen, ChartAccount, CustomerLike, InvoiceEntryPlan, InvoiceLike, PlannedInvoiceLine, ProductLike, SalePlan,
} from './types.ts'

/** A line sold from the catalog: its books come from the product. */
export interface ProductSaleLine {
  product: ProductLike
  quantity: number
  /** Minor units of the sale currency, per unit. Default: the product's list price (in the same currency). */
  unit_price?: number
  /** Default: the product's name. */
  description?: string
}

/**
 * A line with its books given here. `vat_account` may be left out at rate 0. With the books open
 * `account` and `vat_rate` are required (a blocking problem without them); with the books not open
 * the account is ignored and the line takes its `vat_rate`, or none (no VAT) when it has none.
 */
export interface FreeSaleLine {
  product?: undefined
  description: string
  account?: string
  vat_rate?: number
  vat_account?: string | null
  quantity: number
  unit_price: number
}

export type SaleLine = ProductSaleLine | FreeSaleLine

export interface SaleInput {
  customer: CustomerLike
  lines: SaleLine[]
  /** Whether `unit_price` already includes VAT. */
  price_includes_vat: boolean
  currency: string
  /** Functional units per one unit of `currency`; required when it is not the functional currency. */
  rate?: string
  /** `YYYY-MM-DD`: the invoice date and the entry date. */
  date: string
  /** Ignored when `books` is false. */
  functional_currency: string
  chart: ChartAccount[]
  /** Whether the organization's books are open (`booksOpen`). Default true. See `planSale`. */
  books?: boolean
}

interface Books {
  account: string
  rate: number
  vatAccount: string | null
}

/** Validate one line's books (from a product, a free line or an override) against the pack and the chart. */
function checkBooks(
  p: Problems,
  pack: RulePack,
  chart: ChartAccount[],
  i: number,
  src: { account: string | null; vatRate: number | null; vatAccount: string | null | undefined },
  from: { product?: string },
  currency: string,
): Books | null {
  const who = from.product ? `product "${from.product}"` : `line ${i + 1}`
  let ok = true
  if (!src.account) {
    p.block(from.product ? 'product_no_account' : 'line_no_account', `${who} has no revenue account`, { line: i })
    ok = false
  } else {
    ok = checkAccount(p, chart, src.account, { role: `revenue account of ${who}`, kind: pack.isRevenueAccount, currency, line: i }) && ok
  }
  if (src.vatRate === null) {
    p.block(from.product ? 'product_no_vat_rate' : 'bad_vat_rate', `${who} has no VAT rate`, { line: i })
    return null
  }
  if (!pack.isVatRate(src.vatRate)) {
    p.block('bad_vat_rate', `${who}: ${src.vatRate} % is not a VAT rate here (${pack.vatRates.join(', ')})`, { line: i })
    return null
  }
  let vatAccount: string | null = null
  if (src.vatRate > 0) {
    if (!src.vatAccount) {
      const hint = pack.suggestVatAccount(chart, src.vatRate)
      p.block(from.product ? 'product_no_vat_account' : 'line_no_vat_account', `${who} has no VAT account for ${src.vatRate} %${hint ? ` (the chart has ${hint})` : ''}`, { line: i })
      ok = false
    } else {
      vatAccount = src.vatAccount
      ok = checkAccount(p, chart, vatAccount, { role: `VAT account of ${who}`, kind: pack.isVatAccount, currency, line: i }) && ok
    }
  }
  return ok && src.account ? { account: src.account, rate: src.vatRate, vatAccount } : null
}

/** A line's VAT rate when the books are not open: its rate when it has one (a rate here), else none. No account. */
function vatOnly(p: Problems, pack: RulePack, i: number, vatRate: number | null, from: { product?: string }): Books | null {
  if (vatRate === null) return { account: '', rate: 0, vatAccount: null }
  if (!pack.isVatRate(vatRate)) {
    p.block('bad_vat_rate', `${from.product ? `product "${from.product}"` : `line ${i + 1}`}: ${vatRate} % is not a VAT rate here (${pack.vatRates.join(', ')})`, { line: i })
    return null
  }
  return { account: '', rate: vatRate, vatAccount: null }
}

/**
 * The invoice line for a net amount. invoice-service computes `round(quantity × unit_price)` in
 * floating point, so the line keeps the quantity only when that product is exactly the net;
 * otherwise (a VAT-inclusive price that does not divide, an awkward fractional quantity) it is one
 * line of quantity 1 at the net, the quantity written into the description, so the invoice total
 * is always the plan's gross.
 */
function invoiceLine(description: string, quantity: number, unit: number, net: number, productId?: string): PlannedInvoiceLine {
  const pid = productId ? { product_id: productId } : {}
  if (Math.round(quantity * unit) === net) return { description, quantity, unit_price_cents: unit, ...pid }
  if (Number.isInteger(quantity) && net % quantity === 0) {
    return { description, quantity, unit_price_cents: net / quantity, ...pid }
  }
  return { description: quantity === 1 ? description : `${description} × ${quantity}`, quantity: 1, unit_price_cents: net, ...pid }
}

/**
 * Plan a sale: the invoice lines (net lines, then one VAT line per rate, see the pack's
 * convention) and the entry: the customer's receivable debited for the gross, each revenue
 * account credited for its net (grouped per account), each VAT account for its VAT. Pure.
 *
 * The entry has no `id` or `source_ref` yet: they name the invoice, which the runner creates.
 * When `problems` has a blocking one, `invoice` is absent and the entry is partial; never post it.
 *
 * With the books not open (`books: false`) the invoice is planned the same way and nothing else:
 * no entry (its lines are empty), no account checked or opened, no rate needed; a product needs no
 * books, its `vat_rate` is used when it has one and a line with no rate is sold with no VAT. One
 * non-blocking `books_off` says so.
 */
export function planSale(pack: RulePack, input: SaleInput): SalePlan {
  const p = new Problems()
  const open: AccountToOpen[] = []
  const { customer, chart, currency } = input
  const kept = input.books !== false
  if (!kept) p.warn('books_off', `${BOOKS_OFF}: the invoice is raised, no entry is posted`)
  if (!isDate(input.date)) p.block('bad_date', `"${input.date}" is not a date (YYYY-MM-DD)`)
  const rate = kept ? resolveRate(p, currency, input.functional_currency, input.rate) : currencyOnly(p, currency)
  if (!input.lines.length) p.block('no_lines', 'a sale needs at least one line')

  const revenue = new Map<string, number>()
  const vatByAccount = new Map<string, number>()
  const vatByRate = new Map<number, number>()
  const netLines: PlannedInvoiceLine[] = []
  let net = 0
  let vat = 0

  input.lines.forEach((l, i) => {
    const product = l.product
    const description = (l.description ?? product?.name ?? '').trim()
    let unit = l.unit_price
    if (product && unit === undefined) {
      if (isMinor(product.price_cents) && product.currency === currency) unit = product.price_cents
      else {
        p.block('product_no_price', `product "${product.name}" has no list price in ${currency}; give the unit price`, { line: i })
        return
      }
    }
    if (!isMinor(unit)) {
      p.block('bad_amount', `line ${i + 1}: the unit price must be a whole number of minor units, not negative`, { line: i })
      return
    }
    const amount = lineAmount(l.quantity, unit)
    if (amount === null) {
      p.block('bad_quantity', `line ${i + 1}: ${l.quantity} is not a quantity (above zero, at most 6 decimals)`, { line: i })
      return
    }
    if (!description) {
      p.block('line_no_description', `line ${i + 1} has no description`, { line: i })
      return
    }
    const src = product
      ? booksOf(product)
      : { account: l.account?.trim() || null, vatRate: typeof l.vat_rate === 'number' ? l.vat_rate : null, vatAccount: l.vat_account?.trim() || null }
    const from = product ? { product: product.name } : {}
    const books = kept ? checkBooks(p, pack, chart, i, src, from, currency) : vatOnly(p, pack, i, src.vatRate, from)
    if (!books) return
    const split = vatSplit(amount, books.rate, input.price_includes_vat)
    if (kept) add(revenue, books.account, split.net)
    if (split.vat > 0) {
      if (books.vatAccount) add(vatByAccount, books.vatAccount, split.vat)
      vatByRate.set(books.rate, (vatByRate.get(books.rate) ?? 0) + split.vat)
    }
    net += split.net
    vat += split.vat
    netLines.push(invoiceLine(description, l.quantity, unit, split.net, product?.id))
  })

  const receivable = kept ? partyAccount(p, chart, customer, pack.receivablesRoot, 'receivable', currency, open) : ''
  if (!p.blocked && net + vat === 0) p.block('zero_total', 'the sale comes to nothing')

  const built = rate === undefined || !kept ? { lines: [], functionalGross: 0 } : saleLines({ receivable, revenue, vat: vatByAccount, currency, rate })
  const vatLines = [...vatByRate.entries()].sort((a, b) => a[0] - b[0]).map(([r, v]) => pack.vatLine(r, v))
  return {
    ...(p.blocked ? {} : { invoice: { customer_id: customer.id, currency, lines: [...netLines, ...vatLines] } }),
    entry: {
      date: input.date,
      source: 'invoice_out',
      payee: customer.name,
      description: pack.text.sale(customer.name),
      lines: built.lines,
    },
    open,
    problems: p.list,
    totals: { net, vat, gross: net + vat, functional_gross: built.functionalGross },
  }
}

// ── an invoice that exists but has no entry ──────────────────────────────────────────────────────

export interface InvoiceLineOverride {
  account: string
  vat_rate: number
  vat_account?: string | null
}

export interface InvoiceOverrides {
  /** Books for a line, by its index on the invoice; wins over the product's. */
  lines?: Record<number, InvoiceLineOverride>
  /**
   * For lines whose VAT rate has no "KDV %N" line on the invoice: true reads their amounts as
   * VAT-inclusive and splits them. Without it such a line is a blocking problem: an invoice
   * raised elsewhere (billing-service) may or may not have meant VAT to be inside its prices;
   * except a billing-service line whose product says so (`books.price_includes_vat` on the product).
   * Given, it wins over the product: false leaves such lines blocking too.
   */
  price_includes_vat?: boolean
  /** The booking rate, for an invoice not in the functional currency (invoice-service keeps none). */
  rate?: string
  /** The entry date; default the invoice's issue date in the pack's time zone. */
  date?: string
}

export interface InvoiceEntryInput {
  invoice: InvoiceLike
  customer: CustomerLike
  /**
   * The products the invoice's lines name: by `product_id`, and by `sku` for billing-service's
   * lines (see billing-lines.ts). A missing one is a problem on its line.
   */
  products: ProductLike[]
  chart: ChartAccount[]
  functional_currency: string
  overrides?: InvoiceOverrides
  /** Whether the organization's books are open (`booksOpen`). Default true; false is a blocking `books_off`. */
  books?: boolean
}

/**
 * The sale entry for an invoice that already exists (raised by billing-service, by an agent, or
 * created by `recordSale` whose entry was never posted). Lines with a `product_id` use the
 * product's books; the pack's VAT lines ("KDV %20") give each rate's VAT; billing-service's lines
 * ("server-pro base fee", "api-calls (1250 sum)") use the books of the product with that SKU, and
 * when the invoice has no VAT line for their rate, that product's `price_includes_vat` says
 * whether their amounts are gross; any other line needs an override. The entry's id is
 * `sale:<invoice id>`. Pure.
 */
export function planInvoiceEntry(pack: RulePack, input: InvoiceEntryInput): InvoiceEntryPlan {
  const p = new Problems()
  const open: AccountToOpen[] = []
  const { invoice, customer, chart } = input
  const o = input.overrides ?? {}
  const currency = invoice.currency
  const inv = { invoice_id: invoice.id }
  if (input.books === false) {
    p.block('books_off', `${BOOKS_OFF}: an invoice is posted once they are`, inv)
    return {
      entry: { id: saleEntryId(invoice.id), date: o.date ?? '', source: 'invoice_out', source_ref: (invoiceNo(invoice) ?? invoice.id), payee: customer.name, description: pack.text.sale(customer.name), lines: [] },
      open,
      problems: p.list,
    }
  }

  if (invoice.status !== 'finalized' && invoice.status !== 'paid') {
    p.block('invoice_not_postable', `invoice ${invoiceNo(invoice) ?? invoice.id} is ${invoice.status}; only a finalized or paid invoice is booked`, inv)
  }
  if (invoice.customer_id !== customer.id) {
    p.block('invoice_other_customer', `invoice ${invoiceNo(invoice) ?? invoice.id} belongs to another customer`, inv)
  }
  const date = o.date ?? (invoice.issued_at ? dateIn(invoice.issued_at, pack.timeZone) : '')
  if (!isDate(date)) p.block('bad_date', `invoice ${invoiceNo(invoice) ?? invoice.id} has no issue date; give one`, inv)
  const rate = resolveRate(p, currency, input.functional_currency, o.rate)

  const byId = new Map(input.products.map((x) => [x.id, x]))
  const bySku = new Map(input.products.flatMap((x) => (x.sku ? [[x.sku, x] as const] : [])))
  const vatGiven = new Map<number, { amount: number; line: number }>()
  /** `inclusive`: the line's product said its price includes VAT (billing-service lines only). */
  const nets: Array<{ line: number; books: Books; amount: number; inclusive: boolean }> = []

  invoice.lines.forEach((l, i) => {
    const override = o.lines?.[i]
    const vatRate = override ? null : pack.readVatLine(l)
    if (vatRate !== null) {
      const g = vatGiven.get(vatRate)
      vatGiven.set(vatRate, { amount: (g?.amount ?? 0) + l.amount_cents, line: g?.line ?? i })
      return
    }
    let books: Books | null
    let inclusive = false
    const billed = override || l.product_id ? null : readBillingLine(l)
    if (override) {
      books = checkBooks(p, pack, chart, i, { account: override.account, vatRate: override.vat_rate, vatAccount: override.vat_account ?? null }, {}, currency)
    } else if (l.product_id) {
      const product = byId.get(l.product_id)
      if (!product) {
        p.block('product_not_found', `line ${i + 1}: product ${l.product_id} was not found`, { line: i })
        return
      }
      books = checkBooks(p, pack, chart, i, booksOf(product), { product: product.name }, currency)
    } else if (billed && bySku.has(billed.sku)) {
      const product = bySku.get(billed.sku)!
      const b = booksOf(product)
      books = checkBooks(p, pack, chart, i, b, { product: product.name }, currency)
      inclusive = b.priceIncludesVat === true
    } else {
      p.block('line_unmapped', `line ${i + 1} ("${l.description}") names no product and is not a VAT line${billed ? ` (no catalog product has the SKU "${billed.sku}")` : ''}; say which account and VAT rate it takes`, { line: i })
      return
    }
    if (books) nets.push({ line: i, books, amount: l.amount_cents, inclusive })
  })

  const revenue = new Map<string, number>()
  const vat = new Map<string, number>()
  const rates = new Set(nets.map((n) => n.books.rate))
  for (const r of rates) {
    const at = nets.filter((n) => n.books.rate === r)
    const given = vatGiven.get(r)
    if (r === 0) {
      for (const n of at) add(revenue, n.books.account, n.amount)
      continue
    }
    if (given) {
      // The invoice says what the VAT is; the nets are its lines as they stand.
      const accounts = [...new Set(at.map((n) => n.books.vatAccount!))]
      if (accounts.length > 1) {
        p.block('vat_account_ambiguous', `the ${r} % VAT line covers products booked to different VAT accounts (${accounts.join(', ')})`, { line: given.line })
      }
      const expected = at.reduce((s, n) => s + vatSplit(n.amount, r, false).vat, 0)
      if (Math.abs(expected - given.amount) > at.length) {
        p.warn('vat_differs', `the ${r} % VAT line is ${given.amount}, ${r} % of its lines is ${expected}; the invoice's figure is booked`, { line: given.line })
      }
      for (const n of at) add(revenue, n.books.account, n.amount)
      add(vat, accounts[0]!, given.amount)
      vatGiven.delete(r)
    } else {
      // No VAT line at this rate: the override says whether the amounts are gross, else each
      // billing-service line's product does; any line left unsaid blocks.
      const gross = o.price_includes_vat !== undefined ? (o.price_includes_vat ? at : []) : at.filter((n) => n.inclusive)
      for (const n of gross) {
        const s = vatSplit(n.amount, r, true)
        add(revenue, n.books.account, s.net)
        add(vat, n.books.vatAccount!, s.vat)
      }
      const unsaid = at.filter((n) => !gross.includes(n))
      if (unsaid.length) {
        p.block('vat_line_missing', `lines at ${r} % VAT have no "KDV" line on the invoice: say whether their prices include VAT`, { line: unsaid[0]!.line })
        for (const n of unsaid) add(revenue, n.books.account, n.amount)
      }
    }
  }
  for (const [r, g] of vatGiven) {
    const hint = pack.suggestVatAccount(chart, r)
    p.block('vat_line_orphan', `the ${r} % VAT line has no product line at ${r} % to take its VAT account from${hint ? ` (the chart has ${hint})` : ''}`, { line: g.line })
  }

  const receivable = partyAccount(p, chart, customer, pack.receivablesRoot, 'receivable', currency, open)
  const sum = [...revenue.values(), ...vat.values()].reduce((s, v) => s + v, 0)
  if (!p.blocked && sum !== invoice.total_cents) {
    p.block('totals_differ', `the lines come to ${sum}, the invoice total is ${invoice.total_cents}`, inv)
  }
  if (!p.blocked && sum === 0) p.block('zero_total', 'the invoice comes to nothing', inv)

  const built = rate === undefined ? { lines: [] } : saleLines({ receivable, revenue, vat, currency, rate })
  return {
    entry: {
      id: saleEntryId(invoice.id),
      date,
      source: 'invoice_out',
      source_ref: (invoiceNo(invoice) ?? invoice.id),
      payee: customer.name,
      description: pack.text.sale(customer.name),
      lines: built.lines,
    },
    open,
    problems: p.list,
  }
}

/** The id of an invoice's sale entry: one invoice, one entry, however often it is posted. */
export const saleEntryId = (invoiceId: string) => `sale:${invoiceId}`
