'use client'

// Yeni tahsilat: "ABC paid 500 TL" in one form. The person picks the cari, the amount and the
// account the money came into; the panel shows, live, what @tallyroll/flows will do with it
// (`planPayment` in the browser): which invoices it settles, what goes to advances, and the
// entry as it will be posted. "Faturası yok, şimdi kes" adds the sale (`planSale`): invoice,
// sale entry, and the payment against it. Every figure on this screen comes from the package;
// the form only turns typed text into the draft (app/payments/draft.ts) that the server action
// runs through the same package. With the organization's books not open (`books.books` false,
// decision 18) the payment is charged and recorded on its invoices only: no cash account, no rate,
// no revenue or KDV account on a free sale line, no entry tables, and `books_off` is not a warning.

import { useActionState, useEffect, useMemo, useState } from 'react'
import type { MovementPrefill } from '@/lib/movement-prefill'
import { Field, FormError, Switch } from '@baseworks/ui'
import { invoiceNo, packFor, under, type ChartAccount, type CustomerLike, type InvoiceLike, type JournalLine, type Problem, type ProductLike } from '@tallyroll/flows'
import type { PaymentFormState } from '@/app/payments/actions'
import { NEW_INVOICE, minorOf, preview, quantityOf, rateOf, typed, type Books, type DraftSaleLine, type PaymentDraft } from '@/app/payments/draft'
import { blocking, problemText, warnings } from '@/lib/flow-text'
import { money, trTime } from '@/lib/format'

export type PaymentCustomer = CustomerLike & { currency?: string | null }

export interface PaymentBooks extends Books {
  customers: PaymentCustomer[]
}

export interface PaymentInitial {
  customer?: string
  /** A bank line to explain (Yeşil şerit's question slip): the form starts from it and saving matches it to the entry. */
  movement?: MovementPrefill
  /** Open the panel to settle this invoice (its cari, currency and balance). */
  invoice?: string
}

const CURRENCIES = ['TRY', 'USD'] as const
const pack = packFor()
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: pack.timeZone })
const tl = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const show = (minor: number) => tl.format(minor / 100)
const cur = (c: string) => (c === 'TRY' ? 'TL' : c)
const balanceOf = (i: InvoiceLike) => i.total_cents - i.amount_paid_cents
const oldestFirst = (a: InvoiceLike, b: InvoiceLike) => (a.issued_at ?? 0) - (b.issued_at ?? 0) || (a.number ?? 0) - (b.number ?? 0)

export function PaymentForm({
  books,
  initial,
  action,
  onCancel,
}: {
  books: PaymentBooks
  initial: PaymentInitial
  action: (s: PaymentFormState, f: FormData) => Promise<PaymentFormState>
  onCancel: () => void
}) {
  const [state, run, pending] = useActionState(action, {})
  // One key per draft: a second click, or saving again after a half-finished run, completes the
  // same sale and payment instead of recording them twice.
  const [key] = useState(() => crypto.randomUUID())

  const start = useMemo(() => {
    const inv = initial.invoice ? Object.values(books.open).flat().find((i) => i.id === initial.invoice) : undefined
    const mv = initial.movement
    const customer = inv?.customer_id ?? initial.customer ?? mv?.cari ?? ''
    const c = books.customers.find((x) => x.id === customer)
    return {
      customer,
      // A bank line fixes what the bank already said: the amount and its currency.
      currency: mv?.currency ?? inv?.currency ?? (c?.currency && (CURRENCIES as readonly string[]).includes(c.currency) ? c.currency : 'TRY'),
      amount: mv ? typed(mv.amount) : inv ? typed(balanceOf(inv)) : '',
      picked: inv ? [inv.id] : [],
    }
  }, [books, initial])

  const [customer, setCustomer] = useState(start.customer)
  const [currency, setCurrency] = useState(start.currency)
  const [amountText, setAmountText] = useState(start.amount)
  const [amountTouched, setAmountTouched] = useState(start.amount !== '')
  const [rateText, setRateText] = useState('')
  const [date, setDate] = useState(initial.movement?.date ?? today)
  const [cash, setCash] = useState(initial.movement?.cash_account ?? '')
  const [reference, setReference] = useState(initial.movement?.description ?? '')
  const [manual, setManual] = useState(start.picked.length > 0)
  const [picked, setPicked] = useState<string[]>(start.picked)
  // null: the default, which is "make the invoice now" when the cari has nothing open.
  const [saleMode, setSaleMode] = useState<boolean | null>(start.picked.length ? false : null)
  const [lineKind, setLineKind] = useState<'product' | 'free'>(books.products.length ? 'product' : 'free')
  const [product, setProduct] = useState('')
  const [description, setDescription] = useState('')
  const [revenue, setRevenue] = useState('')
  const [vatRate, setVatRate] = useState<number>(20)
  const [vatAccount, setVatAccount] = useState('')
  const [qtyText, setQtyText] = useState('1')
  const [unitText, setUnitText] = useState('')
  const [includesVat, setIncludesVat] = useState(false)
  // Invoices a sale raised here whose payment then did not go through (until the page reloads them).
  const [raised, setRaised] = useState<InvoiceLike[]>([])

  // The sale went through and the payment did not: from now on this draft pays that invoice.
  useEffect(() => {
    const inv = state.invoice
    if (!inv) return
    setRaised((rs) => [...rs.filter((r) => r.id !== inv.id), { ...inv, status: 'finalized', lines: [] }])
    setSaleMode(false)
    setManual(true)
    setPicked([inv.id])
    // An amount the person typed stays; one that followed the sale becomes the invoice's total.
    if (!amountTouched) setAmountText(typed(inv.total_cents))
    setAmountTouched(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer from the server
  }, [state.invoice])

  const booksOn = books.books !== false
  const chartNames = useMemo(() => new Map(books.chart.map((a) => [a.code, a.name])), [books.chart])
  const postable = (a: ChartAccount) => a.postable !== false
  const cashAccounts = books.chart.filter((a) => postable(a) && pack.cashRoots.some((r) => under(a.code, r)) && (!a.currency || a.currency === currency))
  const cashAccount = cashAccounts.some((a) => a.code === cash) ? cash : (cashAccounts[0]?.code ?? '')
  const revenueAccounts = books.chart.filter((a) => postable(a) && pack.isRevenueAccount(a.code))
  const vatAccounts = books.chart.filter((a) => postable(a) && pack.isVatAccount(a.code))
  const vatAccountUsed = vatRate > 0 ? vatAccount || pack.suggestVatAccount(books.chart, vatRate) || '' : ''

  const open = [...(books.open[customer] ?? []), ...raised.filter((r) => r.customer_id === customer && !(books.open[customer] ?? []).some((i) => i.id === r.id))]
    .filter((i) => i.currency === currency && balanceOf(i) > 0)
    .sort(oldestFirst)
  const saleOn = saleMode ?? open.length === 0
  const ids = manual ? open.filter((i) => picked.includes(i.id)).map((i) => i.id) : []
  // Without books there is no functional currency to convert to: no rate is asked.
  const foreign = booksOn && currency !== books.functional
  const chosenProduct: ProductLike | undefined = books.products.find((p) => p.id === product)

  const saleLine: DraftSaleLine =
    lineKind === 'product'
      ? {
          product,
          quantity: quantityOf(qtyText),
          ...(unitText.trim() ? { unit_price: minorOf(unitText) } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
        }
      : {
          description: description.trim(),
          vat_rate: vatRate,
          quantity: quantityOf(qtyText),
          unit_price: minorOf(unitText),
          ...(booksOn ? { account: revenue } : {}),
          ...(booksOn && vatAccountUsed ? { vat_account: vatAccountUsed } : {}),
        }

  const typedAmount = minorOf(amountText)
  const draftWith = (amount: number): PaymentDraft => ({
    key,
    customer,
    amount,
    currency,
    date,
    ...(booksOn ? { cash_account: cashAccount } : {}),
    ...(foreign && rateText.trim() ? { rate: rateOf(rateText) } : {}),
    ...(reference.trim() ? { reference: reference.trim() } : {}),
    ...(saleOn ? { sale: { lines: [saleLine], price_includes_vat: includesVat } } : ids.length ? { invoice_ids: ids } : {}),
    ...(initial.movement ? { movement: initial.movement.id } : {}),
  })
  // The amount follows the sale's gross until the person types one.
  const follows = saleOn && !amountTouched
  const first = customer ? preview(pack, draftWith(follows ? 0 : typedAmount), books) : null
  const amount = follows ? (first?.sale?.totals.gross ?? 0) : typedAmount
  const plan = customer ? (follows ? preview(pack, draftWith(amount), books) : first) : null
  const draft = draftWith(amount)

  // While the amount follows an unfinished sale, "the amount must be above zero" is noise.
  // Nor is `books_off` news: with the books not open it is how every payment goes.
  const problems: Problem[] = [...(plan?.sale?.problems ?? []), ...(plan?.payment?.problems ?? [])].filter(
    (p) => !(follows && p.code === 'bad_amount') && p.code !== 'books_off',
  )
  // A sale-and-pay draft runs both: a problem both plans report (a bad rate) is shown once.
  const seen = new Set<string>()
  const shown = problems.filter((p) => {
    const k = `${p.code}|${p.account ?? ''}|${p.line ?? ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const blocked = blocking(shown)
  const warned = warnings(shown)
  const noneTicked = !saleOn && manual && ids.length === 0
  const ready = !!customer && !!plan?.payment && !plan.missing && amount > 0 && blocked.length === 0 && !noneTicked && (!saleOn || !!plan.sale?.invoice)

  const opened = new Map([...(plan?.sale?.open ?? []), ...(plan?.payment?.open ?? [])].map((a) => [a.code, a.name]))
  const nameOf = (code: string) => chartNames.get(code) ?? opened.get(code) ?? ''

  const pickCustomer = (id: string) => {
    setCustomer(id)
    setManual(false)
    setPicked([])
    setSaleMode(null)
    const c = books.customers.find((x) => x.id === id)
    if (!initial.movement && c?.currency && (CURRENCIES as readonly string[]).includes(c.currency)) setCurrency(c.currency)
  }

  return (
    <form action={run} className="gb-form gb-entry gb-pay">
      <input type="hidden" name="draft" value={JSON.stringify(draft)} />
      <FormError>{state.error}</FormError>
      {state.problems && state.problems.length > 0 && (
        <ul className="gb-pay-problems crit">
          {state.problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}

      <div className="gb-form-grid">
        <Field label="Cari" htmlFor="p-customer">
          <select id="p-customer" value={customer} onChange={(e) => pickCustomer(e.target.value)} required>
            <option value="">Seçin…</option>
            {books.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tarih" htmlFor="p-date">
          <input id="p-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Tutar" htmlFor="p-amount" hint={follows && amount > 0 ? 'Satışın KDV dahil toplamı; değiştirebilirsiniz.' : undefined}>
          <div className="gb-pay-amount">
            <input
              id="p-amount"
              className="num"
              inputMode="decimal"
              value={follows ? (amount ? typed(amount) : '') : amountText}
              onChange={(e) => {
                setAmountText(e.target.value)
                setAmountTouched(true)
              }}
              placeholder="0,00"
            />
            <select aria-label="Para birimi" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {cur(c)}
                </option>
              ))}
            </select>
          </div>
        </Field>
        {foreign ? (
          <Field label={`Kur (${cur(books.functional)} / ${currency})`} htmlFor="p-rate" hint="Örnek: 48,8201">
            <input id="p-rate" inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value)} placeholder="48,8201" />
          </Field>
        ) : (
          <span />
        )}
        {booksOn && (
          <Field label="Paranın geldiği hesap" htmlFor="p-cash">
            <select id="p-cash" value={cashAccount} onChange={(e) => setCash(e.target.value)}>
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
        <Field label="Dekont no" htmlFor="p-ref" hint={booksOn ? "İsteğe bağlı; fişin belge no'su olur." : 'İsteğe bağlı; ödemenin referansı olur.'}>
          <input id="p-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>

      {customer && (
        <section className="gb-pay-section">
          <div className="gb-pay-head">
            <b>{saleOn ? 'Yeni fatura' : 'Açık faturalar'}</b>
            <Switch checked={saleOn} onChange={(v) => setSaleMode(v)} label="Faturası yok, şimdi kes" />
          </div>

          {!saleOn &&
            (open.length === 0 ? (
              <p className="cell-sub">
                Bu carinin {cur(currency)} cinsinden açık faturası yok.{' '}
                {booksOn ? 'Tutar alınan avansa yazılır; faturası yoksa “şimdi kes”i açın.' : 'Defter kapalıyken avans yazılamaz; faturası yoksa “şimdi kes”i açın.'}
              </p>
            ) : (
              <>
                <div className="gb-checks">
                  <label>
                    <input type="radio" checked={!manual} onChange={() => setManual(false)} /> En eskiden başlayarak kapat
                  </label>
                  <label>
                    <input type="radio" checked={manual} onChange={() => setManual(true)} /> Kapatılacak faturaları seç
                  </label>
                </div>
                <ul className="gb-pay-invoices">
                  {open.map((i) => {
                    const a = plan?.payment?.allocations.find((x) => x.invoice_id === i.id)
                    return (
                      <li key={i.id}>
                        {manual ? (
                          <input
                            type="checkbox"
                            aria-label={`Fatura ${invoiceNo(i) ?? i.id}`}
                            checked={picked.includes(i.id)}
                            onChange={(e) => setPicked((ps) => (e.target.checked ? [...ps, i.id] : ps.filter((x) => x !== i.id)))}
                          />
                        ) : (
                          <span />
                        )}
                        <span className="mono">#{invoiceNo(i) ?? '—'}</span>
                        <span className="cell-sub">{trTime(i.issued_at)}</span>
                        <span className="num">{money(balanceOf(i), i.currency)}</span>
                        <span className={`num ${a ? (a.settles ? 'gb-entry-ok' : 'gb-entry-warn') : 'cell-sub'}`}>
                          {a ? `${show(a.amount)}${a.settles ? ' kapanır' : ' kısmi'}` : '—'}
                        </span>
                      </li>
                    )
                  })}
                </ul>
                {noneTicked && <p className="gb-entry-warn">En az bir fatura seçin ya da en eskiden başlayarak kapatın.</p>}
              </>
            ))}

          {saleOn && (
            <div className="gb-pay-sale">
              <div className="gb-checks">
                <label>
                  <input type="radio" checked={lineKind === 'product'} onChange={() => setLineKind('product')} disabled={!books.products.length} /> Üründen
                </label>
                <label>
                  <input type="radio" checked={lineKind === 'free'} onChange={() => setLineKind('free')} /> Serbest açıklama
                </label>
              </div>
              <div className="gb-form-grid">
                {lineKind === 'product' ? (
                  <Field label="Ürün" htmlFor="p-product">
                    <select id="p-product" value={product} onChange={(e) => setProduct(e.target.value)}>
                      <option value="">Seçin…</option>
                      {books.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.price_cents != null && p.currency ? ` · ${money(p.price_cents, p.currency)}` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : !booksOn ? null : (
                  <Field label="Gelir hesabı" htmlFor="p-revenue">
                    <select id="p-revenue" value={revenue} onChange={(e) => setRevenue(e.target.value)}>
                      <option value="">Seçin…</option>
                      {revenueAccounts.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} {a.name}
                          {a.currency ? ` (${cur(a.currency)})` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Açıklama" htmlFor="p-desc" hint={lineKind === 'product' ? 'Boş bırakılırsa ürünün adı.' : undefined}>
                  <input id="p-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={chosenProduct?.name ?? 'Sunucu hizmeti'} />
                </Field>
                {lineKind === 'free' && (
                  <>
                    <Field label="KDV oranı" htmlFor="p-vat">
                      <select id="p-vat" value={vatRate} onChange={(e) => { setVatRate(Number(e.target.value)); setVatAccount('') }}>
                        {pack.vatRates.map((r) => (
                          <option key={r} value={r}>
                            %{r}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {booksOn && (
                      <Field label="KDV hesabı" htmlFor="p-vat-account">
                        <select id="p-vat-account" value={vatAccountUsed} onChange={(e) => setVatAccount(e.target.value)} disabled={vatRate === 0}>
                          <option value="">{vatRate === 0 ? 'KDV yok' : 'Seçin…'}</option>
                          {vatAccounts.map((a) => (
                            <option key={a.code} value={a.code}>
                              {a.code} {a.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                  </>
                )}
                <Field label="Miktar" htmlFor="p-qty">
                  <input id="p-qty" className="num" inputMode="decimal" value={qtyText} onChange={(e) => setQtyText(e.target.value)} />
                </Field>
                <Field
                  label={`Birim fiyat (${cur(currency)})`}
                  htmlFor="p-unit"
                  hint={lineKind === 'product' && chosenProduct?.price_cents != null && chosenProduct.currency === currency ? 'Boş bırakılırsa liste fiyatı.' : undefined}
                >
                  <input
                    id="p-unit"
                    className="num"
                    inputMode="decimal"
                    value={unitText}
                    onChange={(e) => setUnitText(e.target.value)}
                    placeholder={lineKind === 'product' && chosenProduct?.price_cents != null && chosenProduct.currency === currency ? typed(chosenProduct.price_cents) : '0,00'}
                  />
                </Field>
              </div>
              <Switch checked={includesVat} onChange={setIncludesVat} label="Fiyata KDV dahil" />
              {plan?.sale && (
                <div className="gb-pay-totals">
                  <span>
                    Net <b className="num">{money(plan.sale.totals.net, currency)}</b>
                  </span>
                  <span>
                    KDV <b className="num">{money(plan.sale.totals.vat, currency)}</b>
                  </span>
                  <span>
                    Toplam <b className="num">{money(plan.sale.totals.gross, currency)}</b>
                  </span>
                </div>
              )}
              {plan?.sale && !booksOn && <p className="cell-sub">Fatura kesilir; bu organizasyon defter tutmadığı için fiş yazılmaz.</p>}
              {plan?.sale && booksOn && plan.sale.entry.lines.length > 0 && <Lines title="Satış fişi" lines={plan.sale.entry.lines} nameOf={nameOf} functional={books.functional} />}
            </div>
          )}
        </section>
      )}

      {plan?.payment && amount > 0 && (
        <section className="gb-pay-section">
          <b>Tahsilat</b>
          {plan.payment.allocations.length > 0 && (
            <ul className="gb-pay-alloc">
              {plan.payment.allocations.map((a) => (
                <li key={a.invoice_id}>
                  <span>{a.invoice_id === NEW_INVOICE ? 'Kesilecek fatura' : `Fatura #${a.invoice_number ?? a.invoice_id}`}</span>
                  <span className="num">{money(a.amount, currency)}</span>
                  <span className={a.settles ? 'gb-entry-ok' : 'gb-entry-warn'}>{a.settles ? 'kapanır' : 'kısmen ödenir'}</span>
                </li>
              ))}
            </ul>
          )}
          {booksOn && plan.payment.remainder > 0 && (
            <p className="gb-entry-warn">
              {money(plan.payment.remainder, currency)} hiçbir faturayı kapatmıyor: alınan avansa yazılır, fiş “sonra bakılacak” diye işaretlenir.
            </p>
          )}
          {!booksOn && <p className="cell-sub">Tahsilat faturalara işlenir; bu organizasyon defter tutmadığı için fiş yazılmaz.</p>}
          {booksOn && plan.payment.entry.lines.length > 0 && <Lines title="Banka fişi" lines={plan.payment.entry.lines} nameOf={nameOf} functional={books.functional} />}
        </section>
      )}

      {plan?.missing === 'product' && <p className="gb-entry-warn">Ürün seçin.</p>}
      {(blocked.length > 0 || warned.length > 0) && (
        <ul className="gb-pay-problems">
          {blocked.map((p, i) => (
            <li key={`b${i}`} className="crit">
              {problemText(p)}
            </li>
          ))}
          {warned.map((p, i) => (
            <li key={`w${i}`} className="warn">
              {problemText(p)}
            </li>
          ))}
        </ul>
      )}

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'Kaydediliyor…' : saleOn ? 'Faturayı kes, tahsilatı kaydet' : 'Tahsilatı kaydet'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
      <p className="cell-sub">
        {booksOn
          ? saleOn
            ? 'Kaydedince fatura kesilir ve satış fişi girilir, sonra tahsilat bu faturaya işlenir ve banka fişi girilir.'
            : 'Kaydedince ödeme pay-service’e yazılır, faturalara işlenir ve banka fişi girilir.'
          : saleOn
            ? 'Kaydedince fatura kesilir, sonra tahsilat bu faturaya işlenir.'
            : 'Kaydedince ödeme pay-service’e yazılır ve faturalara işlenir.'}{' '}
        Yarım kalırsa yeniden kaydedin: kalan kısım tamamlanır, hiçbir şey iki kez yazılmaz.
      </p>
    </form>
  )
}

/** An entry as it will be posted: code, name, debit, credit (functional), foreign amount and rate. */
function Lines({ title, lines, nameOf, functional }: { title: string; lines: JournalLine[]; nameOf: (code: string) => string; functional: string }) {
  const debit = lines.reduce((s, l) => s + l.debit, 0)
  const credit = lines.reduce((s, l) => s + l.credit, 0)
  return (
    <div className="gb-entry-lines gb-pay-lines">
      <div className="gb-entry-row head">
        <span>{title}</span>
        <span className="num">Borç</span>
        <span className="num">Alacak</span>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="gb-entry-row">
          <span>
            <span className="mono">{l.account}</span> {nameOf(l.account)}
            {l.memo ? <span className="cell-sub"> · {l.memo === `#${NEW_INVOICE}` ? 'kesilecek fatura' : l.memo}</span> : null}
            {l.currency && l.currency !== functional && l.amount != null && l.rate ? (
              <span className="cell-sub">
                {' '}
                · {money(l.amount, l.currency)} × {l.rate.replace('.', ',')}
              </span>
            ) : null}
          </span>
          <span className="num">{l.debit ? show(l.debit) : ''}</span>
          <span className="num">{l.credit ? show(l.credit) : ''}</span>
        </div>
      ))}
      <div className="gb-entry-row totals">
        <span>Toplam ({cur(functional)})</span>
        <span className="num">{show(debit)}</span>
        <span className="num">{show(credit)}</span>
      </div>
    </div>
  )
}
