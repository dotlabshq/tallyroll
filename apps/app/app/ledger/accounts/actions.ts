'use server'

// Opening the books: ledger-service's standard THP chart, then tallyroll's starting sub-accounts
// (lib/setup.ts). A person's step, not an agent tool (decision 8). The button is on Hesap planı and
// on the notice every books-only screen shows while the books are not open (components/books-closed.tsx);
// once the chart holds an account the organization keeps books (decision 18), so the whole layout
// is revalidated: the menu gains Defter and Giderler, the forms their accounting sections.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { ACCOUNT_CURRENCIES, CODE_PROBLEM_TEXT, codeProblem } from '@/lib/chart-edit'
import { accountsOf, booksOf, expenseDefaultsOf } from '@tallyroll/flows'
import { allCaris } from '@/lib/cari'
import { requireCtx } from '@/lib/server'
import { TALLYROLL_SUB_ACCOUNTS } from '@/lib/setup'

export async function openBooks(): Promise<void> {
  const { ledger } = await requireCtx('/app/ledger/accounts')
  await ledger.loadStandardChart()
  await ledger.importChart(TALLYROLL_SUB_ACCOUNTS)
  revalidatePath('/', 'layout')
}

// ── editing by hand: the accountant's own sub-accounts ─────────────────────────────────────────
// ledger-service takes both through its one import (lib/chart-edit.ts says what it can and cannot
// do); it checks `ledger.chart` itself.

/** Back to the page, keeping the person's search, and onto the row (`#acc-<code>`) rather than the top. */
const back = (q: Record<string, string>, f?: FormData) => {
  const search: Record<string, string> = typeof f?.get('q') === 'string' && f.get('q') ? { q: String(f.get('q')) } : {}
  const code = q['at'] ?? q['add'] ?? q['edit']
  redirect(`/ledger/accounts?${new URLSearchParams({ all: '1', ...search, ...q })}${code ? `#acc-${code}` : ''}`)
}
const message = (e: unknown) => {
  const err = e as { status?: number; code?: string; message?: string }
  if (err.code === 'currency_locked') return 'Bu hesaba kayıt yapılmış; para birimi artık değişmez.'
  if (err.status === 403) return 'Hesap planını değiştirme yetkiniz yok.'
  return `Servis kabul etmedi${err.message ? `: ${err.message.slice(0, 160)}` : ''}.`
}

/** Opens a sub-account under `parent`. Refuses a parent with movements unless the person confirmed. */
export async function addAccount(f: FormData): Promise<void> {
  const { ledger } = await requireCtx('/app/ledger/accounts')
  const parent = String(f.get('parent') ?? '')
  const code = String(f.get('code') ?? '').trim()
  const name = String(f.get('name') ?? '').trim().slice(0, 120)
  const currency = String(f.get('currency') ?? '')
  if (!name) back({ add: parent, err: 'Hesabın adı boş olamaz.' }, f)
  const chart = await ledger.accounts()
  const problem = codeProblem(chart, parent, code)
  if (problem) back({ add: parent, err: CODE_PROBLEM_TEXT[problem] }, f)
  const p = chart.find((a) => a.code === parent)!
  if (p.postable && f.get('confirm') !== '1') {
    const used = (await ledger.entries({ account: parent, limit: 1 })).length > 0
    if (used) back({ add: parent, err: 'confirm' }, f)
  }
  let err: string | null = null
  try {
    await ledger.importChart([{ code, name, ...((ACCOUNT_CURRENCIES as readonly string[]).includes(currency) ? { currency } : {}) }])
  } catch (e) {
    err = message(e)
  }
  if (err) back({ add: parent, err }, f)
  revalidatePath('/', 'layout')
  back({ done: `${code} açıldı.`, at: code }, f)
}

/** Renames an account (and denominates it, while nothing is posted to it). */
export async function renameAccount(f: FormData): Promise<void> {
  const { ledger } = await requireCtx('/app/ledger/accounts')
  const code = String(f.get('code') ?? '')
  const name = String(f.get('name') ?? '').trim().slice(0, 120)
  const currency = String(f.get('currency') ?? '')
  if (!name) back({ edit: code, err: 'Hesabın adı boş olamaz.' }, f)
  const cur = (await ledger.accounts()).find((a) => a.code === code)
  if (!cur) back({ err: 'Hesap planda bulunamadı.' }, f)
  let err: string | null = null
  try {
    await ledger.importChart([{
      code, name, luca_status: cur!.luca_status,
      ...((ACCOUNT_CURRENCIES as readonly string[]).includes(currency) && currency !== cur!.currency ? { currency } : {}),
    }])
  } catch (e) {
    err = message(e)
  }
  if (err) back({ edit: code, err }, f)
  revalidatePath('/', 'layout')
  back({ done: `${code} güncellendi.`, at: code }, f)
}

/**
 * What in tallyroll still names `code`: caris (their linked accounts and expense defaults) and
 * catalog products (sales and VAT accounts). ledger-service knows its own references
 * (`account_referenced`), not these; a removed code they name would break the next sale or expense.
 */
async function namedBy(ctx: Awaited<ReturnType<typeof requireCtx>>, code: string): Promise<string[]> {
  const out: string[] = []
  for (const c of await allCaris(ctx.customers)) {
    const e = expenseDefaultsOf(c)
    if (accountsOf(c).includes(code) || e.account === code || e.vatAccount === code) out.push(`cari ${c.name}`)
  }
  for (let offset = 0; ; offset += 500) {
    const page = await ctx.catalog.list({ limit: 500, offset }).catch(() => [])
    for (const p of page) {
      const b = booksOf(p)
      if (b.account === code || b.vatAccount === code) out.push(`ürün ${p.name}`)
    }
    if (page.length < 500) break
  }
  return out
}

const REMOVE_REFUSED: Record<string, string> = {
  account_has_lines: 'Bu hesapta kayıt var; silinemez. Kayıtlar ters kayıtla kaldırılsa da hesap kayıt görmüş sayılır.',
  account_has_children: 'Bu hesabın alt hesapları var; önce onları silin.',
  account_referenced: 'Bu hesap bir bakiye kontrolünde, eşleştirme kuralında ya da banka ekstresi satırında kullanılıyor; silinemez.',
}

/** Removes an account nobody used (ledger-service 1.1.2: no lines, no children, nothing referring to it). */
export async function removeAccount(f: FormData): Promise<void> {
  const ctx = await requireCtx('/app/ledger/accounts')
  const code = String(f.get('code') ?? '')
  const parent = code.includes('.') ? code.slice(0, code.lastIndexOf('.')) : ''
  if (f.get('confirm') !== '1') back({ edit: code, err: 'Silmek için kutuyu işaretleyin.' }, f)
  const users = await namedBy(ctx, code)
  if (users.length) back({ edit: code, err: `Bu hesap kullanılıyor: ${users.slice(0, 5).join(', ')}${users.length > 5 ? '…' : ''}. Önce oradan kaldırın.` }, f)
  let err: string | null = null
  try {
    await ctx.ledger.removeAccount(code)
  } catch (e) {
    const x = e as { code?: string; status?: number }
    err = (x.code && REMOVE_REFUSED[x.code]) || message(e)
  }
  if (err) back({ edit: code, err }, f)
  revalidatePath('/', 'layout')
  back({ done: `${code} silindi.`, ...(parent ? { at: parent } : {}) }, f)
}
