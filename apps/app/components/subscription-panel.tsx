'use client'

// Abonelikler's right-hand panel (@baseworks/ui SlideOver): a new subscription (?panel=new-sub),
// or one subscription (?sub=<id>) with its current period, a plan change and the way to end it.
// Every write is billing-service's (app/billing/actions.ts). tallyroll collects by invoice at
// period close, so a new subscription is always `collection: invoice`.

import { useActionState } from 'react'
import { useRouter } from 'next/navigation'
import { Field, FormError, SlideOver } from '@baseworks/ui'
import type { FormState } from '@/app/billing/actions'

export interface SubCari {
  id: string
  name: string
  short_id: string
}

export interface SubPlan {
  id: string
  code: string
  name: string
  /** The monthly price as text ("1.200,00 TL"). */
  price: string
}

/** One subscription as the panel shows it; dates and money already text. */
export interface SubView {
  id: string
  customer: string
  meta: string
  plan_id: string
  plan: string
  price: string
  status: string
  period: string
  collection: string
  /** What closing the current period would invoice ("1.200,00 TL"), when billing could say. */
  next: string | null
  /** The current period has ended and waits for "Dönemi kapat". */
  due: boolean
  /** Still running (not canceled), so it can change plan or end. */
  live: boolean
  /** A payment provider collects it: plan and end belong to the provider. */
  provider: boolean
}

type Action = (s: FormState, f: FormData) => Promise<FormState>

export function SubscriptionPanel({
  mode,
  closeHref,
  caris = [],
  plans,
  sub,
  create,
  changePlan,
  cancel,
}: {
  mode: 'new' | 'view' | null
  closeHref: string
  caris?: SubCari[]
  plans: SubPlan[]
  sub?: SubView
  create: Action
  changePlan?: Action
  cancel?: Action
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  const viewing = mode === 'view' && sub

  return (
    <SlideOver open={mode !== null} onClose={close} title={viewing ? sub.customer : 'Yeni abonelik'}>
      {viewing ? (
        <div className="gb-panel-stack" key={sub.id}>
          <p className="cell-sub">{sub.meta}</p>
          <dl className="gb-plan-facts">
            <dt>Plan</dt>
            <dd>
              {sub.plan} <span className="cell-sub">{sub.price}</span>
            </dd>
            <dt>Durum</dt>
            <dd>{sub.status}</dd>
            <dt>Bu dönem</dt>
            <dd>
              {sub.period}
              {sub.due && <div className="gb-entry-warn">Dönem bitti; “Dönemi kapat” ile faturası kesilir.</div>}
            </dd>
            {sub.next && sub.live && (
              <>
                <dt>Kapanınca faturalanacak</dt>
                <dd className="num">{sub.next}</dd>
              </>
            )}
            <dt>Tahsilat</dt>
            <dd>{sub.collection}</dd>
          </dl>
          {sub.live && !sub.provider && changePlan && (
            <ChangePlan key={`plan-${sub.plan_id}`} action={changePlan} plans={plans} current={sub.plan_id} />
          )}
          {sub.live && !sub.provider && cancel && <Cancel action={cancel} name={sub.customer} />}
          {sub.provider && <p className="cell-sub">Bu aboneliği bir ödeme sağlayıcısı tahsil ediyor; planı ve bitişi sağlayıcı üzerinden değişir.</p>}
        </div>
      ) : mode === 'new' ? (
        <NewSub key="new" action={create} caris={caris} plans={plans} onCancel={close} />
      ) : null}
    </SlideOver>
  )
}

function NewSub({ action, caris, plans, onCancel }: { action: Action; caris: SubCari[]; plans: SubPlan[]; onCancel: () => void }) {
  const [state, run, pending] = useActionState(action, {})
  const v = (k: string) => state.values?.[k] ?? ''
  return (
    <form key={state.n ?? 0} action={run} className="gb-form">
      <FormError>{state.error}</FormError>
      <input type="hidden" name="collection" value="invoice" />
      <Field label="Cari" htmlFor="customer_id" hint={caris.length ? undefined : 'Cari rehberi boş ya da okunamadı; önce Cariler’den ekleyin.'}>
        <select id="customer_id" name="customer_id" required defaultValue={v('customer_id')}>
          <option value="">Seçin</option>
          {caris.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Plan" htmlFor="plan_id" hint={plans.length ? undefined : 'Henüz plan yok; önce Planlar’dan ekleyin.'}>
        <select id="plan_id" name="plan_id" required defaultValue={v('plan_id')}>
          <option value="">Seçin</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code}) · {p.price}
            </option>
          ))}
        </select>
      </Field>
      <p className="cell-sub">
        Abonelik bugün başlar; ilk dönem bir ay sürer. Dönem bitince “Dönemi kapat” planın fiyatından fatura keser (tahsilat: fatura).
      </p>
      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={pending}>
          {pending ? 'Kaydediliyor…' : 'Aboneliği başlat'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  )
}

function ChangePlan({ action, plans, current }: { action: Action; plans: SubPlan[]; current: string }) {
  const [state, run, pending] = useActionState(action, {})
  const others = plans.filter((p) => p.id !== current)
  if (others.length === 0) return null
  return (
    <form key={state.n ?? 0} action={run} className="gb-form gb-sub-section">
      <b>Planı değiştir</b>
      <FormError>{state.error}</FormError>
      <Field label="Yeni plan" htmlFor="plan_id" hint="Hemen geçerli. Dönem kapanınca bu dönemin tamamı yeni planın fiyatından faturalanır (kıst hesap yapılmaz).">
        <select id="plan_id" name="plan_id" required defaultValue={state.values?.['plan_id'] ?? ''}>
          <option value="">Seçin</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code}) · {p.price}
            </option>
          ))}
        </select>
      </Field>
      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={pending}>
          {pending ? 'Değiştiriliyor…' : 'Planı değiştir'}
        </button>
      </div>
    </form>
  )
}

/**
 * End it now: billing-service has no "at period end" for an invoice-collected subscription, and an
 * ended subscription's current period is never invoiced; hence the option to invoice it first.
 */
function Cancel({ action, name }: { action: Action; name: string }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <form
      key={state.n ?? 0}
      action={run}
      className="gb-form gb-sub-section"
      onSubmit={(e) => {
        const billFirst = (e.currentTarget.elements.namedItem('bill_first') as HTMLInputElement | null)?.checked
        const msg = billFirst
          ? `${name} aboneliği için önce bu dönemin faturası (tam ay) kesilsin, sonra abonelik hemen bitsin mi? Geri alınamaz.`
          : `${name} aboneliği hemen bitsin mi? İçinde bulunulan dönem faturalanmaz. Geri alınamaz.`
        if (!window.confirm(msg)) e.preventDefault()
      }}
    >
      <b>Aboneliği bitir</b>
      <FormError>{state.error}</FormError>
      <p className="cell-sub">
        billing-service aboneliği hemen bitirir (dönem sonunda bitirme fatura ile tahsil edilen aboneliklerde yok). Bitmiş aboneliğin içinde bulunulan dönemi faturalanmaz.
      </p>
      <label className="gb-sub-check">
        <input type="checkbox" name="bill_first" defaultChecked={state.values?.['bill_first'] === 'on'} /> Önce bu dönemin faturasını kes (tam ay)
      </label>
      <Field label="Neden" htmlFor="reason" hint="İsteğe bağlı; abonelik kaydında kalır.">
        <input id="reason" name="reason" defaultValue={state.values?.['reason'] ?? ''} />
      </Field>
      <div className="gb-form-actions">
        <button className="btn danger" type="submit" disabled={pending}>
          {pending ? 'Bitiriliyor…' : 'Aboneliği bitir'}
        </button>
      </div>
    </form>
  )
}
