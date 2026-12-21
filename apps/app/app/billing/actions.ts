'use server'

// Abonelikler's writes, from the right-hand panels on Planlar and Abonelikler, and "Dönemi kapat".
// Each is a call to billing-service (and, for a plan, catalog-service) with the person's token:
// the services check billing.configure / billing.subscribe / billing.close and product.write and
// own the records. A plan is saved together with its catalog product (app/billing/plan-save.ts).
// Period close only raises invoices; posting them to the books is Faturalar's job.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { CloseReport } from '@baseworks/billing'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import type { ChartAccount } from '@/lib/product-books'
import { checkBooks, readPlanForm, savePlan, type PlanPorts, type SaveResult } from './plan-save'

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

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
const status = (e: unknown) => (e as { status?: number }).status

function explainBilling(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  switch (err.code) {
    case 'code_taken':
      return 'Bu kod başka bir planda kullanılıyor.'
    case 'already_subscribed':
      return 'Bu carinin zaten süren bir aboneliği var; planını değiştirin ya da önce bitirin.'
    case 'already_canceled':
    case 'subscription_canceled':
      return 'Abonelik zaten bitmiş.'
    case 'managed_by_provider':
      return 'Bu aboneliği bir ödeme sağlayıcısı tahsil ediyor; değişiklik sağlayıcı üzerinden yapılır.'
    case 'customer_not_found':
      return 'Cari bulunamadı; arşivlenmiş ya da başka organizasyonda olabilir.'
    case 'customers_unavailable':
      return 'Cari rehberine ulaşılamadı (customers-service yanıt vermedi).'
    case 'plan_not_found':
      return 'Plan bulunamadı; silinmiş olabilir.'
    case 'subscription_not_found':
      return 'Abonelik bulunamadı.'
    case 'close_in_progress':
      return 'Başka bir dönem kapanışı şu anda çalışıyor; biraz sonra yeniden deneyin.'
    case 'conflict':
      return 'Kayıt bu arada değişti; yeniden deneyin.'
  }
  if (err.status === 403) return 'Bu işlem için yetkiniz yok (billing-service reddetti).'
  if (err.status === 404) return 'Kayıt bulunamadı; silinmiş ya da başka organizasyonda olabilir.'
  if (err.status === 400 || err.status === 422) return `billing-service kabul etmedi: ${err.message ?? err.code}.`
  return `billing-service yanıt vermedi${err.message ? `: ${err.message}` : ''}.`
}

function explainCatalog(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  if (err.status === 403) return 'bu işlem için yetkiniz yok (catalog-service reddetti)'
  if (err.status === 409)
    return err.code === 'sku_taken' ? 'bu SKU başka bir üründe kullanılıyor' : `çakışma: ${err.message ?? err.code ?? 'kayıt bu arada değişti'}`
  if (err.status === 400 || err.status === 422) return `catalog-service kabul etmedi: ${err.message ?? err.code}`
  return `catalog-service yanıt vermedi${err.message ? `: ${err.message}` : ''}`
}

type Ctx = Awaited<ReturnType<typeof requireCtx>>

function portsOf({ billing, catalog }: Ctx): PlanPorts {
  const orNull = async <T>(p: Promise<T>): Promise<T | null> => {
    try {
      return await p
    } catch (e) {
      if (status(e) === 404) return null
      throw e
    }
  }
  return {
    findPlan: (ref) => orNull(billing.getPlan(ref)),
    createPlan: (i) => billing.createPlan(i),
    updatePlan: (id, i) => billing.updatePlan(id, i),
    findProduct: (sku) => orNull(catalog.getBySku(sku)),
    createProduct: (i) => catalog.create(i),
    updateProduct: (id, i) => catalog.update(id, i),
  }
}

/** What a save that did not finish says, in Turkish: exactly what exists now. */
function unfinished(r: SaveResult, code: string): string {
  if (r.refused === 'taken') return `“${code}” kodlu bir plan ve ürün zaten var; listeden açıp düzenleyin.`
  if (r.refused === 'other_plan') return `“${code}” başka bir planın kısa kimliğiyle çakışıyor; başka bir kod seçin.`
  if (r.refused === 'currency')
    return `“${code}” kodlu plan zaten var ve para birimi ${r.existingCurrency}; bir planın para birimi değiştirilemez. Başka bir kod seçin.`
  if (r.refused === 'missing') return 'Plan bulunamadı; silinmiş olabilir.'
  if (r.plan.step === 'failed') {
    const what = r.plan.id ? 'Plan güncellenemedi' : 'Plan oluşturulamadı'
    const after = r.product.step === 'skipped' ? ' Hiçbir şey değişmedi.' : ''
    return `${what}: ${explainBilling(r.plan.error)}${after}`
  }
  if (r.product.step === 'failed') {
    const plan = r.plan.step === 'created' ? 'oluşturuldu' : r.plan.step === 'updated' ? 'güncellendi' : 'değişmedi'
    const product = r.product.id ? 'güncellenemedi' : 'oluşturulamadı'
    return (
      `Plan billing-service'te ${plan} (kod ${code}), ama katalogdaki ürünü (SKU ${code}) ${product}: ${explainCatalog(r.product.error)}. ` +
      `Plan bu haliyle faturalanır ama kitaplara bağlı değil. Yeniden kaydedince eksik olan tamamlanır.`
    )
  }
  return 'Kaydedilemedi.'
}

async function chartOf(ctx: Ctx): Promise<ChartAccount[] | null> {
  try {
    return await ctx.ledger.accounts()
  } catch {
    return null
  }
}

/**
 * The form's books checked: against the chart with the books open; without them only the KDV rate
 * is kept (no account is asked for or checked, decision 18).
 */
async function booksOf(ctx: Ctx, b: Parameters<typeof checkBooks>[0]) {
  const open = await booksAreOpen(ctx)
  return { open, books: checkBooks(b, open ? await chartOf(ctx) : null, open) }
}

// ── plans ───────────────────────────────────────────────────────────────────────────────────────

export async function createPlan(_: FormState, f: FormData): Promise<FormState> {
  const r = readPlanForm(f)
  if ('error' in r) return refuse(r.error, f)
  const ctx = await requireCtx('/app/billing')
  const { open, books } = await booksOf(ctx, r.books)
  if ('error' in books) return refuse(books.error, f)
  const saved = await savePlan(portsOf(ctx), { ...r, books, booksOpen: open }, { kind: 'create' })
  revalidatePath('/billing')
  if (saved.refused || saved.plan.step === 'failed' || saved.product.step === 'failed') return refuse(unfinished(saved, r.code), f)
  // Which half was already there, so the line under the list can say so.
  const also = saved.plan.step === 'updated' ? '&also=plan' : saved.product.step === 'updated' ? '&also=product' : ''
  redirect(`/billing?v=plans&saved=plan-created&name=${encodeURIComponent(r.name)}${also}`)
}

export async function updatePlan(id: string, _: FormState, f: FormData): Promise<FormState> {
  const ctx = await requireCtx('/app/billing')
  let plan
  try {
    plan = await ctx.billing.getPlan(id)
  } catch (e) {
    return refuse(explainBilling(e), f)
  }
  const r = readPlanForm(f, { code: plan.code, currency: plan.currency })
  if ('error' in r) return refuse(r.error, f)
  const { open, books } = await booksOf(ctx, r.books)
  if ('error' in books) return refuse(books.error, f)
  const saved = await savePlan(portsOf(ctx), { ...r, books, booksOpen: open }, { kind: 'update', id: plan.id })
  revalidatePath('/billing')
  if (saved.refused || saved.plan.step === 'failed' || saved.product.step === 'failed') return refuse(unfinished(saved, plan.code), f)
  const also = saved.product.step === 'created' ? '&also=new-product' : ''
  redirect(`/billing?v=plans&saved=plan-updated&name=${encodeURIComponent(r.name)}${also}`)
}

/**
 * Delete a plan; its catalog product stays. Refused while a subscription is on it: billing-service
 * archives the plan regardless, and then cannot rate those subscriptions, so the next period close
 * would fail on them.
 */
export async function deletePlan(id: string, name: string, _: FormState, f: FormData): Promise<FormState> {
  const { billing } = await requireCtx('/app/billing')
  let live: number
  try {
    live = (await billing.listSubscriptions()).filter((s) => s.plan_id === id && s.status !== 'canceled').length
  } catch (e) {
    return refuse(`Abonelikler okunamadı; plan silinmedi. ${explainBilling(e)}`, f)
  }
  if (live > 0)
    return refuse(
      `Bu planda ${live} süren abonelik var. Plan silinirse dönem kapanışı onları faturalayamaz. Önce abonelikleri başka plana taşıyın ya da bitirin.`,
      f,
    )
  try {
    await billing.deletePlan(id)
  } catch (e) {
    return refuse(explainBilling(e), f)
  }
  revalidatePath('/billing')
  redirect(`/billing?v=plans&saved=plan-deleted&name=${encodeURIComponent(name)}`)
}

// ── subscriptions ───────────────────────────────────────────────────────────────────────────────

export async function createSubscription(_: FormState, f: FormData): Promise<FormState> {
  const customer_id = text(f, 'customer_id')
  const plan_id = text(f, 'plan_id')
  if (!customer_id) return refuse('Cari seçin.', f)
  if (!plan_id) return refuse('Plan seçin.', f)
  const { billing } = await requireCtx('/app/billing')
  let name: string
  try {
    // tallyroll collects by invoice at period close; a payment provider is not wired here.
    const s = await billing.createSubscription({ customer_id, plan_id, collection: 'invoice' })
    name = s.customer_name ?? s.short_id
  } catch (e) {
    return refuse(explainBilling(e), f)
  }
  revalidatePath('/billing')
  redirect(`/billing?saved=sub-created&name=${encodeURIComponent(name)}`)
}

export async function changeSubscriptionPlan(id: string, name: string, _: FormState, f: FormData): Promise<FormState> {
  const plan_id = text(f, 'plan_id')
  if (!plan_id) return refuse('Plan seçin.', f)
  const { billing } = await requireCtx('/app/billing')
  try {
    await billing.changeSubscriptionPlan(id, plan_id)
  } catch (e) {
    return refuse(explainBilling(e), f)
  }
  revalidatePath('/billing')
  redirect(`/billing?saved=sub-changed&name=${encodeURIComponent(name)}`)
}

/**
 * End a subscription. billing-service ends it at once (it has no "at period end" for invoice-collected
 * subscriptions), and a canceled subscription's current period is never closed; so the person may
 * ask for this period's invoice first (a forced close of this one subscription).
 */
export async function cancelSubscription(id: string, name: string, _: FormState, f: FormData): Promise<FormState> {
  const { billing } = await requireCtx('/app/billing')
  const billFirst = f.get('bill_first') === 'on'
  let billed = ''
  if (billFirst) {
    try {
      const r = await billing.closePeriods({ subscription_id: id, force: true })
      const inv = r.closed.find((c) => c.invoice_id)
      billed = inv ? '&billed=1' : ''
    } catch (e) {
      return refuse(`Bu dönemin faturası kesilemedi; abonelik bitirilmedi. ${explainBilling(e)}`, f)
    }
  }
  try {
    await billing.cancelSubscription(id, text(f, 'reason') || undefined)
  } catch (e) {
    const prefix = billed ? 'Bu dönemin faturası kesildi, ama abonelik bitirilemedi: ' : ''
    return refuse(prefix + explainBilling(e), f)
  }
  revalidatePath('/billing')
  redirect(`/billing?saved=sub-canceled&name=${encodeURIComponent(name)}${billed}`)
}

// ── period close ────────────────────────────────────────────────────────────────────────────────

/** One invoice a close raised. */
export interface Raised {
  invoice_id: string
  invoice_number: number | null
  customer: string
  total_cents: number
  currency: string
}

export interface CloseState {
  error?: string
  /** Invoices raised by this run. */
  raised?: Raised[]
  /** Periods closed with nothing to bill (a free plan): no invoice. */
  zero?: number
  /** Subscriptions left alone, by billing-service's reason (not_due, already_closed, provider_collected, …). */
  skipped?: Record<string, number>
  /** Whether billing-service held its lock for the run. */
  locked?: boolean
  /** When it ran (epoch ms), so a second run shows as a new report. */
  at?: number
}

/** Raise an invoice for every invoice-collected subscription whose period has ended. Posts nothing. */
export async function closePeriods(_: CloseState, _f: FormData): Promise<CloseState> {
  const { billing } = await requireCtx('/app/billing')
  let report: CloseReport
  try {
    report = await billing.closePeriods({})
  } catch (e) {
    return { error: explainBilling(e), at: Date.now() }
  }
  revalidatePath('/billing')
  revalidatePath('/invoices')
  const names = new Map((await billing.listSubscriptions().catch(() => [])).map((s) => [s.id, s.customer_name ?? s.short_id]))
  const raised: Raised[] = []
  let zero = 0
  for (const c of report.closed) {
    if (!c.invoice_id) {
      zero++
      continue
    }
    raised.push({
      invoice_id: c.invoice_id,
      invoice_number: c.invoice_number,
      customer: names.get(c.subscription_id) ?? c.subscription_short_id,
      total_cents: c.total_cents,
      currency: c.currency,
    })
  }
  const skipped: Record<string, number> = {}
  for (const s of report.skipped) {
    const k = s.reason ?? 'other'
    skipped[k] = (skipped[k] ?? 0) + 1
  }
  return { raised, zero, skipped, locked: report.locked, at: Date.now() }
}
