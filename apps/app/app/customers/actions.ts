'use server'

// Cariler's writes, from the right-hand panel on the list. Each ends on the list with the panel
// closed and a line saying what happened. Every one is a call to customers-service's API with the person's token: the
// service checks customer.write / customer.archive and owns the record; tallyroll adds no rule
// beyond reading the form. The cari's chart accounts are written under `metadata.books` through
// @tallyroll/flows (`withCustomerAccounts`), and only when the organization's books are open: then
// the form has no "Cari hesapları" and the record's metadata is left alone (decision 18). The
// agent does the same through the customers_* MCP tools.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { Address, AddressPatch, Customer, CustomerKind, CustomerRole, UpdateCustomerInput } from '@baseworks/customers'
import { withCustomerAccounts } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'

export interface FormState {
  error?: string
  /** What the person typed, sent back with an error: React resets a form after its action runs. */
  values?: Record<string, string>
  /** Changes on every refusal, so the form remounts with `values` as its defaults. */
  n?: number
}

const refuse = (error: string, f: FormData): FormState => ({
  error,
  values: Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>,
  n: Date.now(),
})

const ROLES: CustomerRole[] = ['customer', 'supplier', 'employee', 'partner']
const ADDRESS: (keyof Address)[] = ['line1', 'line2', 'city', 'state', 'postal_code', 'country']

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim()

interface Read {
  name: string
  kind: CustomerKind
  roles: CustomerRole[]
  fields: { email: string; phone: string; website: string; tax_id: string; currency: string }
  address: Address
  accounts: string[]
}

function read(f: FormData): Read | { error: string } {
  const name = text(f, 'name')
  if (!name) return { error: 'Ad gerekli.' }
  const kind: CustomerKind = text(f, 'kind') === 'person' ? 'person' : 'company'
  const roles = ROLES.filter((r) => f.get(`role_${r}`) === 'on')
  if (roles.length === 0) return { error: 'En az bir rol seçin: müşteri, tedarikçi, çalışan ya da iş ortağı.' }
  const tax_id = text(f, 'tax_id').replace(/\s+/g, '')
  if (tax_id && !/^\d{10,11}$/.test(tax_id))
    return { error: 'Vergi no 10 haneli VKN ya da 11 haneli TCKN olmalı.' }
  const email = text(f, 'email')
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'E-posta adresi geçerli görünmüyor.' }
  const address: Address = {}
  for (const k of ADDRESS) {
    const v = text(f, `address_${k}`)
    if (v) address[k] = v
  }
  const accounts = [...new Set(text(f, 'ledger_accounts').split(/[\s,;]+/).filter(Boolean))]
  const bad = accounts.find((c) => !/^\d{3}(\.\d+)*$/.test(c))
  if (bad) return { error: `Hesap kodu okunamadı: ${bad}. Kodları virgülle yazın: 120.01.01.007, 340.01.01.009.` }
  return {
    name,
    kind,
    roles,
    accounts,
    fields: { email, phone: text(f, 'phone'), website: text(f, 'website'), tax_id, currency: text(f, 'currency') || 'TRY' },
    address,
  }
}

function explain(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  if (err.status === 403) return 'Bu işlem için yetkiniz yok (customers-service reddetti).'
  if (err.status === 404) return 'Cari bulunamadı; silinmiş ya da başka organizasyonda olabilir.'
  if (err.status === 409) return `Çakışma: ${err.message ?? err.code ?? 'aynı kayıt zaten var'}.`
  if (err.status === 400 || err.status === 422) return `customers-service kabul etmedi: ${err.message ?? err.code}.`
  return `customers-service yanıt vermedi${err.message ? `: ${err.message}` : ''}.`
}

/** Every code must be in the organization's chart; a typo would tie the cari to nothing. */
async function unknownAccounts(codes: string[], ledger: { accounts(): Promise<{ code: string }[]> }): Promise<string[]> {
  if (!codes.length) return []
  const chart = new Set((await ledger.accounts()).map((a) => a.code))
  return codes.filter((c) => !chart.has(c))
}

export async function createContact(_: FormState, f: FormData): Promise<FormState> {
  const r = read(f)
  if ('error' in r) return refuse(r.error, f)
  const ctx = await requireCtx('/app/customers/new')
  const { customers, ledger } = ctx
  // With the books not open there are no accounts to link (the form has no field for them).
  const accounts = (await booksAreOpen(ctx)) ? r.accounts : []
  const unknown = await unknownAccounts(accounts, ledger)
  if (unknown.length) return refuse(`Hesap planında yok: ${unknown.join(', ')}.`, f)
  let created: Customer
  try {
    created = await customers.create({
      name: r.name,
      kind: r.kind,
      roles: r.roles,
      currency: r.fields.currency,
      ...(r.fields.email ? { email: r.fields.email } : {}),
      ...(r.fields.phone ? { phone: r.fields.phone } : {}),
      ...(r.fields.website ? { website: r.fields.website } : {}),
      ...(r.fields.tax_id ? { tax_id: r.fields.tax_id } : {}),
      ...(Object.keys(r.address).length ? { address: r.address } : {}),
      ...(accounts.length ? { metadata: withCustomerAccounts(undefined, accounts) } : {}),
    })
  } catch (e) {
    return refuse(explain(e), f)
  }
  revalidatePath('/customers')
  redirect(`/customers?saved=created&name=${encodeURIComponent(created.name)}`)
}

export async function updateContact(id: string, _: FormState, f: FormData): Promise<FormState> {
  const r = read(f)
  if ('error' in r) return refuse(r.error, f)
  const ctx = await requireCtx(`/app/customers/${id}`)
  const { customers, ledger } = ctx
  const open = await booksAreOpen(ctx)
  const unknown = open ? await unknownAccounts(r.accounts, ledger) : []
  if (unknown.length) return refuse(`Hesap planında yok: ${unknown.join(', ')}.`, f)
  // With the books open the account list is tallyroll's to set, under `metadata.books`; the rest of
  // the record's metadata (and of its books) is kept. customers-service replaces `books` whole, so
  // the record is read first. With the books not open the metadata is not sent at all.
  let metadata: Record<string, unknown> | undefined
  if (open) {
    let current: Customer
    try {
      current = await customers.get(id)
    } catch (e) {
      return refuse(explain(e), f)
    }
    metadata = withCustomerAccounts(current.metadata, r.accounts)
  }
  // An empty field clears the value; an address part left empty is cleared, all empty drops it.
  const orNull = (v: string) => (v ? v : null)
  const address: AddressPatch | null = Object.keys(r.address).length
    ? Object.fromEntries(ADDRESS.map((k) => [k, r.address[k] ?? null]))
    : null
  const input: UpdateCustomerInput = {
    name: r.name,
    kind: r.kind,
    roles: r.roles,
    currency: r.fields.currency,
    email: orNull(r.fields.email),
    phone: orNull(r.fields.phone),
    website: orNull(r.fields.website),
    tax_id: orNull(r.fields.tax_id),
    address,
    ...(metadata ? { metadata } : {}),
  }
  try {
    await customers.update(id, input)
  } catch (e) {
    return refuse(explain(e), f)
  }
  revalidatePath('/customers')
  redirect(`/customers?saved=updated&name=${encodeURIComponent(r.name)}`)
}

export async function archiveContact(id: string, name: string): Promise<void> {
  const { customers } = await requireCtx(`/app/customers/${id}`)
  await customers.delete(id)
  revalidatePath('/customers')
  redirect(`/customers?archived=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`)
}

export async function restoreContact(id: string): Promise<void> {
  const { customers } = await requireCtx('/app/customers')
  const c = await customers.restore(id)
  revalidatePath('/customers')
  redirect(`/customers?saved=restored&name=${encodeURIComponent(c.name)}`)
}
