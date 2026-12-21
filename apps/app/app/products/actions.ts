'use server'

// Ürün ve hizmetler's writes, from the right-hand panel on the list. Each ends on the list with
// the panel closed and a line saying what happened. Every one is a call to catalog-service's API
// with the person's token: the service checks product.write / product.archive and owns the
// record. tallyroll reads the form and checks the books fields against the chart, so a product never
// points at an account that is not there, and writes them under `metadata.books` through
// @tallyroll/flows (lib/product-books.ts). With the books not open only the KDV rate is written
// (decision 18). The agent writes the same records through the catalog_* MCP tools.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { CreateProductInput, Product, UpdateProductInput } from '@baseworks/catalog'
import { requireCtx, type Ctx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { isVatRate, productMetadata, type BooksFields } from '@/lib/product-books'
import { checkBooks as checkFields } from '@/app/billing/plan-save'

export interface FormState {
  error?: string
  /** What the person typed, sent back with an error: React resets a form after its action runs. */
  values?: Record<string, string>
  /** Changes on every refusal, so the form remounts with `values` as its defaults. */
  n?: number
}

const refuse = (error: string, f: FormData): FormState => ({
  error,
  values: Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>,
  n: Date.now(),
})

const CURRENCIES = ['TRY', 'USD'] as const

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
/** An account field: the code only, if the person left "code name" from the list in it. */
const codeOf = (f: FormData, k: string) => text(f, k).split(/\s+/)[0] ?? ''

/**
 * "1.234,56", "1234,56", "1234.56", "1.234" → minor units. A comma is the decimal mark when there
 * is one; otherwise a dot followed by exactly three digits is a thousands mark. Null when empty.
 */
function parsePrice(raw: string): number | null | { error: string } {
  const s = raw.replace(/\s+/g, '').replace(/(TL|TRY|USD|₺|\$)$/i, '')
  if (!s) return null
  let n: string
  if (s.includes(',')) n = s.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) n = s.replace(/\./g, '')
  else n = s
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(n)
  if (!m) return { error: `Liste fiyatı okunamadı: ${raw}. Örnek: 1.234,56 ya da 1234.56.` }
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) return { error: 'Liste fiyatı çok büyük.' }
  return cents
}

interface Read {
  name: string
  sku: string
  category: string
  description: string
  price_cents: number | null
  currency: (typeof CURRENCIES)[number]
  books: BooksFields
}

function read(f: FormData): Read | { error: string } {
  const name = text(f, 'name')
  if (!name) return { error: 'Ad gerekli.' }
  const price = parsePrice(text(f, 'price'))
  if (price !== null && typeof price === 'object') return price
  const cur = text(f, 'currency') || 'TRY'
  const currency = CURRENCIES.find((c) => c === cur)
  if (!currency) return { error: 'Para birimi TL ya da USD olmalı.' }
  const rateRaw = text(f, 'vat_rate')
  const rate = rateRaw === '' ? null : Number(rateRaw)
  if (rate !== null && !isVatRate(rate)) return { error: 'KDV oranı %0, %1, %10 ya da %20 olmalı.' }
  const account = codeOf(f, 'ledger_account')
  const vatAccount = codeOf(f, 'vat_account')
  for (const c of [account, vatAccount])
    if (c && !/^\d{3}(\.\d+)*$/.test(c)) return { error: `Hesap kodu okunamadı: ${c}. Örnek: 600.01.02.002.` }
  return {
    name,
    sku: text(f, 'sku'),
    category: text(f, 'category'),
    description: text(f, 'description'),
    price_cents: price,
    currency,
    books: { account: account || null, vatRate: rate, vatAccount: vatAccount || null },
  }
}

/**
 * The books fields checked against the chart (the same check as a plan's, app/billing/plan-save.ts).
 * With the books not open nothing is checked and only the KDV rate is kept.
 */
async function checkBooks(b: BooksFields, ctx: Ctx): Promise<{ open: boolean; books: BooksFields | { error: string } }> {
  const open = await booksAreOpen(ctx)
  const asks = open && (b.account || b.vatAccount || b.vatRate)
  const chart = asks ? await ctx.ledger.accounts().catch(() => null) : null
  return { open, books: checkFields(b, chart, open) }
}

function explain(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  if (err.status === 403) return 'Bu işlem için yetkiniz yok (catalog-service reddetti).'
  if (err.status === 404) return 'Ürün bulunamadı; silinmiş ya da başka organizasyonda olabilir.'
  if (err.status === 409)
    return err.code === 'sku_taken' ? 'Bu SKU başka bir üründe kullanılıyor.' : `Çakışma: ${err.message ?? err.code ?? 'kayıt bu arada değişti'}.`
  if (err.status === 400 || err.status === 422) return `catalog-service kabul etmedi: ${err.message ?? err.code}.`
  return `catalog-service yanıt vermedi${err.message ? `: ${err.message}` : ''}.`
}

export async function createProduct(_: FormState, f: FormData): Promise<FormState> {
  const r = read(f)
  if ('error' in r) return refuse(r.error, f)
  const ctx = await requireCtx('/app/products')
  const { catalog } = ctx
  const { open, books } = await checkBooks(r.books, ctx)
  if ('error' in books) return refuse(books.error, f)
  // A product with no price is sent without a currency: catalog-service reads "no currency" as
  // "no list price".
  const input: CreateProductInput = {
    name: r.name,
    ...(r.sku ? { sku: r.sku } : {}),
    ...(r.category ? { category: r.category } : {}),
    ...(r.description ? { description: r.description } : {}),
    ...(r.price_cents !== null ? { price_cents: r.price_cents, currency: r.currency } : {}),
    metadata: productMetadata(undefined, books, { books: open }),
  }
  let created: Product
  try {
    created = await catalog.create(input)
  } catch (e) {
    return refuse(explain(e), f)
  }
  revalidatePath('/products')
  redirect(`/products?saved=created&name=${encodeURIComponent(created.name)}`)
}

export async function updateProduct(id: string, _: FormState, f: FormData): Promise<FormState> {
  const r = read(f)
  if ('error' in r) return refuse(r.error, f)
  const ctx = await requireCtx('/app/products')
  const { catalog } = ctx
  let current: Product
  try {
    current = await catalog.get(id)
  } catch (e) {
    return refuse(explain(e), f)
  }
  // catalog-service cannot clear a SKU or a list price once set (an update only replaces them).
  if (!r.sku && current.sku)
    return refuse(`catalog-service SKU'yu silmeyi desteklemiyor; ${current.sku} yerine yeni bir SKU yazın ya da bırakın.`, f)
  if (r.price_cents === null && current.price_cents !== null)
    return refuse('catalog-service liste fiyatını silmeyi desteklemiyor; yeni bir fiyat (ya da 0) yazın.', f)
  const { open, books } = await checkBooks(r.books, ctx)
  if ('error' in books) return refuse(books.error, f)
  // The record's other metadata is kept; only `books` is tallyroll's to set.
  const metadata = productMetadata(current.metadata, books, { books: open })
  const input: UpdateProductInput = {
    name: r.name,
    ...(r.sku ? { sku: r.sku } : {}),
    // An empty string clears description and category.
    category: r.category,
    description: r.description,
    ...(r.price_cents !== null ? { price_cents: r.price_cents, currency: r.currency } : {}),
    metadata,
  }
  try {
    await catalog.update(id, input)
  } catch (e) {
    return refuse(explain(e), f)
  }
  revalidatePath('/products')
  redirect(`/products?saved=updated&name=${encodeURIComponent(r.name)}`)
}

export async function deleteProduct(id: string, name: string): Promise<void> {
  const { catalog } = await requireCtx('/app/products')
  await catalog.delete(id)
  revalidatePath('/products')
  redirect(`/products?saved=deleted&name=${encodeURIComponent(name)}`)
}
