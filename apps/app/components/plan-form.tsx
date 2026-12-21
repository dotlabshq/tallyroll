'use client'

// One form for a new plan and for editing one (app/billing/actions.ts saves the billing plan and
// its catalog product together). The price is KDV-inclusive: billing-service invoices the plan's
// amount with no tax line, so the amount invoiced is the gross, and the journal entry splits it
// when the invoice is posted. The net and the KDV for the chosen rate show live under the field,
// worked out by @tallyroll/flows' `vatSplit`, the same function the entry uses.
//
// The account fields follow Ürün ve hizmetler's form (components/product-form.tsx): one block,
// shown only with the books open (decision 18); the KDV rate is always asked.

import { useActionState, useState } from 'react'
import { Field, FormError } from '@baseworks/ui'
import { vatSplit } from '@tallyroll/flows'
import type { FormState } from '@/app/billing/actions'
import { minorText, parseMinor } from '@/app/invoices/drafts'
import { money } from '@/lib/format'
import { suggestVatAccount, VAT_RATES, type ChartAccount, type ProductBooks } from '@/lib/product-books'

/** What an existing plan brings to the form. */
export interface PlanInitial {
  code: string
  name: string
  currency: string
  amount: number
  books: ProductBooks | null
}

export function PlanForm({
  action,
  initial,
  submit,
  onCancel,
  revenueAccounts = [],
  vatAccounts = [],
  books = true,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>
  initial?: PlanInitial
  submit: string
  onCancel: () => void
  revenueAccounts?: ChartAccount[]
  vatAccounts?: ChartAccount[]
  /** Whether the organization's books are open: without them no account is asked for. */
  books?: boolean
}) {
  const [state, run, pending] = useActionState(action, {})
  return (
    // Remounted on every refusal so the fields take the values sent back as their defaults.
    <Fields
      key={state.n ?? 0}
      state={state}
      run={run}
      pending={pending}
      initial={initial}
      submit={submit}
      onCancel={onCancel}
      revenueAccounts={revenueAccounts}
      vatAccounts={vatAccounts}
      booksOpen={books}
    />
  )
}

function Fields({
  state,
  run,
  pending,
  initial,
  submit,
  onCancel,
  revenueAccounts,
  vatAccounts,
  booksOpen,
}: {
  state: FormState
  run: (f: FormData) => void
  pending: boolean
  initial: PlanInitial | undefined
  submit: string
  onCancel: () => void
  revenueAccounts: ChartAccount[]
  vatAccounts: ChartAccount[]
  booksOpen: boolean
}) {
  const sent = state.values
  const v = (name: string, fallback: string | null | undefined) => (sent ? (sent[name] ?? '') : (fallback ?? ''))
  const books = initial?.books ?? null
  const [price, setPrice] = useState(v('price', initial ? minorText(initial.amount) : ''))
  const [currency, setCurrency] = useState(v('currency', initial?.currency ?? 'TRY'))
  // A new plan starts at %20, the usual rate; an existing one shows what its product has.
  const [rate, setRate] = useState(v('vat_rate', initial ? (books?.vatRate != null ? String(books.vatRate) : '') : '20'))
  const vatAccount0 = sent ? (sent['vat_account'] ?? '') : initial ? (books?.vatAccount ?? '') : (suggestVatAccount(vatAccounts, 20) ?? '')

  return (
    <form action={run} className="gb-form">
      <FormError>{state.error}</FormError>

      {initial ? (
        <div className="gb-plan-fixed">
          <span>
            Kod <b className="mono">{initial.code}</b>
          </span>
          <span>
            Para birimi <b>{initial.currency === 'TRY' ? 'TL' : initial.currency}</b>
          </span>
          <small className="cell-sub">Bir planın kodu ve para birimi değiştirilemez.</small>
        </div>
      ) : (
        <div className="gb-form-grid">
          <Field label="Kod" htmlFor="code" hint="Küçük harf, rakam, tire. Ürünün SKU'su da bu olur.">
            <input
              id="code"
              name="code"
              className="mono"
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              maxLength={40}
              autoComplete="off"
              defaultValue={v('code', '')}
            />
          </Field>
          <Field label="Para birimi" htmlFor="currency">
            <select id="currency" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="TRY">TL</option>
              <option value="USD">USD</option>
            </select>
          </Field>
        </div>
      )}

      <Field label="Ad" htmlFor="name" hint="Faturada ve katalogda görünen ad">
        <input id="name" name="name" required defaultValue={v('name', initial?.name)} />
      </Field>

      <Field label="Aylık fiyat" htmlFor="price" hint={<PriceSplit price={price} rate={rate} currency={currency} books={booksOpen} />}>
        <input id="price" name="price" inputMode="decimal" className="num" required value={price} onChange={(e) => setPrice(e.target.value)} autoComplete="off" />
      </Field>

      {booksOpen ? (
        <div className="gb-form-books">
          <AccountField
            id="ledger_account"
            label="Gelir hesabı"
            hint="Faturanın net tutarı bu hesaba alacak yazılır: 600.01.02.002 gibi, 6 ile başlayan bir alt hesap."
            accounts={revenueAccounts}
            initial={v('ledger_account', books?.account)}
          />
          <VatFields accounts={vatAccounts} rate={rate} onRate={setRate} account={vatAccount0} />
        </div>
      ) : (
        <VatFields accounts={[]} rate={rate} onRate={setRate} account="" withAccount={false} />
      )}

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={pending}>
          {pending ? 'Kaydediliyor…' : submit}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  )
}

/** "KDV dahil; fişte ayrılır" and, once the price reads, the net and the KDV it splits into. */
function PriceSplit({ price, rate, currency, books }: { price: string; rate: string; currency: string; books: boolean }) {
  const amount = parseMinor(price.replace(/(TL|TRY|USD|₺|\$)$/i, ''))
  const r = rate === '' ? null : Number(rate)
  let split: string | null = null
  if (typeof amount === 'number' && Number.isSafeInteger(amount) && r !== null && Number.isInteger(r)) {
    const s = vatSplit(amount, r, true)
    split = `net ${money(s.net, currency)} + %${r} KDV ${money(s.vat, currency)}`
  }
  return (
    <>
      {books ? 'KDV dahil; fişte ayrılır.' : 'KDV dahil.'}
      {amount === null ? (
        <span className="gb-plan-split gb-entry-warn">Okunamadı. Örnek: 1.234,56 ya da 1234.56</span>
      ) : split ? (
        <span className="gb-plan-split">{split}</span>
      ) : typeof amount === 'number' && r === null ? (
        <span className="gb-plan-split">{books ? 'KDV oranı seçilmedi; tutarın tamamı gelir hesabına yazılır.' : 'KDV oranı seçilmedi; tutarın tamamı KDV\'siz sayılır.'}</span>
      ) : null}
    </>
  )
}

/** The code typed or picked, with the account's name under it or a warning when the chart lacks it. */
function AccountName({ code, accounts }: { code: string; accounts: ChartAccount[] }) {
  const c = code.trim().split(/\s+/)[0] ?? ''
  if (!c) return null
  const a = accounts.find((x) => x.code === c)
  return (
    <div className="gb-product-account">
      <span className="mono">{c}</span> {a ? a.name : <em className="gb-entry-warn">planda yok</em>}
    </div>
  )
}

/** An account code field with the chart's accounts in a datalist ("code name"); the code is sent. */
function AccountField({ id, label, hint, accounts, initial }: { id: string; label: string; hint: string; accounts: ChartAccount[]; initial: string }) {
  const [value, setValue] = useState(initial)
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input id={id} name={id} list={`gb-plan-${id}-list`} className="mono" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
      <datalist id={`gb-plan-${id}-list`}>
        {accounts.map((a) => (
          <option key={a.code} value={a.code}>
            {a.name}
          </option>
        ))}
      </datalist>
      <AccountName code={value} accounts={accounts} />
    </Field>
  )
}

/**
 * KDV oranı and KDV hesabı. When the rate changes and the account is empty or was filled in by
 * us, the suggested 391 account for the new rate goes in; an account the person typed stays.
 * `withAccount` false (no books): the rate alone.
 */
function VatFields({ accounts, rate, onRate, account: account0, withAccount = true }: { accounts: ChartAccount[]; rate: string; onRate: (r: string) => void; account: string; withAccount?: boolean }) {
  const [account, setAccount] = useState(account0)
  const [auto, setAuto] = useState(() => !account0 || account0 === suggestVatAccount(accounts, Number(rate) || null))
  const pickRate = (r: string) => {
    onRate(r)
    if (!account || auto) {
      setAccount(suggestVatAccount(accounts, r === '' ? null : Number(r)) ?? '')
      setAuto(true)
    }
  }
  return (
    <div className="gb-form-grid">
      <Field label="KDV oranı" htmlFor="vat_rate">
        <select id="vat_rate" name="vat_rate" value={rate} onChange={(e) => pickRate(e.target.value)}>
          <option value="">Seçilmedi</option>
          {VAT_RATES.map((r) => (
            <option key={r} value={String(r)}>
              %{r}
            </option>
          ))}
        </select>
      </Field>
      {withAccount ? <Field label="KDV hesabı" htmlFor="vat_account" hint="391 altında, oranın hesabı. Boş bırakılırsa orana göre seçilir.">
        <input
          id="vat_account"
          name="vat_account"
          list="gb-plan-vat_account-list"
          className="mono"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value)
            setAuto(false)
          }}
          autoComplete="off"
        />
        <datalist id="gb-plan-vat_account-list">
          {accounts.map((a) => (
            <option key={a.code} value={a.code}>
              {a.name}
            </option>
          ))}
        </datalist>
        <AccountName code={account} accounts={accounts} />
      </Field> : <span />}
    </div>
  )
}
