'use client'

// "Dönemi kapat" on Abonelikler: billing-service raises a finalized invoice for every subscription
// (collected by invoice) whose period has ended, and moves it to the next period. The report says
// what was raised; the invoices then show on Faturalar as "defterde yok", and are posted to the
// books there. Nothing is posted from here.

import { useActionState } from 'react'
import Link from 'next/link'
import { Attention } from '@baseworks/ui'
import type { CloseState } from '@/app/billing/actions'
import { money } from '@/lib/format'

const REASON: Record<string, string> = {
  not_due: 'dönemi henüz bitmedi',
  already_closed: 'bu dönemi zaten kapanmış',
  provider_collected: 'ödeme sağlayıcısı tahsil ediyor',
  past_due: 'gecikmiş',
  incomplete: 'eksik',
  canceled: 'bitmiş',
}

export function CloseReport({ state }: { state: CloseState }) {
  if (state.error) return <Attention tone="crit">Dönem kapatılamadı: {state.error}</Attention>
  if (!state.raised) return null
  const skipped = Object.entries(state.skipped ?? {}).filter(([, n]) => n > 0)
  return (
    <Attention>
      <div className="gb-close-report">
        {state.raised.length ? (
          <>
            <strong>{state.raised.length} fatura kesildi.</strong> Faturalar ekranında “defterde yok” olarak görünürler; deftere oradan işlenir.{' '}
            <Link href="/invoices">Faturalar’a git</Link>
            <ul>
              {state.raised.map((r) => (
                <li key={r.invoice_id}>
                  <Link href={`/invoices?post=${r.invoice_id}`} className="mono">
                    {r.invoice_number ?? r.invoice_id}
                  </Link>{' '}
                  {r.customer} <span className="num">{money(r.total_cents, r.currency)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <strong>Kesilecek fatura yoktu.</strong>
        )}
        {(state.zero ?? 0) > 0 && <div className="cell-sub">{state.zero} dönem tutarı 0 olduğu için faturasız kapandı.</div>}
        {skipped.length > 0 && (
          <div className="cell-sub">
            Dokunulmayan: {skipped.map(([k, n]) => `${n} abonelik ${REASON[k] ?? k}`).join(', ')}.
          </div>
        )}
      </div>
    </Attention>
  )
}

/** The button, with how many periods have ended, and the report of the last run under it. */
export function ClosePeriods({ action, due }: { action: (s: CloseState, f: FormData) => Promise<CloseState>; due: number }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <div className="gb-close">
      <form
        action={run}
        className="gb-close-form"
        onSubmit={(e) => {
          const msg =
            `Dönemi kapat: dönemi bitmiş her abonelik için (şu an ${due}) planın fiyatından bir fatura kesilir ve kesinleşir; ` +
            `abonelik bir sonraki döneme geçer. Faturalar deftere işlenmez; Faturalar ekranında “defterde yok” görünür. Devam edilsin mi?`
          if (!window.confirm(msg)) e.preventDefault()
        }}
      >
        <span className="cell-sub">
          {due ? `${due} aboneliğin dönemi bitti; faturası kesilmeyi bekliyor.` : 'Dönemi bitmiş abonelik yok.'}
        </span>
        <button className="btn" type="submit" disabled={pending}>
          {pending ? 'Kapatılıyor…' : 'Dönemi kapat'}
        </button>
      </form>
      <CloseReport key={state.at ?? 0} state={state} />
    </div>
  )
}
