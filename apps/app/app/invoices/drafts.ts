// What the Faturalar panels type, turned into what @tallyroll/flows takes. Reading text only:
// "1.234,56" becomes 123456 minor units, "48,8201" the decimal string "48.8201", "1,5" the
// quantity 1.5. Every rule about accounts, VAT and rounding stays in the package; this file only
// says whether a field could be read. Pure and free of the app's aliases, so the browser panels,
// the server actions and a plain node script can all import it.

import { booksOf, isMinor, vatSplit, type ChartAccount, type CustomerLike, type InvoiceOverrides, type ProductLike, type SaleInput } from '@tallyroll/flows'

/** "1.234,56", "1234,56", "1234.56", "1.500" or "20" → minor units; empty → undefined; unreadable → null. */
export function parseMinor(s: string): number | null | undefined {
  const t = s.replace(/\s/g, '')
  if (!t) return undefined
  let d: string
  if (t.includes(',')) d = t.replace(/\./g, '').replace(',', '.')
  // "1.500" and "12.345.678" are thousands, as a Turkish reader writes them; "1.50" is a decimal.
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) d = t.replace(/\./g, '')
  else d = t
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(d)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}

/** "2", "1,5", "0.25" → a quantity above zero; anything else → null. The package checks the decimals. */
export function parseQuantity(s: string): number | null {
  const t = s.replace(/\s/g, '').replace(',', '.')
  if (!/^\d{1,9}(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/** "48,8201" → "48.8201", the decimal string the package and ledger-service take. */
export const rateOf = (s: string) => s.replace(/\s/g, '').replace(',', '.')

/** Minor units back to the text a person types: 123456 → "1234,56". */
export const minorText = (n: number) => `${Math.floor(n / 100)},${String(n % 100).padStart(2, '0')}`

// ── a sale ──────────────────────────────────────────────────────────────────────────────────────

export interface SaleRow {
  key: number
  /** Catalog product id. */
  product: string
  description: string
  quantity: string
  price: string
}

export interface SaleForm {
  customer: string
  rows: SaleRow[]
  includesVat: boolean
  currency: string
  rate: string
  date: string
  due: string
  /** The invoice's number on the e-Fatura portal, when it was issued there already; optional. */
  external?: string
}

export interface SaleDraftLine {
  product: string
  quantity: number
  unit_price?: number
  description?: string
}

/** What the panel sends in its hidden `sale` field: `RecordSaleInput` with product refs. */
export interface SaleDraft {
  idempotency_key: string
  customer: string
  lines: SaleDraftLine[]
  price_includes_vat: boolean
  currency: string
  rate?: string
  date: string
  due_date?: string
  external_number?: string
}

/** Something the panel could not read; `row` is the form row's index. */
export interface Issue {
  row?: number
  text: string
}

/**
 * The draft for a form, and what could not be read. Only rows that read are in `draft.lines`;
 * `rowOf[i]` is the form row of draft line i. The rate goes only with a currency that is not the
 * functional one (the package would warn that it is ignored otherwise).
 */
export function saleDraft(form: SaleForm, key: string, functional: string): { draft: SaleDraft; issues: Issue[]; rowOf: number[] } {
  const issues: Issue[] = []
  const lines: SaleDraftLine[] = []
  const rowOf: number[] = []
  if (!form.customer) issues.push({ text: 'Cari seçin.' })
  if (!form.rows.length) issues.push({ text: 'En az bir satır gerekli.' })
  form.rows.forEach((r, i) => {
    let ok = true
    if (!r.product) {
      issues.push({ row: i, text: 'Ürün seçin.' })
      ok = false
    }
    const quantity = parseQuantity(r.quantity)
    if (quantity === null) {
      issues.push({ row: i, text: 'Miktar okunamadı (örnek: 2 ya da 1,5).' })
      ok = false
    }
    const price = parseMinor(r.price)
    if (price === null) {
      issues.push({ row: i, text: 'Birim fiyat okunamadı (örnek: 1.234,56).' })
      ok = false
    }
    if (!ok || quantity === null) return
    const description = r.description.trim()
    lines.push({ product: r.product, quantity, ...(price !== undefined && price !== null ? { unit_price: price } : {}), ...(description ? { description } : {}) })
    rowOf.push(i)
  })
  const rate = form.currency !== functional && form.rate.trim() ? rateOf(form.rate) : undefined
  const external = form.external?.trim().toLocaleUpperCase('en-US') ?? ''
  if (external && (external.length > 64 || /\s/.test(external))) issues.push({ text: 'e-Fatura numarası boşluksuz ve en çok 64 karakter olmalı.' })
  return {
    draft: {
      idempotency_key: key,
      customer: form.customer,
      lines,
      price_includes_vat: form.includesVat,
      currency: form.currency,
      ...(rate !== undefined ? { rate } : {}),
      date: form.date,
      ...(form.due ? { due_date: form.due } : {}),
      ...(external ? { external_number: external } : {}),
    },
    issues,
    rowOf,
  }
}

/**
 * A product's list price on the sale's basis, when the two differ. The product says whether its
 * price includes KDV (`price_includes_vat`; a plan's product does, and a product that says nothing
 * is taken as net); the panel has one "Fiyatlara KDV dahil" for the whole sale. When they disagree
 * the list price, filled in as it stands, would get KDV twice or lose it, so this gives the price
 * on the sale's basis (the package's `vatSplit`). Null when they agree, or at rate 0 / no rate.
 */
export function listPriceOnBasis(product: ProductLike, includesVat: boolean): { listIncludesVat: boolean; price: number } | null {
  const books = booksOf(product)
  if (!isMinor(product.price_cents) || !books.vatRate) return null
  const listIncludesVat = books.priceIncludesVat === true
  if (listIncludesVat === includesVat) return null
  const split = vatSplit(product.price_cents, books.vatRate, listIncludesVat)
  return { listIncludesVat, price: listIncludesVat ? split.net : split.gross }
}

/**
 * The draft as `planSale` takes it in the browser, from the records the page passed in. Null
 * when the customer is not among them; a product that is not is reported by draft line index.
 * `books` false (the organization keeps no books): the package plans the invoice alone.
 */
export function saleInput(
  draft: SaleDraft,
  data: { customers: CustomerLike[]; products: ProductLike[]; chart: ChartAccount[]; functional: string; books?: boolean },
): { input: SaleInput; missing: number[] } | null {
  const customer = data.customers.find((c) => c.id === draft.customer)
  if (!customer) return null
  const byId = new Map(data.products.map((p) => [p.id, p]))
  const missing: number[] = []
  const lines: SaleInput['lines'] = []
  draft.lines.forEach((l, i) => {
    const product = byId.get(l.product)
    if (!product) {
      missing.push(i)
      return
    }
    lines.push({
      product,
      quantity: l.quantity,
      ...(l.unit_price !== undefined ? { unit_price: l.unit_price } : {}),
      ...(l.description ? { description: l.description } : {}),
    })
  })
  return {
    input: {
      customer,
      lines,
      price_includes_vat: draft.price_includes_vat,
      currency: draft.currency,
      ...(draft.rate !== undefined ? { rate: draft.rate } : {}),
      date: draft.date,
      functional_currency: data.functional,
      chart: data.chart,
      books: data.books !== false,
    },
    missing,
  }
}

/** Is it a `SaleDraft` as the panel writes it. The server action's boundary check; the package checks the rest. */
export function isSaleDraft(v: unknown): v is SaleDraft {
  if (typeof v !== 'object' || v === null) return false
  const d = v as Record<string, unknown>
  const str = (x: unknown) => typeof x === 'string'
  const opt = (x: unknown) => x === undefined || typeof x === 'string'
  return (
    str(d.idempotency_key) && (d.idempotency_key as string).length >= 8 && (d.idempotency_key as string).length <= 100 &&
    str(d.customer) && (d.customer as string).length > 0 &&
    typeof d.price_includes_vat === 'boolean' &&
    str(d.currency) && str(d.date) && opt(d.rate) && opt(d.due_date) && opt(d.external_number) &&
    Array.isArray(d.lines) &&
    d.lines.length <= 200 &&
    d.lines.every((l: unknown) => {
      if (typeof l !== 'object' || l === null) return false
      const x = l as Record<string, unknown>
      return (
        str(x.product) && (x.product as string).length > 0 &&
        typeof x.quantity === 'number' &&
        (x.unit_price === undefined || typeof x.unit_price === 'number') &&
        opt(x.description)
      )
    })
  )
}

// ── posting an invoice that has no entry ────────────────────────────────────────────────────────

export interface PostLine {
  /** Revenue account code (the field may carry "600.01 Name"; the first word is the code). */
  account: string
  /** "0", "1", "10", "20", or "" before one is chosen. */
  vatRate: string
  vatAccount: string
}

export interface PostForm {
  /** Books per invoice line index, for the lines the person is giving them for. */
  lines: Record<number, PostLine>
  includesVat: boolean
  rate: string
}

export const codeOf = (s: string) => s.trim().split(/\s/)[0] ?? ''

/**
 * The overrides for `planInvoiceEntry` / `postInvoice`. A line with no account yet is left out (the
 * package then still reports it); the rate goes only for a foreign invoice.
 */
export function postOverrides(form: PostForm, currency: string, functional: string): InvoiceOverrides {
  const lines: NonNullable<InvoiceOverrides['lines']> = {}
  for (const [i, l] of Object.entries(form.lines)) {
    const account = codeOf(l.account)
    if (!account || l.vatRate === '') continue
    const vatAccount = codeOf(l.vatAccount)
    lines[Number(i)] = { account, vat_rate: Number(l.vatRate), ...(vatAccount ? { vat_account: vatAccount } : {}) }
  }
  const rate = currency !== functional && form.rate.trim() ? rateOf(form.rate) : undefined
  return {
    ...(Object.keys(lines).length ? { lines } : {}),
    ...(form.includesVat ? { price_includes_vat: true } : {}),
    ...(rate !== undefined ? { rate } : {}),
  }
}

/** Is it `InvoiceOverrides` as the post panel writes it. */
export function isOverrides(v: unknown): v is InvoiceOverrides {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  if (o.price_includes_vat !== undefined && typeof o.price_includes_vat !== 'boolean') return false
  if (o.rate !== undefined && typeof o.rate !== 'string') return false
  if (o.date !== undefined && typeof o.date !== 'string') return false
  if (o.lines === undefined) return true
  if (typeof o.lines !== 'object' || o.lines === null) return false
  return Object.entries(o.lines).every(([k, l]) => {
    if (!/^\d{1,4}$/.test(k) || typeof l !== 'object' || l === null) return false
    const x = l as Record<string, unknown>
    return (
      typeof x.account === 'string' &&
      typeof x.vat_rate === 'number' &&
      (x.vat_account === undefined || x.vat_account === null || typeof x.vat_account === 'string')
    )
  })
}
