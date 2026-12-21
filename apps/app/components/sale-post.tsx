'use client'

// Deftere işle: an invoice that exists (raised by an agent, by billing-service, or a sale whose
// entry was never posted) gets its sale entry through `postInvoice` (app/invoices/actions.ts).
// When the invoice says all it takes, the button on the list posts it. When it does not (a line
// with no product, a product with no books, a foreign invoice with no rate, prices that may or
// may not include KDV), the panel (?post=<id>) asks for exactly that and passes it to the package
// as `overrides`. The preview is `planInvoiceEntry`, the package's own plan, run here.

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormError, SlideOver } from '@baseworks/ui'
import { invoiceNo,
  hasBlocking, packFor, planInvoiceEntry, type ChartAccount, type CustomerLike, type InvoiceLike, type ProductLike,
} from '@tallyroll/flows'
import type { FlowFormState } from '@/app/invoices/actions'
import { codeOf, postOverrides, type PostForm, type PostLine } from '@/app/invoices/drafts'
import { problemText } from '@/lib/flow-text'
import { money } from '@/lib/format'
import { EntryPreview, ProblemList, type ShownProblem } from './sale-preview'

const pack = packFor()

type Action = (s: FlowFormState, f: FormData) => Promise<FlowFormState>

/** The list's button: posts an invoice whose plan has no blocking problem; says what stopped it otherwise. */
export function PostButton({ action, postHref }: { action: Action; postHref: string }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <form action={run} className="gb-post-inline">
      <button className="btn sm" type="submit" disabled={pending}>
        {pending ? 'İşleniyor…' : 'Deftere işle'}
      </button>
      {(state.error || state.problems) && (
        <div>
          <FormError>{state.error}</FormError>
          {state.problems && <ProblemList items={state.problems} />}
          {state.problems && (
            <Link href={postHref} scroll={false}>
              Eksikleri gir
            </Link>
          )}
        </div>
      )}
    </form>
  )
}

export function PostPanel({
  open,
  closeHref,
  invoice,
  customer,
  products,
  chart,
  functional,
  action,
}: {
  open: boolean
  closeHref: string
  invoice: InvoiceLike | null
  customer: CustomerLike | null
  products: ProductLike[]
  chart: ChartAccount[]
  functional: string
  action?: Action
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  const title = invoice ? `Deftere işle: ${invoiceNo(invoice) ?? invoice.id}` : 'Deftere işle'
  return (
    <SlideOver open={open} onClose={close} title={title}>
      {!open ? null : !invoice ? (
        <p className="cell-sub">Fatura bulunamadı ya da zaten deftere işlenmiş.</p>
      ) : !customer || !action ? (
        <p className="gb-entry-warn">Faturanın carisi bulunamadı (customers-service); cari olmadan fiş kesilemez.</p>
      ) : (
        <PostFormView key={invoice.id} invoice={invoice} customer={customer} products={products} chart={chart} functional={functional} action={action} onCancel={close} />
      )}
    </SlideOver>
  )
}

function PostFormView({
  invoice,
  customer,
  products,
  chart,
  functional,
  action,
  onCancel,
}: {
  invoice: InvoiceLike
  customer: CustomerLike
  products: ProductLike[]
  chart: ChartAccount[]
  functional: string
  action: Action
  onCancel: () => void
}) {
  const [state, run, pending] = useActionState(action, {})
  const [lines, setLines] = useState<Record<number, PostLine>>({})
  const [includesVat, setIncludesVat] = useState(false)
  const [rate, setRate] = useState('')

  const base = { invoice, customer, products, chart, functional_currency: functional }
  // The lines the person gives books for: every non-VAT line the invoice alone cannot post.
  const bare = planInvoiceEntry(pack, base)
  const needs = [
    ...new Set(
      bare.problems
        .filter((p) => p.blocking && p.line !== undefined && invoice.lines[p.line] && pack.readVatLine(invoice.lines[p.line]!) === null)
        .map((p) => p.line!),
    ),
  ].sort((a, b) => a - b)

  const form: PostForm = { lines, includesVat, rate }
  const overrides = postOverrides(form, invoice.currency, functional)
  const plan = planInvoiceEntry(pack, { ...base, overrides })
  const ready = !hasBlocking(plan.problems)
  const foreignInvoice = invoice.currency !== functional
  const askVat = includesVat || [...bare.problems, ...plan.problems].some((p) => p.code === 'vat_line_missing')

  const revenue = chart.filter((a) => a.postable !== false && pack.isRevenueAccount(a.code))
  const vatAccounts = chart.filter((a) => a.postable !== false && pack.isVatAccount(a.code))
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const line = (i: number): PostLine => lines[i] ?? { account: '', vatRate: '', vatAccount: '' }
  const set = (i: number, patch: Partial<PostLine>) => setLines((ls) => ({ ...ls, [i]: { ...line(i), ...patch } }))

  const shown = (ps: typeof plan.problems): ShownProblem[] => ps.map((p) => ({ text: problemText(p), blocking: p.blocking }))

  return (
    <form action={run} className="gb-form gb-entry gb-sale">
      <input type="hidden" name="overrides" value={JSON.stringify(overrides)} />
      <datalist id="gb-revenue-accounts">
        {revenue.map((a) => (
          <option key={a.code} value={`${a.code} ${a.name}`} />
        ))}
      </datalist>
      <p className="cell-sub">
        {invoice.customer_name ?? customer.name} · {money(invoice.total_cents, invoice.currency)}
      </p>
      <FormError>{state.error}</FormError>
      {state.problems && <ProblemList items={state.problems} />}

      <div className="gb-post-lines">
        <b>Fatura satırları</b>
        <ul>
          {invoice.lines.map((l, i) => (
            <li key={i}>
              <span>
                {i + 1}. {l.description}
              </span>
              <span className="num">{money(l.amount_cents, invoice.currency)}</span>
            </li>
          ))}
        </ul>
      </div>

      {needs.map((i) => {
        const l = line(i)
        const code = codeOf(l.account)
        return (
          <fieldset key={i} className="gb-fieldset">
            <legend>
              {i + 1}. satır: {invoice.lines[i]!.description}
            </legend>
            <div className="gb-form-grid">
              <div className="field">
                <label htmlFor={`p-acc-${i}`}>Gelir hesabı</label>
                <input
                  id={`p-acc-${i}`}
                  list="gb-revenue-accounts"
                  value={l.account}
                  onChange={(e) => set(i, { account: e.target.value })}
                  placeholder="600…"
                  className="mono"
                />
                {code && <small className="cell-sub">{names.get(code) ?? 'planda yok'}</small>}
              </div>
              <div className="field">
                <label htmlFor={`p-rate-${i}`}>KDV oranı</label>
                <select
                  id={`p-rate-${i}`}
                  value={l.vatRate}
                  onChange={(e) => {
                    const r = e.target.value
                    set(i, { vatRate: r, vatAccount: r === '' || r === '0' ? '' : (pack.suggestVatAccount(chart, Number(r)) ?? '') })
                  }}
                >
                  <option value="">Seçin…</option>
                  {pack.vatRates.map((r) => (
                    <option key={r} value={String(r)}>
                      %{r}
                    </option>
                  ))}
                </select>
              </div>
              {l.vatRate !== '' && l.vatRate !== '0' && (
                <div className="field">
                  <label htmlFor={`p-vat-${i}`}>KDV hesabı</label>
                  <select id={`p-vat-${i}`} value={l.vatAccount} onChange={(e) => set(i, { vatAccount: e.target.value })}>
                    <option value="">Seçin…</option>
                    {vatAccounts.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </fieldset>
        )
      })}

      {askVat && (
        <label className="gb-entry-flag">
          <input type="checkbox" checked={includesVat} onChange={(e) => setIncludesVat(e.target.checked)} /> Faturada KDV satırı olmayan
          tutarlara KDV dahil
        </label>
      )}
      {foreignInvoice && (
        <div className="field">
          <label htmlFor="p-rate">
            Kur ({functional === 'TRY' ? 'TL' : functional} / {invoice.currency})
          </label>
          <input id="p-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="48,8201" />
        </div>
      )}

      <div className="gb-sale-preview">
        <b>Önizleme</b>
        <ProblemList items={shown(plan.problems)} />
        <EntryPreview entry={plan.entry} open={plan.open} chart={chart} functional={functional} partial={!ready} />
      </div>

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'İşleniyor…' : 'Deftere işle'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  )
}
