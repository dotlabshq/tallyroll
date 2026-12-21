'use client'

// Yeni gider: "Hetzner's invoice came, 50 USD", "rent 12.000 TL + KDV", "bank fee 35 TL" in one
// form. The person picks the supplier (or says there is none and it was paid on the spot), types
// the supplier's invoice number, the lines and their amounts; the panel shows, live, what
// @tallyroll/flows will post (`planExpense` in the browser over the chart and the cari the page
// passed in): net, KDV, gross, the reverse-charge KDV, the entry's lines and the problems. Every
// figure comes from the package; the form only turns typed text into the draft
// (app/expenses/draft.ts) that the server action runs through `recordExpense`. Choosing a supplier
// prefills the first line from what its last expense took (`expenseDefaultsOf`).

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { Field, FormError, Switch } from '@baseworks/ui'
import { customerAccount, expenseDefaultsOf, hasBlocking, packFor, under, type ChartAccount, type Problem } from '@tallyroll/flows'
import type { ExpenseFormState } from '@/app/expenses/actions'
import { expenseDraft, expensePreview, type ExpenseBooks, type ExpenseForm as Form, type ExpenseRow } from '@/app/expenses/draft'
import { problemText } from '@/lib/flow-text'
import type { MovementPrefill } from '@/lib/movement-prefill'
import { minorText } from '@/app/invoices/drafts'
import { money } from '@/lib/format'
import { EntryPreview, ProblemList, type ShownProblem } from './sale-preview'

const pack = packFor()
/** EUR too: the package takes any currency code and ledger-service keeps TRY, USD and EUR. */
const CURRENCIES = ['TRY', 'USD', 'EUR'] as const
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: pack.timeZone })
const cur = (c: string) => (c === 'TRY' ? 'TL' : c)
const postable = (a: ChartAccount) => a.postable !== false

interface Row extends ExpenseRow {
  /** The person changed this line; a supplier's defaults no longer overwrite it. */
  touched: boolean
}
let seq = 0
const blank = (): Row => ({ key: ++seq, description: '', account: '', vatRate: 20, vatAccount: '', amount: '', touched: false })

export function ExpenseForm({
  books,
  initialSupplier,
  prefill = null,
  action,
  onCancel,
}: {
  books: ExpenseBooks
  initialSupplier: string
  prefill?: MovementPrefill | null
  action: (s: ExpenseFormState, f: FormData) => Promise<ExpenseFormState>
  onCancel: () => void
}) {
  const [state, run, pending] = useActionState(action, {})
  // One key per draft: a second click, or saving again after a failure, finds the first entry.
  const [key] = useState(() => crypto.randomUUID())
  const { chart, functional } = books
  const names = new Map(chart.map((a) => [a.code, a.name]))
  const label = (code: string) => (names.has(code) ? `${code} ${names.get(code)}` : code)

  /** What choosing a supplier sets: its currency, and the first line from its last expense. */
  const defaultsFor = (id: string) => {
    const s = books.suppliers.find((x) => x.id === id)
    if (!s) return null
    const payable = customerAccount(s, pack.payablesRoot)
    const kept = payable ? chart.find((a) => a.code === payable)?.currency : null
    const currency = kept ?? (s.currency && (CURRENCIES as readonly string[]).includes(s.currency) ? s.currency : null)
    const d = expenseDefaultsOf(s)
    const remembered = !!d.account || d.vatRate !== null || d.reverseCharge !== null
    return { currency, d, remembered }
  }
  const start = defaultsFor(initialSupplier)
  const firstRow = (): Row => {
    // A bank line: what left the bank is the gross, on one line with the bank's text.
    const r = prefill ? { ...blank(), description: prefill.description, amount: minorText(prefill.amount) } : blank()
    if (!start?.remembered) return r
    return {
      ...r,
      ...(start.d.account ? { account: label(start.d.account) } : {}),
      ...(start.d.vatRate !== null ? { vatRate: start.d.vatRate } : {}),
      vatAccount: start.d.vatAccount ?? '',
    }
  }

  const [supplier, setSupplier] = useState(start ? initialSupplier : '')
  const [noSupplier, setNoSupplier] = useState(false)
  const [documentNo, setDocumentNo] = useState('')
  const [date, setDate] = useState(prefill?.date ?? today)
  const [currency, setCurrency] = useState(prefill?.currency ?? start?.currency ?? functional)
  const [currencyTouched, setCurrencyTouched] = useState(!!prefill)
  const [rate, setRate] = useState('')
  const [rows, setRows] = useState<Row[]>(() => [firstRow()])
  const [includesVat, setIncludesVat] = useState(!!prefill && start?.d.reverseCharge !== true)
  const [reverseCharge, setReverseCharge] = useState(start?.d.reverseCharge === true)
  const [paid, setPaid] = useState(!!prefill)
  const [cash, setCash] = useState(prefill?.cash_account ?? '')
  const [remembered, setRemembered] = useState(!!start?.remembered)

  const expenseAccounts = chart.filter((a) => postable(a) && pack.isExpenseAccount(a.code))
  const inputVatAccounts = chart.filter((a) => postable(a) && pack.isInputVatAccount(a.code))
  const cashAccounts = chart.filter((a) => postable(a) && pack.cashRoots.some((r) => under(a.code, r)) && (!a.currency || a.currency === currency))
  const paidFrom = cashAccounts.some((a) => a.code === cash) ? cash : (cashAccounts[0]?.code ?? '')
  const paidOn = noSupplier || paid
  const foreignExpense = currency !== functional

  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch, touched: true } : r)))

  const pickSupplier = (id: string) => {
    setSupplier(id)
    const s = defaultsFor(id)
    if (s?.currency && !currencyTouched) setCurrency(s.currency)
    const first = rows[0]
    if (!s?.remembered || !first || first.touched) {
      setRemembered(false)
      return
    }
    setRows((rs) =>
      rs.map((r, i) =>
        i === 0
          ? {
              ...r,
              ...(s.d.account ? { account: label(s.d.account) } : {}),
              ...(s.d.vatRate !== null ? { vatRate: s.d.vatRate } : {}),
              vatAccount: s.d.vatAccount ?? '',
            }
          : r,
      ),
    )
    if (s.d.reverseCharge !== null) {
      setReverseCharge(s.d.reverseCharge)
      if (s.d.reverseCharge) setIncludesVat(false)
    }
    setRemembered(true)
  }
  const toggleReverseCharge = (v: boolean) => {
    setReverseCharge(v)
    // The input-VAT account differs under reverse charge: go back to the package's suggestion.
    setRows((rs) => rs.map((r) => ({ ...r, vatAccount: '' })))
  }

  // The VAT account each line goes with: the one chosen, else the package's suggestion for the rate.
  const vatAccountOf = (r: Row) => (r.vatRate > 0 ? r.vatAccount || pack.suggestInputVatAccount(chart, r.vatRate, { reverseCharge }) || '' : '')
  const form: Form = {
    supplier, noSupplier, documentNo, date, currency, rate, includesVat, reverseCharge, paid, paidFrom,
    rows: rows.map((r) => ({ ...r, vatAccount: vatAccountOf(r) })),
  }
  const { draft, issues, rowOf } = expenseDraft(form, key, functional, prefill?.id)
  const plan = draft.lines.length && (noSupplier || supplier) ? expensePreview(pack, draft, books) : null
  const problems: Problem[] = plan?.problems ?? []
  const ready = !issues.length && plan !== null && plan.entry.lines.length > 0 && !hasBlocking(problems)

  // Problems by form row (the plan's line i is form row rowOf[i]), and the rest.
  const atRow = new Map<number, ShownProblem[]>()
  const general: ShownProblem[] = []
  for (const p of problems) {
    if (p.line === undefined) {
      general.push({ text: problemText(p), blocking: p.blocking })
      continue
    }
    const row = rowOf[p.line] ?? p.line
    atRow.set(row, [...(atRow.get(row) ?? []), { text: problemText({ ...p, line: undefined }), blocking: p.blocking }])
  }
  for (const i of issues) {
    if (i.row === undefined) general.unshift({ text: i.text, blocking: true })
    else atRow.set(i.row, [{ text: i.text, blocking: true }, ...(atRow.get(i.row) ?? [])])
  }
  if (supplier && !noSupplier && !books.suppliers.some((s) => s.id === supplier)) general.push({ text: 'Tedarikçi bulunamadı; sayfayı yenileyin.', blocking: true })

  const suppliers = books.suppliers.filter((s) => s.roles?.includes('supplier'))
  const others = books.suppliers.filter((s) => !s.roles?.includes('supplier'))

  return (
    <form action={run} className="gb-form gb-entry gb-exp">
      <input type="hidden" name="draft" value={JSON.stringify(draft)} />
      <FormError>{state.error}</FormError>
      {state.problems && <ProblemList items={state.problems} />}

      <Switch
        checked={noSupplier}
        onChange={(v) => {
          setNoSupplier(v)
          setRemembered(false)
        }}
        label="Tedarikçisiz, peşin ödendi (banka masrafı, taksi)"
      />

      <div className="gb-form-grid">
        {!noSupplier && (
          <Field
            label="Tedarikçi"
            htmlFor="e-supplier"
            hint={
              remembered ? (
                'İlk satırın hesabı, KDV oranı ve sorumlu sıfatıyla KDV seçimi bu tedarikçinin son giderinden hatırlandı.'
              ) : (
                <>
                  Listede yoksa önce <Link href="/customers?panel=new">yeni cari</Link> ekleyin.
                </>
              )
            }
          >
            <select id="e-supplier" value={supplier} onChange={(e) => pickSupplier(e.target.value)} required>
              <option value="">Seçin…</option>
              {suppliers.length > 0 && (
                <optgroup label="Tedarikçiler">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="Diğer cariler">
                  {others.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>
        )}
        <Field label="Belge no" htmlFor="e-doc" hint={noSupplier ? 'İsteğe bağlı; fişin belge no’su olur.' : 'Tedarikçinin fatura numarası; aynı fatura iki kez girilmez.'}>
          <input id="e-doc" value={documentNo} onChange={(e) => setDocumentNo(e.target.value)} placeholder="GIB2026000001234" />
        </Field>
        <Field label="Tarih" htmlFor="e-date" hint="Faturanın tarihi; fişin tarihi olur.">
          <input id="e-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Para birimi" htmlFor="e-currency">
          <select
            id="e-currency"
            value={currency}
            onChange={(e) => {
              setCurrency(e.target.value)
              setCurrencyTouched(true)
            }}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {cur(c)}
              </option>
            ))}
          </select>
        </Field>
        {foreignExpense && (
          <Field label={`Kur (${cur(functional)} / ${currency})`} htmlFor="e-rate" hint="Faturanın tarihindeki kur. Örnek: 48,8201">
            <input id="e-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="48,8201" />
          </Field>
        )}
      </div>

      <datalist id="e-expense-accounts">
        {expenseAccounts.map((a) => (
          <option key={a.code} value={`${a.code} ${a.name}`} />
        ))}
      </datalist>

      <div className="gb-entry-lines">
        <div className="gb-exp-row head">
          <span>Açıklama</span>
          <span>Gider hesabı</span>
          <span>KDV</span>
          <span className="num">Tutar ({cur(currency)})</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className="gb-entry-block">
            <div className="gb-exp-row">
              <input value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} placeholder="Sunucu kirası" aria-label="Açıklama" />
              <input
                list="e-expense-accounts"
                value={r.account}
                onChange={(e) => set(r.key, { account: e.target.value })}
                placeholder="770.01 Kira"
                aria-label="Gider hesabı"
              />
              <select value={r.vatRate} onChange={(e) => set(r.key, { vatRate: Number(e.target.value), vatAccount: '' })} aria-label="KDV oranı">
                {pack.vatRates.map((v) => (
                  <option key={v} value={v}>
                    %{v}
                  </option>
                ))}
              </select>
              <input className="num" inputMode="decimal" value={r.amount} onChange={(e) => set(r.key, { amount: e.target.value })} placeholder="0,00" aria-label="Tutar" />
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
            {r.vatRate > 0 && (
              <div className="gb-exp-sub">
                <span className="cell-sub">İndirilecek KDV hesabı</span>
                <select value={vatAccountOf(r)} onChange={(e) => set(r.key, { vatAccount: e.target.value })} aria-label="KDV hesabı">
                  <option value="">Seçin…</option>
                  {inputVatAccounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <ProblemList items={atRow.get(i) ?? []} />
          </div>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => setRows((rs) => [...rs, blank()])}>
          + Satır
        </button>
      </div>

      <div className="gb-exp-flags">
        <Switch checked={includesVat} onChange={setIncludesVat} disabled={reverseCharge} label="Fiyatlara KDV dahil" />
        {reverseCharge && <small className="cell-sub">Sorumlu sıfatıyla KDV’de tedarikçinin tutarı KDV içermez; bu seçenek kapalı.</small>}
        <Switch checked={reverseCharge} onChange={toggleReverseCharge} disabled={includesVat} label="Yurtdışı hizmet: sorumlu sıfatıyla KDV (KDV-2)" />
        {includesVat ? (
          <small className="cell-sub">KDV dahil fiyatla birlikte seçilemez: yurtdışından alınan hizmetin faturasında KDV yoktur.</small>
        ) : (
          <small className="cell-sub">Hetzner, NameSilo gibi yurtdışı hizmetler: tedarikçiye net tutar borçlanılır, KDV’yi siz beyan edip indirirsiniz.</small>
        )}
        <Switch checked={paidOn} onChange={setPaid} disabled={noSupplier} label="Peşin ödendi" />
      </div>
      {paidOn && (
        <Field label="Nereden ödendi" htmlFor="e-cash">
          <select id="e-cash" value={paidFrom} onChange={(e) => setCash(e.target.value)}>
            {cashAccounts.length === 0 && <option value="">{cur(currency)} tutan kasa / banka hesabı yok</option>}
            {cashAccounts.map((a) => (
              <option key={a.code} value={a.code}>
                {a.code} {a.name}
                {a.currency ? ` (${cur(a.currency)})` : ''}
              </option>
            ))}
          </select>
        </Field>
      )}

      <div className="gb-exp-preview">
        <b>Önizleme</b>
        {plan && (
          <dl className="gb-exp-totals">
            <div>
              <dt>Net</dt>
              <dd className="num">{money(plan.totals.net, currency)}</dd>
            </div>
            <div>
              <dt>KDV</dt>
              <dd className="num">{money(plan.totals.vat, currency)}</dd>
            </div>
            <div>
              <dt>{paidOn ? 'Ödenen' : 'Tedarikçiye borç'}</dt>
              <dd className="num">
                <strong>{money(plan.totals.gross, currency)}</strong>
                {foreignExpense && plan.totals.functional_gross > 0 && <div className="cell-sub">= {money(plan.totals.functional_gross, functional)}</div>}
              </dd>
            </div>
            {reverseCharge && (
              <div>
                <dt>Sorumlu sıfatıyla KDV</dt>
                <dd className="num">{money(plan.totals.reverse_charge_vat, functional)}</dd>
              </div>
            )}
          </dl>
        )}
        <ProblemList items={general} />
        {plan ? (
          <EntryPreview entry={plan.entry} open={plan.open} chart={chart} functional={functional} partial={hasBlocking(problems)} />
        ) : (
          <p className="cell-sub">Tedarikçi ve en az bir satırın tutarı girilince fiş burada görünür.</p>
        )}
      </div>

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'Kaydediliyor…' : 'Gideri kaydet'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
      <p className="cell-sub">
        Kaydedince fiş deftere işlenir{noSupplier ? '' : ', tedarikçinin hesabı yoksa açılıp cariye bağlanır ve bu giderin hesabı ile KDV oranı bir sonraki için hatırlanır'}.
        Stopajlı bir gider (kira ödenen kişi, serbest meslek) burada girilmez; <Link href="/ledger/entries">Fişler</Link>’den elle girin.
      </p>
    </form>
  )
}
