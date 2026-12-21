'use client'

// Ödeme yap: "we paid NameSilo 30 USD" in one form. The person picks the supplier, the amount and
// the account the money left; the panel shows what the supplier is owed (from the page's trial
// balance) and, live, what @tallyroll/flows will post (`planSupplierPayment` in the browser): how
// much settles the payable, how much goes to advances paid, the entry's lines and the problems.
// The server action runs the same draft through `recordSupplierPayment`, which reads the payable
// again at the payment's date and has the last word.

import { useActionState, useState } from 'react'
import { Field, FormError } from '@baseworks/ui'
import { customerAccount, hasBlocking, packFor, under, type ChartAccount } from '@tallyroll/flows'
import type { ExpenseFormState } from '@/app/expenses/actions'
import { minorText, parseMinor, rateOf } from '@/app/invoices/drafts'
import { payoutPreview, type ExpenseBooks, type PayoutDraft } from '@/app/expenses/draft'
import { problemText } from '@/lib/flow-text'
import type { MovementPrefill } from '@/lib/movement-prefill'
import { money } from '@/lib/format'
import { EntryPreview, ProblemList, type ShownProblem } from './sale-preview'

const pack = packFor()
const CURRENCIES = ['TRY', 'USD', 'EUR'] as const
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: pack.timeZone })
const cur = (c: string) => (c === 'TRY' ? 'TL' : c)
const postable = (a: ChartAccount) => a.postable !== false

export function ExpensePayoutForm({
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
  // One key per draft: the entry is `payout:<key>`, so a second click finds the first payment.
  const [key] = useState(() => crypto.randomUUID())
  const { chart, functional } = books

  /** A supplier's usual currency (its payable account's, else its record's) and what it is owed in it. */
  const startFor = (id: string) => {
    const s = books.suppliers.find((x) => x.id === id)
    if (!s) return null
    const payable = customerAccount(s, pack.payablesRoot)
    const kept = payable ? chart.find((a) => a.code === payable)?.currency : null
    const currency = kept ?? (s.currency && (CURRENCIES as readonly string[]).includes(s.currency) ? s.currency : functional)
    const owed = books.owed[s.id]?.[currency] ?? 0
    return { currency, amount: owed > 0 ? minorText(owed) : '' }
  }
  const start = startFor(initialSupplier)

  const [supplier, setSupplier] = useState(start ? initialSupplier : '')
  // A bank line fixes what the bank already said: the amount, currency, date and account.
  const [currency, setCurrency] = useState(prefill?.currency ?? start?.currency ?? functional)
  const [amountText, setAmountText] = useState(prefill ? minorText(prefill.amount) : (start?.amount ?? ''))
  const [amountTouched, setAmountTouched] = useState(!!prefill)
  const [rate, setRate] = useState('')
  const [date, setDate] = useState(prefill?.date ?? today)
  const [cash, setCash] = useState(prefill?.cash_account ?? '')
  const [reference, setReference] = useState(prefill?.description ?? '')

  // Cash and bank, then the partners' accounts (331): a partner who paid out of their own pocket.
  const cashAccounts = chart.filter((a) => postable(a) && (pack.cashRoots.some((r) => under(a.code, r)) || under(a.code, pack.partnerPayablesRoot)) && (!a.currency || a.currency === currency))
  const cashAccount = cashAccounts.some((a) => a.code === cash) ? cash : (cashAccounts[0]?.code ?? '')
  const foreignPayment = currency !== functional
  const owedHere = books.owed[supplier]?.[currency] ?? 0
  const owedAll = Object.entries(books.owed[supplier] ?? {}).filter(([c, v]) => c !== currency && v > 0)

  const pickSupplier = (id: string) => {
    setSupplier(id)
    const s = startFor(id)
    if (!s) return
    if (!prefill) setCurrency(s.currency)
    if (!amountTouched) setAmountText(s.amount)
  }
  const pickCurrency = (c: string) => {
    setCurrency(c)
    if (!amountTouched) {
      const o = books.owed[supplier]?.[c] ?? 0
      setAmountText(o > 0 ? minorText(o) : '')
    }
  }

  const amount = parseMinor(amountText)
  const draft: PayoutDraft = {
    key,
    supplier,
    amount: typeof amount === 'number' ? amount : 0,
    currency,
    date,
    cash_account: cashAccount,
    ...(foreignPayment && rate.trim() ? { rate: rateOf(rate) } : {}),
    ...(reference.trim() ? { reference: reference.trim() } : {}),
    ...(prefill ? { movement: prefill.id } : {}),
  }
  const plan = supplier && typeof amount === 'number' && amount > 0 ? payoutPreview(pack, draft, books) : null
  const problems = plan?.problems ?? []
  const shown: ShownProblem[] = [
    ...(amount === null ? [{ text: 'Tutar okunamadı (örnek: 1.234,56).', blocking: true }] : []),
    ...(supplier && !books.suppliers.some((s) => s.id === supplier) ? [{ text: 'Tedarikçi bulunamadı; sayfayı yenileyin.', blocking: true }] : []),
    ...problems.map((p) => ({ text: problemText(p), blocking: p.blocking })),
  ]
  const ready = plan !== null && plan.entry.lines.length > 0 && !hasBlocking(problems)

  const suppliers = books.suppliers.filter((s) => s.roles?.includes('supplier'))
  const others = books.suppliers.filter((s) => !s.roles?.includes('supplier'))

  return (
    <form action={run} className="gb-form gb-entry gb-exp">
      <input type="hidden" name="draft" value={JSON.stringify(draft)} />
      <FormError>{state.error}</FormError>
      {state.problems && <ProblemList items={state.problems} />}

      <div className="gb-form-grid">
        <Field
          label="Tedarikçi"
          htmlFor="o-supplier"
          hint={
            supplier ? (
              <>
                Borç: <b>{money(owedHere, currency)}</b>
                {owedAll.map(([c, v]) => ` · ${money(v, c)}`).join('')}
                {foreignPayment ? ` (yalnız ${currency} satırları)` : ''}. Bugünkü mizandan; kaydederken ödeme tarihindeki bakiye okunur.
              </>
            ) : undefined
          }
        >
          <select id="o-supplier" value={supplier} onChange={(e) => pickSupplier(e.target.value)} required>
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
        <Field label="Tarih" htmlFor="o-date">
          <input id="o-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Tutar" htmlFor="o-amount" hint={!amountTouched && amountText ? 'Borcun tamamı; değiştirebilirsiniz.' : undefined}>
          <div className="gb-exp-amount">
            <input
              id="o-amount"
              className="num"
              inputMode="decimal"
              value={amountText}
              onChange={(e) => {
                setAmountText(e.target.value)
                setAmountTouched(true)
              }}
              placeholder="0,00"
            />
            <select aria-label="Para birimi" value={currency} onChange={(e) => pickCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {cur(c)}
                </option>
              ))}
            </select>
          </div>
        </Field>
        {foreignPayment ? (
          <Field label={`Kur (${cur(functional)} / ${currency})`} htmlFor="o-rate" hint="Ödeme günündeki kur. Örnek: 48,8201">
            <input id="o-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="48,8201" />
          </Field>
        ) : (
          <span />
        )}
        <Field label="Paranın çıktığı hesap" htmlFor="o-cash">
          <select id="o-cash" value={cashAccount} onChange={(e) => setCash(e.target.value)}>
            {cashAccounts.length === 0 && <option value="">{cur(currency)} tutan kasa / banka hesabı yok</option>}
            {cashAccounts.map((a) => (
              <option key={a.code} value={a.code}>
                {a.code} {a.name}
                {a.currency ? ` (${cur(a.currency)})` : ''}
                {under(a.code, pack.partnerPayablesRoot) ? ' (ortak ödedi)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Dekont no" htmlFor="o-ref" hint="İsteğe bağlı; fişin belge no’su olur.">
          <input id="o-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>

      <div className="gb-exp-preview">
        <b>Önizleme</b>
        {plan && (
          <dl className="gb-exp-totals">
            <div>
              <dt>Borçtan düşen</dt>
              <dd className="num">{money(plan.to_payable, currency)}</dd>
            </div>
            {plan.remainder > 0 && (
              <div>
                <dt className="gb-entry-warn">Verilen avansa</dt>
                <dd className="num gb-entry-warn">{money(plan.remainder, currency)}</dd>
              </div>
            )}
          </dl>
        )}
        {plan && plan.remainder > 0 && (
          <p className="gb-entry-warn">Ödeme borçtan fazla: fazlası verilen sipariş avanslarına (159) yazılır ve fiş “sonra bakılacak” diye işaretlenir.</p>
        )}
        <ProblemList items={shown} />
        {plan ? (
          <EntryPreview entry={plan.entry} open={plan.open} chart={chart} functional={functional} partial={hasBlocking(problems)} />
        ) : (
          <p className="cell-sub">Tedarikçi ve tutar girilince fiş burada görünür.</p>
        )}
      </div>

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'Kaydediliyor…' : 'Ödemeyi kaydet'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
      <p className="cell-sub">
        Kaydedince banka fişi (320 / 102) deftere işlenir. Ödeme belirli faturalarla eşleştirilmez; satıcı hesabının bakiyesinden düşer.
        Yeniden kaydederseniz aynı ödeme ikinci kez yazılmaz.
      </p>
    </form>
  )
}
