// Yeni tahsilat's draft: what the panel sends in its hidden `draft` field, and how it becomes the
// inputs of @tallyroll/flows. The same functions feed the browser's live preview (`planSale`,
// `planPayment`) and the server action's runners (`recordSale`, `recordPayment`), so the preview
// is the plan the server will run. Nothing here is an accounting rule: accounts, VAT, allocation
// and rounding are the package's. With the organization's books not open (`Books.books` false) the
// planners plan the invoice and the allocations alone: no entry, no cash account, no rate. Safe to import from client components; no `@/` imports, so a
// plain node script can load it too.

import {
  accountsOf, planPayment, planSale, type ChartAccount, type CustomerLike, type InvoiceLike, type PaymentInput, type PaymentPlan, type ProductLike,
  type RecordPaymentInput, type RecordSaleInput, type RulePack, type SaleInput, type SaleLine, type SalePlan, withCustomerAccounts,
} from '@tallyroll/flows'

/**
 * A sale line as the panel holds it: a catalog product by id, or a free line with its books (the
 * revenue account only with the books open; the VAT rate always, an invoice needs it).
 */
export type DraftSaleLine =
  | { product: string; quantity: number; unit_price?: number; description?: string }
  | { description: string; account?: string; vat_rate: number; vat_account?: string; quantity: number; unit_price: number }
type FreeDraftLine = Extract<DraftSaleLine, { vat_rate: number }>

export interface PaymentDraft {
  /** One per open draft; the sale's key is `<key>:sale`, the payment's `<key>:pay`. */
  key: string
  /** customers-service id. */
  customer: string
  /** Minor units of `currency`. */
  amount: number
  currency: string
  /** Decimal string with a point ("48.8201"); only for a non-functional currency. */
  rate?: string
  date: string
  /** The account the money came into; only with the books open. */
  cash_account?: string
  /** The dekont no; the entry's source_ref. */
  reference?: string
  /** Settle these, in this order; absent means the package's default (oldest first). */
  invoice_ids?: string[]
  /** "Faturası yok, şimdi kes": the sale to record first; the payment then settles its invoice. */
  sale?: { lines: DraftSaleLine[]; price_includes_vat: boolean }
  /** The bank line this payment explains: saving matches it to the entry. */
  movement?: string
}

export const saleKey = (key: string) => `${key}:sale`
export const payKey = (key: string) => `${key}:pay`

// ── typed text to numbers ──────────────────────────────────────────────────────────────────────

/**
 * Turkish first: "1.234,56" (comma decimal, dot thousands). Without a comma, dots in groups of
 * three are thousands ("2.000" is two thousand, "1.234.567" too); any other dot is a decimal
 * point ("1234.56", "12.5").
 */
const decimal = (s: string): number => {
  const t = s.replace(/\s/g, '')
  if (!t) return NaN
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'))
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''))
  return Number(t)
}

/** "1.234,56", "2.000", "1234.56" or "1234" → minor units; empty or bad → 0. */
export function minorOf(s: string): number {
  const n = decimal(s)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}

/** "1,5" → 1.5; empty or bad → NaN (the planner says `bad_quantity`). */
export const quantityOf = (s: string): number => decimal(s)

/** "48,8201" → "48.8201", the decimal string the package and ledger-service take. */
export const rateOf = (s: string): string => {
  const t = s.replace(/\s/g, '')
  return t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
}

/** Minor units as the panel shows them in an input: 123456 → "1234,56". */
export const typed = (minor: number): string => (minor / 100).toFixed(2).replace('.', ',')

// ── the preview: the same inputs the runners build, from what the page already loaded ───────────

/** What the page hands the panel; the runners load the same from the services. */
export interface Books {
  /** Whether the organization's books are open (`booksOpen`); default true. */
  books?: boolean
  chart: ChartAccount[]
  functional: string
  customers: CustomerLike[]
  /** By customer id: its open invoices (finalized, balance above zero). */
  open: Record<string, InvoiceLike[]>
  products: ProductLike[]
  /**
   * By invoice id: what a foreign-currency open invoice is carried at in the books (the
   * receivable line of its sale entry), so the preview shows the same FX difference
   * `recordPayment` will post.
   */
  booked?: Record<string, { rate: string; functional: number }>
}

/** The id the preview gives the invoice the sale has not created yet. */
export const NEW_INVOICE = '(yeni fatura)'

function saleInput(d: PaymentDraft, customer: CustomerLike, b: Books): SaleInput | null {
  if (!d.sale) return null
  const lines: SaleLine[] = []
  for (const l of d.sale.lines) {
    if ('product' in l && typeof l.product === 'string') {
      const product = b.products.find((p) => p.id === l.product)
      if (!product) return null
      lines.push({ product, quantity: l.quantity, ...(l.unit_price !== undefined ? { unit_price: l.unit_price } : {}), ...(l.description ? { description: l.description } : {}) })
    } else {
      const f = l as FreeDraftLine
      lines.push({
        description: f.description, vat_rate: f.vat_rate, quantity: f.quantity, unit_price: f.unit_price,
        ...(f.account ? { account: f.account } : {}), ...(f.vat_account ? { vat_account: f.vat_account } : {}),
      })
    }
  }
  return {
    customer, lines, price_includes_vat: d.sale.price_includes_vat, currency: d.currency, date: d.date,
    functional_currency: b.functional, chart: b.chart, ...(d.rate ? { rate: d.rate } : {}), books: b.books !== false,
  }
}

/**
 * What the books look like after a sale is recorded, for planning its payment: the accounts the
 * sale opens are in the chart and linked to the customer (as `recordSale` leaves them), and its
 * invoice is open for its gross.
 */
function afterSale(plan: SalePlan, customer: CustomerLike, b: Books, d: PaymentDraft): { customer: CustomerLike; chart: ChartAccount[]; invoice: InvoiceLike } {
  const linked = plan.open.filter((a) => a.link_to_customer).map((a) => a.code)
  return {
    customer: linked.length ? { ...customer, metadata: withCustomerAccounts(customer.metadata, [...accountsOf(customer), ...linked]) } : customer,
    chart: plan.open.length ? [...b.chart, ...plan.open.map((a) => ({ code: a.code, name: a.name, postable: true }))] : b.chart,
    invoice: {
      id: NEW_INVOICE, number: null, status: 'finalized', customer_id: customer.id, currency: d.currency, lines: [],
      total_cents: plan.totals.gross, amount_paid_cents: 0, issued_at: Date.now(),
    },
  }
}

export interface Preview {
  sale: SalePlan | null
  payment: PaymentPlan | null
  /** The sale could not be planned (a product the page did not load). */
  missing?: string
}

/** The plans the server will run for this draft. Pure. */
export function preview(pack: RulePack, d: PaymentDraft, b: Books): Preview {
  const customer = b.customers.find((c) => c.id === d.customer)
  if (!customer) return { sale: null, payment: null, missing: 'customer' }
  const base = {
    amount: d.amount, currency: d.currency, date: d.date, ...(d.cash_account ? { cash_account: d.cash_account } : {}),
    functional_currency: b.functional, ...(d.rate ? { rate: d.rate } : {}), books: b.books !== false,
  }
  if (d.sale) {
    const si = saleInput(d, customer, b)
    if (!si) return { sale: null, payment: null, missing: 'product' }
    const sale = planSale(pack, si)
    const after = afterSale(sale, customer, b, d)
    // What `recordPayment` reads back from the sale entry: the receivable at its booked value.
    const recv = sale.entry.lines.find((l) => l.debit > 0)
    const booked = d.rate && recv?.rate ? { booked: { [NEW_INVOICE]: { rate: recv.rate, functional: recv.debit } } } : {}
    const input: PaymentInput = { ...base, customer: after.customer, chart: after.chart, open_invoices: [after.invoice], invoice_ids: [NEW_INVOICE], ...booked }
    return { sale, payment: planPayment(pack, input) }
  }
  const input: PaymentInput = {
    ...base, customer, chart: b.chart, open_invoices: b.open[customer.id] ?? [],
    ...(d.invoice_ids?.length ? { invoice_ids: d.invoice_ids } : {}),
    ...(b.booked && d.currency !== b.functional ? { booked: b.booked } : {}),
  }
  return { sale: null, payment: planPayment(pack, input) }
}

// ── the server: the runners' inputs ─────────────────────────────────────────────────────────────

export function recordSaleInput(d: PaymentDraft): RecordSaleInput | null {
  if (!d.sale) return null
  return {
    customer: d.customer,
    lines: d.sale.lines.map((l) => ('product' in l && typeof l.product === 'string' ? l : (l as FreeDraftLine))),
    price_includes_vat: d.sale.price_includes_vat,
    currency: d.currency,
    date: d.date,
    idempotency_key: saleKey(d.key),
    ...(d.rate ? { rate: d.rate } : {}),
  }
}

/** The payment; after a sale, `invoiceId` is the invoice it raised and the only one settled. */
export function recordPaymentInput(d: PaymentDraft, invoiceId?: string): RecordPaymentInput {
  const ids = invoiceId ? [invoiceId] : d.invoice_ids
  return {
    customer: d.customer,
    amount: d.amount,
    currency: d.currency,
    date: d.date,
    ...(d.cash_account ? { cash_account: d.cash_account } : {}),
    idempotency_key: payKey(d.key),
    ...(d.rate ? { rate: d.rate } : {}),
    ...(ids?.length ? { invoice_ids: ids } : {}),
    ...(d.reference ? { reference: d.reference } : {}),
  }
}

const str = (v: unknown): v is string => typeof v === 'string'
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The hidden field, checked for shape only (the planners check the values). */
export function readDraft(raw: string): PaymentDraft | null {
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  const d = v as Partial<PaymentDraft>
  if (!d || !str(d.key) || d.key.length < 8 || !str(d.customer) || !num(d.amount) || !str(d.currency) || !str(d.date)) return null
  if (d.cash_account !== undefined && !str(d.cash_account)) return null
  if (d.rate !== undefined && !str(d.rate)) return null
  if (d.reference !== undefined && !str(d.reference)) return null
  if (d.movement !== undefined && !str(d.movement)) return null
  if (d.invoice_ids !== undefined && !(Array.isArray(d.invoice_ids) && d.invoice_ids.every(str))) return null
  if (d.sale !== undefined) {
    const s = d.sale
    if (!s || typeof s.price_includes_vat !== 'boolean' || !Array.isArray(s.lines)) return null
    for (const l of s.lines as unknown[]) {
      const x = l as Record<string, unknown>
      if (!x || !num(x['quantity'])) return null
      if (str(x['product'])) {
        if (x['unit_price'] !== undefined && !num(x['unit_price'])) return null
      } else if (!str(x['description']) || (x['account'] !== undefined && !str(x['account'])) || !num(x['vat_rate']) || !num(x['unit_price'])) return null
    }
  }
  return d as PaymentDraft
}
