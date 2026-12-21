'use client'

// One form for a new product and for editing one. The action is a server action (app/products/
// actions.ts) that checks the accounts against the chart and calls catalog-service; a refusal
// comes back as FormState.error and the values the person typed stay in the form. The accounts
// (Gelir hesabı, KDV hesabı) are one block shown only with the books open (decision 18); the KDV
// rate is always asked, an invoice needs it.

import { useActionState, useState } from 'react'
import { Field, FormError } from '@baseworks/ui'
import type { Product } from '@baseworks/catalog'
import type { FormState } from '@/app/products/actions'
import { kurus } from '@/lib/format'
import { booksOf, suggestVatAccount, VAT_RATES, type ChartAccount } from '@/lib/product-books'

export function ProductForm({
  action,
  initial,
  submit,
  onCancel,
  revenueAccounts = [],
  vatAccounts = [],
  books = true,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>
  initial?: Product
  submit: string
  onCancel: () => void
  /** Whether the organization's books are open: without them no account is asked for. */
  books?: boolean
  revenueAccounts?: ChartAccount[]
  vatAccounts?: ChartAccount[]
}) {
  const [state, run, pending] = useActionState(action, {})
  // After a refusal, what the person typed; otherwise the record (or the new-record defaults).
  const sent = state.values
  const v = (name: string, fallback: string | null | undefined) => (sent ? (sent[name] ?? '') : (fallback ?? ''))
  const stored = initial ? booksOf(initial) : null
  const price = initial?.price_cents != null ? kurus(initial.price_cents) : ''
  // A new product starts at %20, the usual rate; an existing one shows what it has.
  const rate = v('vat_rate', initial ? (stored?.vatRate != null ? String(stored.vatRate) : '') : '20')
  const vatAccount = sent ? (sent['vat_account'] ?? '') : initial ? (stored?.vatAccount ?? '') : (suggestVatAccount(vatAccounts, 20) ?? '')

  return (
    <form key={state.n ?? 0} action={run} className="gb-form">
      <FormError>{state.error}</FormError>

      <Field label="Ad" htmlFor="name">
        <input id="name" name="name" required defaultValue={v('name', initial?.name)} />
      </Field>

      <div className="gb-form-grid">
        <Field label="SKU" htmlFor="sku" hint="Sizin ürün kodunuz">
          <input id="sku" name="sku" className="mono" defaultValue={v('sku', initial?.sku)} />
        </Field>
        <Field label="Kategori" htmlFor="category">
          <input id="category" name="category" defaultValue={v('category', initial?.category)} />
        </Field>
      </div>

      <Field label="Açıklama" htmlFor="description">
        <textarea id="description" name="description" rows={2} defaultValue={v('description', initial?.description)} />
      </Field>

      <div className="gb-form-grid">
        <Field label="Liste fiyatı" htmlFor="price" hint="KDV hariç. 1.234,56 ya da 1234.56">
          <input id="price" name="price" inputMode="decimal" className="num" defaultValue={v('price', price)} />
        </Field>
        <Field label="Para birimi" htmlFor="currency">
          <select id="currency" name="currency" defaultValue={v('currency', initial?.currency ?? 'TRY')}>
            <option value="TRY">TL</option>
            <option value="USD">USD</option>
          </select>
        </Field>
      </div>

      {books ? (
        <div className="gb-form-books">
          <AccountField
            id="ledger_account"
            label="Gelir hesabı"
            hint="Satışın alacak kaydı bu hesaba düşer: 600.01.02.002 gibi, 6 ile başlayan bir alt hesap."
            accounts={revenueAccounts}
            initial={v('ledger_account', stored?.account)}
          />
          <VatFields accounts={vatAccounts} rate={rate} account={vatAccount} />
        </div>
      ) : (
        <VatFields accounts={[]} rate={rate} account="" withAccount={false} />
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

/** Delete with a confirm: catalog-service takes the product off the list and has no undo here. */
export function DeleteButton({ action, name }: { action: () => Promise<void>; name: string }) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`${name} katalogdan silinsin mi? Buradan geri alınamaz.`)) e.preventDefault()
      }}
    >
      <button className="btn danger sm" type="submit">
        Sil
      </button>
    </form>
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
function AccountField({
  id,
  label,
  hint,
  accounts,
  initial,
}: {
  id: string
  label: string
  hint: string
  accounts: ChartAccount[]
  initial: string
}) {
  const [value, setValue] = useState(initial)
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input id={id} name={id} list={`gb-${id}-list`} className="mono" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
      <datalist id={`gb-${id}-list`}>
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
function VatFields({ accounts, rate: rate0, account: account0, withAccount = true }: { accounts: ChartAccount[]; rate: string; account: string; withAccount?: boolean }) {
  const [rate, setRate] = useState(rate0)
  const [account, setAccount] = useState(account0)
  const [auto, setAuto] = useState(() => !account0 || account0 === suggestVatAccount(accounts, Number(rate0) || null))
  const pickRate = (r: string) => {
    setRate(r)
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
          list="gb-vat_account-list"
          className="mono"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value)
            setAuto(false)
          }}
          autoComplete="off"
        />
        <datalist id="gb-vat_account-list">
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
