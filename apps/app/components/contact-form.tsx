'use client'

// One form for a new cari and for editing one. The action is a server action (app/customers/
// actions.ts) that calls customers-service; a refusal comes back as FormState.error and the
// values the person typed stay in the form.

import { useActionState, useState } from 'react'
import { Field, FormError } from '@baseworks/ui'
import type { Customer } from '@baseworks/customers'
import type { FormState } from '@/app/customers/actions'
import { accountsOf, nameKey } from '@/lib/cari'

/** A cari sub-account in the chart (120.01.01.007 İstanbul Hisar …). */
export interface CariAccount {
  code: string
  name: string
}

const ROLES = [
  ['customer', 'Müşteri'],
  ['supplier', 'Tedarikçi'],
  ['employee', 'Çalışan'],
  ['partner', 'İş ortağı'],
] as const

export function ContactForm({
  action,
  initial,
  submit,
  onCancel,
  accounts = [],
  books = true,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>
  initial?: Customer
  submit: string
  onCancel: () => void
  accounts?: CariAccount[]
  /** Whether the organization's books are open: without them there is no "Cari hesapları" (decision 18). */
  books?: boolean
}) {
  const [state, run, pending] = useActionState(action, {})
  const a = initial?.address ?? {}
  const roles: readonly string[] = initial?.roles ?? ['customer']
  // After a refusal, what the person typed; otherwise the record (or the new-record defaults).
  const sent = state.values
  const v = (name: string, fallback: string | null | undefined) => (sent ? (sent[name] ?? '') : (fallback ?? ''))
  const checked = (k: string) => (sent ? sent[`role_${k}`] === 'on' : roles.includes(k))
  const locked = new Set(initial?.locked_fields ?? [])
  const lock = (f: string) => (locked.has(f as never) ? ' 🔒' : '')

  return (
    <form key={state.n ?? 0} action={run} className="gb-form">
      <FormError>{state.error}</FormError>

      <div className="gb-form-grid">
        <Field label="Tür" htmlFor="kind">
          <select id="kind" name="kind" defaultValue={v('kind', initial?.kind ?? 'company')}>
            <option value="company">Şirket</option>
            <option value="person">Kişi</option>
          </select>
        </Field>
        <Field label={`Ad / unvan${lock('name')}`} htmlFor="name">
          <input id="name" name="name" required defaultValue={v('name', initial?.name)} />
        </Field>
      </div>

      <Field label="Rol" hint="Bir cari birden çok rol taşıyabilir.">
        <div className="gb-checks">
          {ROLES.map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" name={`role_${k}`} defaultChecked={checked(k)} /> {label}
            </label>
          ))}
        </div>
      </Field>

      <div className="gb-form-grid">
        <Field label={`Vergi no${lock('tax_id')}`} htmlFor="tax_id" hint="VKN (10 hane) ya da TCKN (11 hane)">
          <input id="tax_id" name="tax_id" inputMode="numeric" defaultValue={v('tax_id', initial?.tax_id)} />
        </Field>
        <Field label={`Para birimi${lock('currency')}`} htmlFor="currency">
          <select id="currency" name="currency" defaultValue={v('currency', initial?.currency ?? 'TRY')}>
            <option value="TRY">TL</option>
            <option value="USD">USD</option>
          </select>
        </Field>
        <Field label={`E-posta${lock('email')}`} htmlFor="email">
          <input id="email" name="email" type="email" defaultValue={v('email', initial?.email)} />
        </Field>
        <Field label={`Telefon${lock('phone')}`} htmlFor="phone">
          <input id="phone" name="phone" type="tel" defaultValue={v('phone', initial?.phone)} />
        </Field>
        <Field label={`Web sitesi${lock('website')}`} htmlFor="website">
          <input id="website" name="website" defaultValue={v('website', initial?.website)} />
        </Field>
      </div>

      {books && (
        <div className="gb-form-books">
          <CariAccounts
            accounts={accounts}
            name={sent?.['name'] ?? initial?.name ?? ''}
            initial={sent ? (sent['ledger_accounts'] ?? '') : initial ? accountsOf(initial).join(', ') : ''}
          />
        </div>
      )}

      <fieldset className="gb-fieldset">
        <legend>Adres{lock('address')}</legend>
        <div className="gb-form-grid">
          <Field label="Adres" htmlFor="address_line1">
            <input id="address_line1" name="address_line1" defaultValue={v('address_line1', a.line1)} />
          </Field>
          <Field label="Adres (devam)" htmlFor="address_line2">
            <input id="address_line2" name="address_line2" defaultValue={v('address_line2', a.line2)} />
          </Field>
          <Field label="İlçe" htmlFor="address_city">
            <input id="address_city" name="address_city" defaultValue={v('address_city', a.city)} />
          </Field>
          <Field label="İl" htmlFor="address_state">
            <input id="address_state" name="address_state" defaultValue={v('address_state', a.state)} />
          </Field>
          <Field label="Posta kodu" htmlFor="address_postal_code">
            <input id="address_postal_code" name="address_postal_code" defaultValue={v('address_postal_code', a.postal_code)} />
          </Field>
          <Field label="Ülke" htmlFor="address_country">
            <input id="address_country" name="address_country" defaultValue={v('address_country', a.country ?? 'TR')} />
          </Field>
        </div>
      </fieldset>

      {locked.size > 0 && (
        <p className="cell-sub">🔒 Kilitli alanlar başka bir yazmada değişmez; customers-service bu alanları atlar.</p>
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

/** Archive with a confirm, since it hides the cari from every product in the realm. */
export function ArchiveButton({ action, name }: { action: () => Promise<void>; name: string }) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`${name} arşivlensin mi? Realm'deki tüm ürünlerde listeden kalkar; geri alınabilir.`))
          e.preventDefault()
      }}
    >
      <button className="btn danger sm" type="submit">
        Arşivle
      </button>
    </form>
  )
}

/**
 * The cari's accounts in the chart: what ties it to the entries. Accounts whose name looks like
 * the cari's are offered with one click; anything can be typed, comma-separated.
 */
function CariAccounts({ accounts, name, initial }: { accounts: CariAccount[]; name: string; initial: string }) {
  const [value, setValue] = useState(initial)
  const have = new Set(value.split(/[\s,;]+/).filter(Boolean))
  const key = nameKey(name)
  const offer = key ? accounts.filter((a) => nameKey(a.name) === key && !have.has(a.code)) : []
  const byCode = new Map(accounts.map((a) => [a.code, a.name]))
  const add = (code: string) => setValue([...have, code].join(', '))
  return (
    <Field
      label="Cari hesapları"
      htmlFor="ledger_accounts"
      hint="Hesap planındaki alt hesaplar, virgülle: 120.01.01.007, 340.01.01.009. Bu hesaplara düşen her fiş bu cariye aittir."
    >
      <input id="ledger_accounts" name="ledger_accounts" list="gb-cari-accounts" value={value} onChange={(e) => setValue(e.target.value)} className="mono" />
      <datalist id="gb-cari-accounts">
        {accounts.map((a) => (
          <option key={a.code} value={a.code}>
            {a.name}
          </option>
        ))}
      </datalist>
      {have.size > 0 && (
        <ul className="gb-cari-accounts">
          {[...have].map((c) => (
            <li key={c}>
              <span className="mono">{c}</span> {byCode.get(c) ?? <em className="gb-entry-warn">planda yok</em>}
            </li>
          ))}
        </ul>
      )}
      {offer.length > 0 && (
        <div className="gb-cari-offer">
          <span className="cell-sub">Adı benzeyen hesaplar:</span>
          {offer.map((a) => (
            <button key={a.code} type="button" className="btn ghost sm" onClick={() => add(a.code)} title={a.name}>
              + {a.code} {a.name}
            </button>
          ))}
        </div>
      )}
    </Field>
  )
}
