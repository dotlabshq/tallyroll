'use client'

// Yeni satış: the right-hand panel on Faturalar (?panel=new). "We sold ABC the 20 USD package" in
// one step: pick the cari and the products, and saving creates and finalizes the invoice and posts
// its entry (120 / 600 / 391) through `recordSale` (app/invoices/actions.ts).
//
// The preview is the package's own plan: `planSale` runs here, in the browser, over the chart, the
// cari and the products the page passed in, so what the panel shows is exactly what will be
// posted, problems included. The server plans again from fresh records and has the last word.
// With the organization's books not open (decision 18) the sale is its invoice alone: the preview
// shows the invoice's totals and says no entry is written; `books_off` is the normal state, not a
// warning.

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormError, SlideOver } from '@baseworks/ui'
import { hasBlocking, packFor, planSale, type ChartAccount, type CustomerLike, type Problem, type ProductLike } from '@tallyroll/flows'
import type { FlowFormState } from '@/app/invoices/actions'
import { listPriceOnBasis, minorText, saleDraft, saleInput, type SaleForm, type SaleRow } from '@/app/invoices/drafts'
import { problemText } from '@/lib/flow-text'
import { money } from '@/lib/format'
import { EntryPreview, ProblemList, type ShownProblem } from './sale-preview'

export interface SaleCustomer extends CustomerLike {
  short_id: string
}

const pack = packFor()
const CURRENCIES = ['TRY', 'USD'] as const

let seq = 0
interface Row extends SaleRow {
  /** The price came from the product's list price, so a currency change refills it. */
  auto: boolean
}
const blank = (): Row => ({ key: ++seq, product: '', description: '', quantity: '1', price: '', auto: true })
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: pack.timeZone })

/** The list price as typed text, when the product has one in this currency. */
const listPrice = (p: ProductLike | undefined, currency: string) =>
  p && typeof p.price_cents === 'number' && p.currency === currency ? minorText(p.price_cents) : ''

/**
 * A list price, filled in and not edited, on the other KDV basis than the sale's toggle (a plan's
 * product is KDV-inclusive): a warning with a one-click conversion. Never blocks.
 */
function BasisWarning({ row, product, currency, includesVat, onFix }: {
  row: Row
  product: ProductLike | undefined
  currency: string
  includesVat: boolean
  onFix: (price: string) => void
}) {
  if (!product || !row.auto || !row.price || row.price !== listPrice(product, currency)) return null
  const fix = listPriceOnBasis(product, includesVat)
  if (!fix) return null
  return (
    <ul className="gb-sale-problems">
      <li className="warn">
        {fix.listIncludesVat
          ? 'Bu ürünün liste fiyatı KDV dahil; “Fiyatlara KDV dahil” işaretli olmadığı için KDV bir kez daha eklenir.'
          : 'Bu ürünün liste fiyatı KDV hariç (ürün kaydı KDV dahil demiyor); “Fiyatlara KDV dahil” işaretliyken KDV bu fiyatın içinden ayrılır.'}{' '}
        <button type="button" className="btn ghost sm" onClick={() => onFix(minorText(fix.price))}>
          {fix.listIncludesVat ? 'KDV hariç fiyata çevir' : 'KDV dahil fiyata çevir'}: {money(fix.price, currency)}
        </button>
      </li>
    </ul>
  )
}

/** A line problem the product's own record fixes (its books), not the panel. */
const onProduct = (p: Problem) => (p.code.startsWith('product_no_') && p.code !== 'product_no_price') || p.code.startsWith('account_')

export function SalePanel({
  open,
  closeHref,
  customers,
  products,
  chart,
  functional,
  books = true,
  action,
}: {
  open: boolean
  closeHref: string
  customers: SaleCustomer[]
  products: ProductLike[]
  chart: ChartAccount[]
  functional: string
  /** Whether the organization's books are open (`booksOpen`). */
  books?: boolean
  action: (s: FlowFormState, f: FormData) => Promise<FlowFormState>
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  return (
    <SlideOver open={open} onClose={close} title="Yeni satış">
      {open ? (
        <SaleFormView customers={customers} products={products} chart={chart} functional={functional} books={books} action={action} onCancel={close} />
      ) : null}
    </SlideOver>
  )
}

function SaleFormView({
  customers,
  products,
  chart,
  functional,
  books,
  action,
  onCancel,
}: {
  customers: SaleCustomer[]
  products: ProductLike[]
  chart: ChartAccount[]
  functional: string
  books: boolean
  action: (s: FlowFormState, f: FormData) => Promise<FlowFormState>
  onCancel: () => void
}) {
  const [state, run, pending] = useActionState(action, {})
  // One key per draft: a second click on "Satışı kaydet" finds the first sale, not a copy.
  const [key] = useState(() => crypto.randomUUID())
  const [customer, setCustomer] = useState('')
  const [rows, setRows] = useState<Row[]>(() => [blank()])
  const [includesVat, setIncludesVat] = useState(false)
  const [currency, setCurrencyState] = useState(functional)
  const [rate, setRate] = useState('')
  const [date, setDate] = useState(today)
  const [due, setDue] = useState('')
  const [external, setExternal] = useState('')

  const byId = new Map(products.map((p) => [p.id, p]))
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)))
  const pick = (k: number, id: string) => {
    const p = byId.get(id)
    set(k, { product: id, description: p?.name ?? '', price: listPrice(p, currency), auto: true })
  }
  const setCurrency = (c: string) => {
    setCurrencyState(c)
    setRows((rs) => rs.map((r) => (r.auto ? { ...r, price: listPrice(byId.get(r.product), c) } : r)))
  }

  const form: SaleForm = { customer, rows, includesVat, currency, rate, date, due, external }
  const { draft, issues, rowOf } = saleDraft(form, key, functional)
  const prepared = saleInput(draft, { customers, products, chart, functional, books })
  const plan = prepared && prepared.input.lines.length && !prepared.missing.length ? planSale(pack, prepared.input) : null
  // With the books not open `books_off` is how every sale goes: not something to warn about.
  const problems = (plan?.problems ?? []).filter((p) => p.code !== 'books_off')
  const ready = !issues.length && plan !== null && !!plan.invoice && !hasBlocking(problems)

  // Problems by form row (the plan's line i is form row rowOf[i]), and the rest.
  const atRow = new Map<number, ShownProblem[]>()
  const general: ShownProblem[] = []
  for (const p of problems) {
    if (p.line === undefined) {
      general.push({ text: problemText(p), blocking: p.blocking })
      continue
    }
    const row = rowOf[p.line] ?? p.line
    const product = rows[row]?.product
    const shown: ShownProblem = {
      text: problemText({ ...p, line: undefined }),
      blocking: p.blocking,
      ...(product && onProduct(p) ? { href: `/products?edit=${encodeURIComponent(product)}` } : {}),
    }
    atRow.set(row, [...(atRow.get(row) ?? []), shown])
  }
  for (const i of issues) {
    if (i.row === undefined) general.unshift({ text: i.text, blocking: true })
    else atRow.set(i.row, [{ text: i.text, blocking: true }, ...(atRow.get(i.row) ?? [])])
  }
  if (prepared?.missing.length) general.push({ text: 'Bir ürün katalogda bulunamadı; sayfayı yenileyin.', blocking: true })

  // KDV per rate, read off the invoice's VAT lines (the pack's convention).
  const vatByRate = (plan?.invoice?.lines ?? []).flatMap((l) => {
    const r = pack.readVatLine({ description: l.description, product_id: l.product_id ?? null })
    return r === null ? [] : [{ rate: r, amount: Math.round(l.quantity * l.unit_price_cents) }]
  })
  // Without books there is no functional currency to convert to: no rate is asked.
  const foreignSale = books && currency !== functional

  return (
    <form action={run} className="gb-form gb-entry gb-sale">
      <input type="hidden" name="sale" value={JSON.stringify(draft)} />
      <FormError>{state.error}</FormError>
      {state.problems && <ProblemList items={state.problems} />}

      <div className="field">
        <label htmlFor="s-customer">Cari</label>
        <select id="s-customer" value={customer} onChange={(e) => setCustomer(e.target.value)} required>
          <option value="">Cari seçin…</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.short_id}
            </option>
          ))}
        </select>
        <small className="cell-sub">
          Listede yoksa önce <Link href="/customers?panel=new">yeni cari</Link> ekleyin.
        </small>
      </div>

      <div className="gb-form-grid">
        <div className="field">
          <label htmlFor="s-currency">Para birimi</label>
          <select id="s-currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c === 'TRY' ? 'TL' : c}
              </option>
            ))}
          </select>
        </div>
        {foreignSale && (
          <div className="field">
            <label htmlFor="s-rate">Kur ({functional === 'TRY' ? 'TL' : functional} / {currency})</label>
            <input id="s-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="48,8201" />
          </div>
        )}
        <div className="field">
          <label htmlFor="s-date">Tarih</label>
          <input id="s-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="s-due">Vade (isteğe bağlı)</label>
          <input id="s-due" type="date" value={due} min={date} onChange={(e) => setDue(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="s-ext">e-Fatura no (isteğe bağlı)</label>
          <input id="s-ext" className="mono" value={external} maxLength={64} placeholder="BSF2026000000148" onChange={(e) => setExternal(e.target.value)} />
        </div>
      </div>

      <label className="gb-entry-flag">
        <input type="checkbox" checked={includesVat} onChange={(e) => setIncludesVat(e.target.checked)} /> Fiyatlara KDV dahil
      </label>

      <div className="gb-entry-lines">
        <div className="gb-sale-row head">
          <span>Ürün / hizmet</span>
          <span className="num">Miktar</span>
          <span className="num">Birim fiyat</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className="gb-entry-block">
            <div className="gb-sale-row">
              <select value={r.product} onChange={(e) => pick(r.key, e.target.value)} aria-label="Ürün">
                <option value="">Ürün seçin…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {typeof p.price_cents === 'number' && p.currency ? ` · ${money(p.price_cents, p.currency)}` : ''}
                  </option>
                ))}
              </select>
              <input className="num" inputMode="decimal" value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} aria-label="Miktar" />
              <input
                className="num"
                inputMode="decimal"
                value={r.price}
                onChange={(e) => set(r.key, { price: e.target.value, auto: false })}
                aria-label="Birim fiyat"
                placeholder={currency === 'TRY' ? 'TL' : currency}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Satırı sil"
                disabled={rows.length <= 1}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              >
                ✕
              </button>
            </div>
            <div className="gb-entry-sub">
              <input value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} placeholder="Açıklama (faturada görünür)" aria-label="Açıklama" />
              <span />
            </div>
            <ProblemList items={atRow.get(i) ?? []} />
            <BasisWarning row={r} product={byId.get(r.product)} currency={currency} includesVat={includesVat} onFix={(price) => set(r.key, { price, auto: false })} />
          </div>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => setRows((rs) => [...rs, blank()])}>
          + Satır
        </button>
      </div>

      <div className="gb-sale-preview">
        <b>Önizleme</b>
        {plan && (
          <dl className="gb-sale-totals">
            {[
              ['Net', money(plan.totals.net, currency)] as const,
              ...(vatByRate.length ? vatByRate.map((v) => [`KDV %${v.rate}`, money(v.amount, currency)] as const) : [['KDV', money(plan.totals.vat, currency)] as const]),
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="num">{value}</dd>
              </div>
            ))}
            <div>
              <dt>Toplam</dt>
              <dd className="num">
                <strong>{money(plan.totals.gross, currency)}</strong>
                {foreignSale && plan.totals.functional_gross > 0 && (
                  <div className="cell-sub">= {money(plan.totals.functional_gross, functional)}</div>
                )}
              </dd>
            </div>
          </dl>
        )}
        <ProblemList items={general} />
        {!books ? (
          <p className="cell-sub">
            {plan ? 'Fatura kesilir; bu organizasyon defter tutmadığı için fiş yazılmaz.' : 'Cari ve en az bir ürün seçince fatura burada görünür.'}
          </p>
        ) : plan ? (
          <EntryPreview entry={plan.entry} open={plan.open} chart={chart} functional={functional} partial={hasBlocking(problems)} />
        ) : (
          <p className="cell-sub">Cari ve en az bir ürün seçince fatura ve fiş burada görünür.</p>
        )}
      </div>

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'Kaydediliyor…' : 'Satışı kaydet'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
      <p className="cell-sub">
        {books ? 'Kaydedince fatura kesilir (numaralanır) ve yevmiye fişi işlenir.' : 'Kaydedince fatura kesilir (numaralanır).'}
      </p>
    </form>
  )
}
