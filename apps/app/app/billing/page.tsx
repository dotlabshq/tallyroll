// Abonelikler: recurring sales, from billing-service. Two lists on one route: Planlar (?v=plans,
// what recurs monthly and at what price) and Abonelikler (which cari is on which plan).
//
// A plan is tied to the books through the catalog: the product whose SKU equals the plan's code
// is that plan's product, and carries under `metadata.books` the revenue account, the KDV rate and
// the KDV account with the mark that it stands for a plan (lib/product-books.ts, written through
// @tallyroll/flows). With the books not open only the KDV rate is asked for and shown (decision 18).
// Saving a plan here writes both (app/billing/plan-save.ts). Plan prices are KDV-inclusive: billing invoices the
// plan's amount with no tax line, and the entry splits it when the invoice is posted.
//
// "Dönemi kapat" asks billing-service to invoice every subscription whose period has ended. The
// invoices land on Faturalar as "defterde yok" and are posted to the books there, not here.

import Link from 'next/link'
import { Attention, Card, PageHead, Pill, Table, type PillTone } from '@baseworks/ui'
import type { BillingClient, Plan, Subscription } from '@baseworks/billing'
import type { CatalogClient, Product } from '@baseworks/catalog'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { money, trTime } from '@/lib/format'
import { allCaris } from '@/lib/cari'
import { paginate } from '@/lib/paging'
import { Pager } from '@/components/pager'
import { booksOf, isRevenueAccount, isVatAccount } from '@/lib/product-books'
import { PlanPanel, type PlanFacts } from '@/components/plan-panel'
import { SubscriptionPanel, type SubPlan, type SubView } from '@/components/subscription-panel'
import { ClosePeriods } from '@/components/subscription-close'
import {
  cancelSubscription,
  changeSubscriptionPlan,
  closePeriods,
  createPlan,
  createSubscription,
  deletePlan,
  updatePlan,
} from './actions'
import './billing.css'

export const dynamic = 'force-dynamic'

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  incomplete: { label: 'Eksik', tone: 'neutral' },
  active: { label: 'Etkin', tone: 'ok' },
  past_due: { label: 'Gecikmiş', tone: 'warn' },
  canceled: { label: 'Bitti', tone: 'off' },
}

const SAVED: Record<string, string> = {
  'plan-created': 'planı eklendi.',
  'plan-updated': 'kaydedildi.',
  'plan-deleted': 'planı silindi; katalogdaki ürünü duruyor.',
  'sub-created': 'için abonelik başladı.',
  'sub-changed': 'aboneliğinin planı değişti.',
  'sub-canceled': 'aboneliği bitti.',
}
const ALSO: Record<string, string> = {
  plan: 'Bu kodla bir plan zaten vardı (yarım kalmış bir kayıt); formdaki değerlerle güncellendi ve katalog ürünü oluşturuldu.',
  product: 'Katalogda bu SKU ile bir ürün zaten vardı; plana bağlandı ve fiyatı, hesapları plana göre güncellendi.',
  'new-product': 'Katalogda bu planın ürünü yoktu; oluşturuldu.',
}

type Search = { v?: string; p?: string; panel?: string; plan?: string; sub?: string; saved?: string; name?: string; also?: string; billed?: string }

/** Every product in the catalog, a service page (at most 500) at a time. */
async function allProducts(catalog: CatalogClient): Promise<Product[]> {
  const out: Product[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await catalog.list({ limit: 500, offset })
    out.push(...page)
    if (page.length < 500) return out
  }
}

const live = (s: Subscription) => s.status !== 'canceled'
const curName = (c: string) => (c === 'TRY' ? 'TL' : c)

export default async function BillingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const ctx = await requireCtx('/app/billing')
  const plans = sp.v === 'plans'
  const books = await booksAreOpen(ctx)

  return (
    <div className="stack">
      <PageHead title={plans ? 'Planlar' : 'Abonelikler'}>
        Tekrarlayan satışlar (billing-service). Planlar her ay neyin hangi fiyattan faturalandığını, abonelikler hangi carinin hangi
        planda olduğunu söyler.{' '}
        {books
          ? 'Her planın katalogda aynı kodlu bir ürünü vardır; gelir ve KDV hesapları oradadır. Dönem kapanınca faturalar Faturalar ekranına “defterde yok” olarak düşer ve deftere oradan işlenir.'
          : 'Her planın katalogda aynı kodlu bir ürünü vardır; KDV oranı oradadır. Dönem kapanınca faturalar Faturalar ekranına düşer.'}{' '}
        {plans ? <Link href="/billing">Abonelikler</Link> : <Link href="/billing?v=plans">Planlar</Link>}
      </PageHead>
      {sp.saved && SAVED[sp.saved] && (
        <Attention>
          <strong>{sp.name || (sp.saved.startsWith('plan') ? 'Plan' : 'Abonelik')}</strong> {SAVED[sp.saved]}
          {sp.also && ALSO[sp.also] && <> {ALSO[sp.also]}</>}
          {sp.billed === '1' && (
            <>
              {' '}
              Bu dönemin faturası kesildi{books ? <>; <Link href="/invoices">Faturalar</Link>’da deftere işleyin</> : <> (<Link href="/invoices">Faturalar</Link>)</>}.
            </>
          )}
        </Attention>
      )}
      {plans ? <PlansView sp={sp} ctx={ctx} /> : <SubsView sp={sp} ctx={ctx} />}
    </div>
  )
}

type Ctx = Awaited<ReturnType<typeof requireCtx>>

// ── Planlar ─────────────────────────────────────────────────────────────────────────────────────

async function PlansView({ sp, ctx }: { sp: Search; ctx: Ctx }) {
  const { billing, catalog, ledger } = ctx
  const books = await booksAreOpen(ctx)
  const [list, products, subs, chart] = await Promise.all([
    billing.listPlans(),
    allProducts(catalog).catch((): Product[] | null => null),
    billing.listSubscriptions().catch((): Subscription[] | null => null),
    books ? ledger.accounts().catch(() => []) : Promise.resolve([]),
  ])
  list.sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  const bySku = new Map((products ?? []).filter((p) => p.sku).map((p) => [p.sku!, p]))
  const liveOn = new Map<string, number>()
  for (const s of subs ?? []) if (live(s)) liveOn.set(s.plan_id, (liveOn.get(s.plan_id) ?? 0) + 1)
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const revenueAccounts = chart.filter(isRevenueAccount).map((a) => ({ code: a.code, name: a.name }))
  const vatAccounts = chart.filter(isVatAccount).map((a) => ({ code: a.code, name: a.name }))

  const href = (extra: Record<string, string> = {}) => `/billing?${new URLSearchParams({ v: 'plans', ...extra })}`
  const editing = sp.plan ? (list.find((p) => p.id === sp.plan) ?? null) : null
  const mode = editing ? 'edit' : sp.panel === 'new-plan' ? 'new' : null
  const product = editing ? (bySku.get(editing.code) ?? null) : null

  return (
    <>
      {products === null && (
        <Attention tone="warn">Katalog okunamadı (catalog-service yanıt vermedi); planların hesapları gösterilemiyor.</Attention>
      )}
      {sp.plan && !editing && <Attention tone="warn">Plan bulunamadı; silinmiş olabilir.</Attention>}
      <div className="gb-filters">
        <span className="cell-sub">
          {books ? 'Fiyatlar KDV dahildir; fatura bu tutardan kesilir, fişte net ve KDV ayrılır.' : 'Fiyatlar KDV dahildir; fatura bu tutardan kesilir.'}
        </span>
        <Link className="btn gb-push" href={href({ panel: 'new-plan' })} scroll={false}>
          Yeni plan
        </Link>
      </div>
      <Card title={`${list.length} plan`}>
        <Table
          columns={['Kod', 'Ad', 'Aylık (KDV dahil)', ...(books ? ['Gelir hesabı'] : []), 'KDV', 'Abonelik']}
          note="Henüz plan yok. “Yeni plan” ile ekleyin: örneğin “server-pro”, aylık 1.200,00 TL."
        >
          {list.map((p) => {
            const prod = bySku.get(p.code)
            const b = prod ? booksOf(prod) : null
            const differs = prod && (prod.price_cents !== p.base_amount_cents || (prod.currency ?? '') !== p.currency)
            return (
              <tr key={p.id} className={editing?.id === p.id ? 'gb-row-on' : undefined}>
                <td className="mono">
                  <Link href={href({ plan: p.id })} scroll={false}>
                    {p.code}
                  </Link>
                </td>
                <td>
                  <Link href={href({ plan: p.id })} scroll={false}>
                    <strong>{p.name}</strong>
                  </Link>
                  {p.charges.length > 0 && <div className="cell-sub">{p.charges.length} kullanım ücreti</div>}
                </td>
                <td className="num">
                  {money(p.base_amount_cents, p.currency)}
                  {differs && <div className="cell-sub gb-entry-warn">{prod.price_cents == null ? 'üründe fiyat yok' : `üründe ${money(prod.price_cents, prod.currency)}`}</div>}
                </td>
                {books && <td>
                  {products === null ? null : b?.account ? (
                    <>
                      <span className="mono">{b.account}</span>
                      <div className="cell-sub">{names.get(b.account) ?? (chart.length ? <em className="gb-entry-warn">planda yok</em> : null)}</div>
                    </>
                  ) : (
                    <>
                      <Pill tone="warn">hesap yok</Pill>
                      {!prod && <div className="cell-sub">katalogda {p.code} ürünü yok</div>}
                    </>
                  )}
                </td>}
                <td className="num">
                  {b?.vatRate != null ? `%${b.vatRate}` : ''}
                  {books && b?.vatAccount && <div className="cell-sub mono">{b.vatAccount}</div>}
                </td>
                <td className="num">{subs === null ? '' : liveOn.get(p.id) || ''}</td>
              </tr>
            )
          })}
        </Table>
      </Card>
      <PlanPanel
        mode={mode}
        closeHref={href()}
        create={createPlan}
        books={books}
        revenueAccounts={revenueAccounts}
        vatAccounts={vatAccounts}
        {...(editing
          ? {
              initial: {
                code: editing.code,
                name: editing.name,
                currency: editing.currency,
                amount: editing.base_amount_cents,
                books: product ? booksOf(product) : null,
              },
              facts: planFacts(editing, product, liveOn.get(editing.id) ?? 0),
              update: updatePlan.bind(null, editing.id),
              remove: deletePlan.bind(null, editing.id, editing.name),
            }
          : {})}
      />
    </>
  )
}

function planFacts(p: Plan, product: Product | null, liveCount: number): PlanFacts {
  return {
    id: p.id,
    meta: `${p.short_id} · aylık · eklendi ${trTime(p.created_at)}${p.updated_at !== p.created_at ? `, değişti ${trTime(p.updated_at)}` : ''}`,
    charges: p.charges.map((c) => `${c.metric_code}: ${money(c.unit_amount_cents, p.currency)} / birim`),
    limits: Object.entries(p.limits ?? {}).map(([k, v]) => `${k}: ${v === null ? 'sınırsız' : v}`),
    live: liveCount,
    product: product
      ? { id: product.id, short_id: product.short_id, priceDiffers: product.price_cents !== p.base_amount_cents || (product.currency ?? '') !== p.currency }
      : null,
  }
}

// ── Abonelikler ─────────────────────────────────────────────────────────────────────────────────

async function SubsView({ sp, ctx }: { sp: Search; ctx: Ctx }) {
  const { billing, customers } = ctx
  const [list, planList] = await Promise.all([billing.listSubscriptions(), billing.listPlans().catch((): Plan[] => [])])
  const planById = new Map(planList.map((p) => [p.id, p]))
  const now = Date.now()
  const due = list.filter((s) => s.status === 'active' && s.collection === 'invoice' && s.current_period_end <= now).length
  // Running ones first, then by cari.
  list.sort((a, b) => Number(!live(a)) - Number(!live(b)) || (a.customer_name ?? '').localeCompare(b.customer_name ?? '', 'tr'))
  const pg = paginate(list, sp.p)

  const keep = new URLSearchParams(sp.p && sp.p !== '1' ? { p: sp.p } : {})
  const href = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams(keep)
    for (const [k, v] of Object.entries(extra)) q.set(k, v)
    const s = q.toString()
    return s ? `/billing?${s}` : '/billing'
  }

  const plans: SubPlan[] = planList
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    .map((p) => ({ id: p.id, code: p.code, name: p.name, price: `${money(p.base_amount_cents, p.currency)} / ay` }))
  const viewing = sp.sub ? await billing.getSubscription(sp.sub).catch(() => null) : null
  const mode = viewing ? 'view' : sp.panel === 'new-sub' ? 'new' : null
  const caris =
    mode === 'new'
      ? (await allCaris(customers, { role: 'customer' }))
          .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
          .map((c) => ({ id: c.id, name: c.name, short_id: c.short_id }))
      : []
  const sub = viewing ? await subView(billing, viewing, planById.get(viewing.plan_id), now) : undefined

  return (
    <>
      {sp.sub && !viewing && <Attention tone="warn">Abonelik bulunamadı.</Attention>}
      <div className="gb-filters">
        <Link className="btn gb-push" href={href({ panel: 'new-sub' })} scroll={false}>
          Yeni abonelik
        </Link>
      </div>
      <ClosePeriods action={closePeriods} due={due} />
      <Card title={`${pg.total} abonelik`}>
        <Table columns={['Cari', 'Plan', 'Aylık', 'Durum', 'Dönem', 'Başlangıç']} note="Henüz abonelik yok. “Yeni abonelik” ile bir cariyi bir plana bağlayın.">
          {pg.rows.map((s) => {
            const p = planById.get(s.plan_id)
            const ended = s.status === 'active' && s.collection === 'invoice' && s.current_period_end <= now
            return (
              <tr key={s.id} className={viewing?.id === s.id ? 'gb-row-on' : undefined}>
                <td>
                  <Link href={href({ sub: s.id })} scroll={false}>
                    <strong>{s.customer_name ?? s.short_id}</strong>
                  </Link>
                </td>
                <td>
                  <span className="mono">{s.plan_code}</span>
                  {p && <div className="cell-sub">{p.name}</div>}
                </td>
                <td className="num">{p ? money(p.base_amount_cents, p.currency) : <span className="cell-sub">plan yok</span>}</td>
                <td>
                  <Pill tone={STATUS[s.status]?.tone ?? 'neutral'}>{STATUS[s.status]?.label ?? s.status}</Pill>
                  {s.cancel_at_period_end && <span className="cell-sub"> dönem sonunda biter</span>}
                  {s.collection === 'provider' && <div className="cell-sub">sağlayıcı tahsil eder</div>}
                </td>
                <td>
                  {trTime(s.current_period_start)} – {trTime(s.current_period_end)}
                  {ended && <div className="cell-sub gb-entry-warn">dönem bitti, fatura bekliyor</div>}
                </td>
                <td>{trTime(s.started_at)}</td>
              </tr>
            )
          })}
        </Table>
        <Pager
          p={pg}
          href={(n) => {
            const q = new URLSearchParams()
            if (n > 1) q.set('p', String(n))
            const s = q.toString()
            return s ? `/billing?${s}` : '/billing'
          }}
          unit="abonelik"
        />
      </Card>
      <SubscriptionPanel
        mode={mode}
        closeHref={href()}
        caris={caris}
        plans={plans}
        create={createSubscription}
        {...(viewing && sub
          ? {
              sub,
              changePlan: changeSubscriptionPlan.bind(null, viewing.id, sub.customer),
              cancel: cancelSubscription.bind(null, viewing.id, sub.customer),
            }
          : {})}
      />
    </>
  )
}

async function subView(billing: BillingClient, s: Subscription, plan: Plan | undefined, now: number): Promise<SubView> {
  const running = live(s)
  const rating = running ? await billing.rateSubscription(s.id).catch(() => null) : null
  const status = STATUS[s.status]?.label ?? s.status
  return {
    id: s.id,
    customer: s.customer_name ?? s.short_id,
    meta: `${s.short_id} · başladı ${trTime(s.started_at)}${s.ended_reason ? ` · bitiş nedeni: ${s.ended_reason}` : ''}`,
    plan_id: s.plan_id,
    plan: plan ? `${plan.name} (${plan.code})` : s.plan_code,
    price: plan ? `${money(plan.base_amount_cents, plan.currency)} / ay, KDV dahil` : `${curName(s.currency)}; plan bulunamadı`,
    status: s.cancel_at_period_end ? `${status}, dönem sonunda biter` : status,
    period: `${trTime(s.current_period_start)} – ${trTime(s.current_period_end)}`,
    collection: s.collection === 'provider' ? `ödeme sağlayıcısı${s.provider ? ` (${s.provider})` : ''}` : 'fatura (dönem kapanınca)',
    next: rating ? money(rating.total_cents, rating.currency) : null,
    due: s.status === 'active' && s.collection === 'invoice' && s.current_period_end <= now,
    live: running,
    provider: s.collection === 'provider',
  }
}
