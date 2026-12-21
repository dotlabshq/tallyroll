// A plan and its catalog product, kept as one thing. billing-service's plan has no metadata and no
// link to a product, so the tie is the code: the catalog product whose SKU equals the plan's code
// is that plan's product, and it carries, under `metadata.books` (written through @tallyroll/flows'
// `withProductBooks`, decision 18), the books (revenue account, KDV rate, KDV account), the mark
// that it stands for a plan, and that its price includes KDV (a plan's price is the invoiced gross,
// which is how @tallyroll/flows posts billing-service's invoice). With the books not open only the
// KDV rate is written: an invoice needs it, the accounts are not asked for.
// Saving a plan writes both, plan first.
//
// Two services, no transaction: either write can fail after the other succeeded. So a save looks
// both records up by code first and creates or updates whichever is missing; saving again after a
// half-failure finishes the job instead of failing on "code taken".
//
// Pure and free of server imports (the service clients come in as ports), so the server actions
// and a plain node script can both run it.

import type { CreatePlanInput, Plan, UpdatePlanInput } from '@baseworks/billing'
import type { CreateProductInput, Product, UpdateProductInput } from '@baseworks/catalog'
import { isVatRate, productMetadata, suggestVatAccount, type BooksFields, type ChartAccount } from '@/lib/product-books'
import { parseMinor } from '@/app/invoices/drafts'

export const PLAN_CURRENCIES = ['TRY', 'USD'] as const

/**
 * What tallyroll accepts as a plan code: lowercase letters, digits and single dashes, at most 40.
 * billing-service takes any non-empty string and catalog-service any non-empty SKU; this keeps the
 * code readable on an invoice line ("<code> base fee") and safe in a URL.
 */
export const PLAN_CODE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const PLAN_CODE_MAX = 40

/** The plan as the form says it. Amount is KDV-inclusive minor units (the invoiced gross). */
export interface PlanFields {
  code: string
  name: string
  amount: number
  currency: string
  books: BooksFields
  /** Whether the organization's books are open (default true); without them only the KDV rate is written. */
  booksOpen?: boolean
}

type Form = { get(k: string): unknown }
const text = (f: Form, k: string) => String(f.get(k) ?? '').trim()
/** An account field: the code only, if the person left "code name" from the list in it. */
const codeOf = (f: Form, k: string) => text(f, k).split(/\s+/)[0] ?? ''

/**
 * The plan form read. On create the code and currency come from the form; on update they are the
 * plan's own (billing-service cannot change either) and the form's are ignored.
 */
export function readPlanForm(f: Form, fixed?: { code: string; currency: string }): PlanFields | { error: string } {
  let code: string
  let currency: string
  if (fixed) {
    code = fixed.code
    currency = fixed.currency
  } else {
    code = text(f, 'code')
    if (!code) return { error: 'Kod gerekli.' }
    if (code.length > PLAN_CODE_MAX || !PLAN_CODE.test(code))
      return { error: `Kod küçük harf, rakam ve tire olmalı (en çok ${PLAN_CODE_MAX}): örnek “server-pro”.` }
    const cur = text(f, 'currency') || 'TRY'
    const c = PLAN_CURRENCIES.find((x) => x === cur)
    if (!c) return { error: 'Para birimi TL ya da USD olmalı.' }
    currency = c
  }
  const name = text(f, 'name')
  if (!name) return { error: 'Ad gerekli.' }
  const raw = text(f, 'price')
  const amount = parseMinor(raw.replace(/(TL|TRY|USD|₺|\$)$/i, ''))
  if (amount === undefined) return { error: 'Aylık fiyat gerekli (ücretsiz plan için 0).' }
  if (amount === null) return { error: `Aylık fiyat okunamadı: ${raw}. Örnek: 1.234,56 ya da 1234.56.` }
  if (!Number.isSafeInteger(amount)) return { error: 'Aylık fiyat çok büyük.' }
  const rateRaw = text(f, 'vat_rate')
  const rate = rateRaw === '' ? null : Number(rateRaw)
  if (rate !== null && !isVatRate(rate)) return { error: 'KDV oranı %0, %1, %10 ya da %20 olmalı.' }
  const account = codeOf(f, 'ledger_account')
  const vatAccount = codeOf(f, 'vat_account')
  for (const c of [account, vatAccount])
    if (c && !/^\d{3}(\.\d+)*$/.test(c)) return { error: `Hesap kodu okunamadı: ${c}. Örnek: 600.01.02.002.` }
  return { code, name, amount, currency, books: { account: account || null, vatRate: rate, vatAccount: vatAccount || null } }
}

/**
 * The books fields checked against the chart (null: the chart could not be read): each code there
 * and postable; a rate above 0 with no KDV account gets the suggested 391 account. Ürün ve
 * hizmetler (app/products/actions.ts) uses the same check. With the books not open (`open` false)
 * nothing is checked and only the KDV rate is kept.
 */
export function checkBooks(b: BooksFields, chart: ChartAccount[] | null, open = true): BooksFields | { error: string } {
  if (!open) return { account: null, vatRate: b.vatRate, vatAccount: null }
  if (!b.account && !b.vatAccount && !b.vatRate) return b
  if (!chart) return { error: 'Hesap planı okunamadı (ledger-service yanıt vermedi); hesaplar kontrol edilemedi.' }
  const byCode = new Map(chart.map((a) => [a.code, a]))
  const check = (c: string | null, what: string): string | null => {
    if (!c) return null
    const a = byCode.get(c)
    if (!a) return `${what} hesap planında yok: ${c}.`
    if (a.postable === false) return `${what} ${c} ${a.name} bir grup hesabı; kayıt yapılabilen bir alt hesap seçin.`
    return null
  }
  const bad = check(b.account, 'Gelir hesabı') ?? check(b.vatAccount, 'KDV hesabı')
  if (bad) return { error: bad }
  if (b.vatRate && !b.vatAccount) {
    const suggested = suggestVatAccount(chart, b.vatRate)
    if (!suggested)
      return { error: `%${b.vatRate} KDV için 391 altında adında “%${b.vatRate}” geçen bir hesap bulunamadı; KDV hesabını yazın.` }
    return { ...b, vatAccount: suggested }
  }
  return b
}

// ── what each service is sent ───────────────────────────────────────────────────────────────────

export const planCreateInput = (p: PlanFields): CreatePlanInput => ({
  code: p.code,
  name: p.name,
  currency: p.currency,
  interval: 'monthly',
  base_amount_cents: p.amount,
})

/** Only what the form owns: usage charges and limits are left as they are. */
export const planUpdateInput = (p: PlanFields): UpdatePlanInput => ({ name: p.name, base_amount_cents: p.amount })

/** The books, the plan mark, and that the price is KDV-inclusive, over the product's current metadata. */
const planProductMetadata = (p: PlanFields, current?: Record<string, unknown> | null) =>
  productMetadata(current, p.books, { books: p.booksOpen !== false, plan: true })

export const productCreateInput = (p: PlanFields): CreateProductInput => ({
  name: p.name,
  sku: p.code,
  price_cents: p.amount,
  currency: p.currency,
  metadata: planProductMetadata(p),
})

/** The whole metadata is sent (catalog-service merges it shallowly): the product's other keys stay. */
export const productUpdateInput = (p: PlanFields, current?: Record<string, unknown> | null): UpdateProductInput => ({
  name: p.name,
  price_cents: p.amount,
  currency: p.currency,
  metadata: planProductMetadata(p, current),
})

// ── saving both ─────────────────────────────────────────────────────────────────────────────────

export type PlanLike = Pick<Plan, 'id' | 'code' | 'currency'>
export type ProductLike = Pick<Product, 'id' | 'sku'> & { metadata?: Record<string, unknown> | null }

/** The two services as the save needs them. A find answers null for "not there" and throws otherwise. */
export interface PlanPorts {
  findPlan(ref: string): Promise<PlanLike | null>
  createPlan(input: CreatePlanInput): Promise<PlanLike>
  updatePlan(id: string, input: UpdatePlanInput): Promise<PlanLike>
  findProduct(sku: string): Promise<ProductLike | null>
  createProduct(input: CreateProductInput): Promise<ProductLike>
  updateProduct(id: string, input: UpdateProductInput): Promise<ProductLike>
}

export type Step = 'created' | 'updated' | 'failed' | 'skipped'

export interface SaveResult {
  /** Set when nothing was written because the save could not start. */
  refused?: 'taken' | 'other_plan' | 'currency' | 'missing'
  /** The existing plan's currency, with `refused: 'currency'`. */
  existingCurrency?: string
  plan: { step: Step; id?: string; error?: unknown }
  product: { step: Step; id?: string; error?: unknown }
}

const nothing = (refused: SaveResult['refused'], extra: Partial<SaveResult> = {}): SaveResult => ({
  refused,
  plan: { step: 'skipped' },
  product: { step: 'skipped' },
  ...extra,
})

/**
 * Write the plan, then its product.
 * - `create`: both looked up by code. Both there: refused (open it and edit instead). One there:
 *   it is brought in line with the form and the other created (a half-failed save finished, or a
 *   product with that SKU tied to its new plan). A plan that fails stops the save: no product is
 *   written without its plan.
 * - `update` (plan id): the plan updated, then the product with its code updated or created.
 */
export async function savePlan(ports: PlanPorts, p: PlanFields, mode: { kind: 'create' } | { kind: 'update'; id: string }): Promise<SaveResult> {
  let plan: PlanLike | null
  let product: ProductLike | null
  try {
    plan = await ports.findPlan(mode.kind === 'update' ? mode.id : p.code)
  } catch (error) {
    return { plan: { step: 'failed', error }, product: { step: 'skipped' } }
  }
  if (mode.kind === 'update' && !plan) return nothing('missing')
  // billing-service resolves a ref as id, short id, then code: a code that is another plan's short id
  // finds that plan.
  if (mode.kind === 'create' && plan && plan.code !== p.code) return nothing('other_plan')
  if (plan && plan.currency !== p.currency) return nothing('currency', { existingCurrency: plan.currency })
  const code = plan?.code ?? p.code
  try {
    product = await ports.findProduct(code)
  } catch (error) {
    return { plan: { step: 'skipped' }, product: { step: 'failed', error } }
  }
  if (mode.kind === 'create' && plan && product) return nothing('taken')

  const out: SaveResult = { plan: { step: 'skipped' }, product: { step: 'skipped' } }
  try {
    if (plan) {
      await ports.updatePlan(plan.id, planUpdateInput(p))
      out.plan = { step: 'updated', id: plan.id }
    } else {
      const made = await ports.createPlan(planCreateInput(p))
      out.plan = { step: 'created', id: made.id }
    }
  } catch (error) {
    out.plan = { step: 'failed', ...(plan ? { id: plan.id } : {}), error }
    return out
  }
  try {
    if (product) {
      await ports.updateProduct(product.id, productUpdateInput({ ...p, code }, product.metadata))
      out.product = { step: 'updated', id: product.id }
    } else {
      const made = await ports.createProduct(productCreateInput({ ...p, code }))
      out.product = { step: 'created', id: made.id }
    }
  } catch (error) {
    out.product = { step: 'failed', ...(product ? { id: product.id } : {}), error }
  }
  return out
}
