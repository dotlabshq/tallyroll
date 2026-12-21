'use client'

// Planlar's right-hand panel (@baseworks/ui SlideOver): a new plan, or one plan to edit, over the
// list. The panel is the URL (?v=plans&panel=new-plan, ?v=plans&plan=<id>), so it survives a
// reload and a link opens it. Editing shows what the form does not own (usage charges, limits)
// read-only, and which catalog product carries the plan's books.

import { useActionState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormError, SlideOver } from '@baseworks/ui'
import type { FormState } from '@/app/billing/actions'
import type { ChartAccount } from '@/lib/product-books'
import { PlanForm, type PlanInitial } from './plan-form'

/** What the panel shows about an existing plan beyond the form. */
export interface PlanFacts {
  id: string
  meta: string
  /** Usage charges, as text ("api-calls: 0,05 TL / birim"). */
  charges: string[]
  /** Limits, as text ("seats: 5", "storage_gb: sınırsız"). */
  limits: string[]
  /** Subscriptions on the plan that have not ended. */
  live: number
  /** The catalog product with the plan's code as SKU, or null when there is none. */
  product: { id: string; short_id: string; priceDiffers: boolean } | null
}

export function PlanPanel({
  mode,
  closeHref,
  initial,
  facts,
  create,
  update,
  remove,
  revenueAccounts = [],
  vatAccounts = [],
  books = true,
}: {
  mode: 'new' | 'edit' | null
  closeHref: string
  initial?: PlanInitial
  facts?: PlanFacts
  create: (s: FormState, f: FormData) => Promise<FormState>
  update?: (s: FormState, f: FormData) => Promise<FormState>
  remove?: (s: FormState, f: FormData) => Promise<FormState>
  revenueAccounts?: ChartAccount[]
  vatAccounts?: ChartAccount[]
  /** Whether the organization's books are open (decision 18): without them the form asks for no account. */
  books?: boolean
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  const editing = mode === 'edit' && initial && facts && update
  const lists = { revenueAccounts, vatAccounts, books }

  return (
    <SlideOver
      open={mode !== null}
      onClose={close}
      title={editing ? initial.name : 'Yeni plan'}
      footer={editing && remove ? <DeletePlan action={remove} name={initial.name} code={initial.code} live={facts.live} /> : undefined}
    >
      {editing ? (
        <div className="gb-panel-stack" key={facts.id}>
          <p className="cell-sub">{facts.meta}</p>
          <dl className="gb-plan-facts">
            <dt>Süren abonelik</dt>
            <dd>{facts.live ? <Link href="/billing">{facts.live}</Link> : 'yok'}</dd>
            <dt>Katalog ürünü</dt>
            <dd>
              {facts.product ? (
                <>
                  <Link href={`/products?edit=${facts.product.id}`}>
                    <span className="mono">{facts.product.short_id}</span>
                  </Link>
                  {facts.product.priceDiffers && <span className="gb-entry-warn"> fiyatı plandan farklı; kaydedince eşitlenir</span>}
                </>
              ) : (
                <span className="gb-entry-warn">yok; kaydedince SKU {initial.code} ile oluşturulur</span>
              )}
            </dd>
            {facts.charges.length > 0 && (
              <>
                <dt>Kullanım ücretleri</dt>
                <dd>
                  {facts.charges.map((c) => (
                    <div key={c}>{c}</div>
                  ))}
                </dd>
              </>
            )}
            {facts.limits.length > 0 && (
              <>
                <dt>Limitler</dt>
                <dd>
                  {facts.limits.map((c) => (
                    <div key={c} className="mono">
                      {c}
                    </div>
                  ))}
                </dd>
              </>
            )}
          </dl>
          {(facts.charges.length > 0 || facts.limits.length > 0) && (
            <p className="cell-sub">Kullanım ücretleri ve limitler burada değiştirilmez; kaydetmek onlara dokunmaz.</p>
          )}
          <PlanForm action={update} initial={initial} submit="Kaydet" onCancel={close} {...lists} />
        </div>
      ) : mode === 'new' ? (
        <PlanForm key="new" action={create} submit="Planı ekle" onCancel={close} {...lists} />
      ) : null}
    </SlideOver>
  )
}

/** Delete with a confirm: the billing plan goes, the catalog product stays. */
function DeletePlan({ action, name, code, live }: { action: (s: FormState, f: FormData) => Promise<FormState>; name: string; code: string; live: number }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <form
      action={run}
      className="gb-plan-delete"
      onSubmit={(e) => {
        const msg =
          `${name} planı billing-service'ten silinsin mi? Katalogdaki ürün (SKU ${code}) kalır; ` +
          `geçmiş faturalar değişmez. Buradan geri alınamaz.` +
          (live ? `\n\nBu planda ${live} süren abonelik var; önce onları başka plana taşıyın ya da bitirin, yoksa silme reddedilir.` : '')
        if (!window.confirm(msg)) e.preventDefault()
      }}
    >
      <FormError>{state.error}</FormError>
      <button className="btn danger sm" type="submit" disabled={pending}>
        {pending ? 'Siliniyor…' : 'Sil'}
      </button>
    </form>
  )
}
