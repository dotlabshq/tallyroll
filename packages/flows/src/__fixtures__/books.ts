// Test books: a Turkish chart in the shape real organizations keep (four levels under 120), a few
// customers, suppliers and products, and `assertPostable`, which checks an entry the way ledger-service does
// before it stores one (see `post` in ledger-service's store.ts and ADR 0002).

import assert from 'node:assert/strict'
import { convert, isRate } from '../money.ts'
import type { ChartAccount, CustomerLike, InvoiceLike, PlannedInvoiceLine, PostEntryInput, ProductLike } from '../types.ts'

const total = (code: string, name: string): ChartAccount => ({ code, name, postable: false })
const leaf = (code: string, name: string, currency?: string): ChartAccount => ({ code, name, postable: true, ...(currency ? { currency } : {}) })

export const chart: ChartAccount[] = [
  total('100', 'Kasa'), leaf('100.01.001', 'TL Kasa'),
  total('102', 'Bankalar'), total('102.01', 'TL'), leaf('102.01.001', 'Garanti TL'), total('102.02', 'USD'), leaf('102.02.001', 'Garanti USD', 'USD'),
  total('120', 'Alıcılar'), total('120.01', 'Yurt içi'), total('120.01.01', 'Müşteriler'),
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => leaf(`120.01.01.00${n}`, `Müşteri ${n}`)),
  total('340', 'Alınan sipariş avansları'), total('340.01', 'Yurt içi'), total('340.01.01', 'Müşteriler'), leaf('340.01.01.001', 'ABC avans'),
  total('391', 'Hesaplanan KDV'), total('391.01', 'KDV'), total('391.01.01', 'Oranlar'),
  leaf('391.01.01.001', '% 1 HESAPLANAN KDV'), leaf('391.01.01.010', '% 10 HESAPLANAN KDV'), leaf('391.01.01.020', '% 20 HESAPLANAN KDV'),
  total('600', 'Yurt içi satışlar'), total('600.01', 'Hizmet'), total('600.01.01', 'Yazılım'), leaf('600.01.01.001', 'Yazılım satışları'),
  total('600.01.02', 'Sunucu'), leaf('600.01.02.002', 'Sunucu hizmetleri'),
  total('600.09', 'Döviz'), leaf('600.09.001', 'USD satışlar (USD)', 'USD'),
  total('646', 'Kambiyo kârları'), leaf('646.01', 'Kur farkı kârları'),
  total('656', 'Kambiyo zararları'), leaf('656.01', 'Kur farkı zararları'),
  total('770', 'Genel yönetim giderleri'), leaf('770.01', 'Kira'),
  // the purchase side (159, supplier advances, is left empty: it is opened when first needed)
  total('191', 'İndirilecek KDV'), total('191.01', 'KDV'),
  leaf('191.01.001', '% 1 İNDİRİLECEK KDV'), leaf('191.01.010', '% 10 İNDİRİLECEK KDV'), leaf('191.01.020', '% 20 İNDİRİLECEK KDV'),
  total('191.02', 'Sorumlu'), leaf('191.02.020', '% 20 SORUMLU SIFATIYLA ÖDENEN KDV'),
  total('255', 'Demirbaşlar'), leaf('255.01', 'Bilgisayarlar'),
  total('320', 'Satıcılar'), total('320.01', 'Yurt içi'), leaf('320.01.001', 'Kirci AŞ'), leaf('320.01.002', 'Kırtasiyeci'),
  total('320.02', 'Yurt dışı'), leaf('320.02.001', 'Hetzner (USD)', 'USD'),
  total('331', 'Ortaklara borçlar'), leaf('331.01', 'Ortak Ayşe Kaya'),
  total('360', 'Ödenecek vergi ve fonlar'), leaf('360.01', 'Gelir vergisi stopajı'), leaf('360.02', 'Sorumlu sıfatıyla ödenecek KDV'),
  leaf('770.02', 'Sunucu ve yazılım giderleri'),
  total('780', 'Finansman giderleri'), leaf('780.01', 'Banka masrafları'),
]

export const abc: CustomerLike = {
  id: 'cus_abc',
  name: 'ABC Ltd',
  metadata: { books: { accounts: ['120.01.01.003', '340.01.01.001'] }, crm: 'keep-me' },
}

/** A customer with a receivable but no advances account. */
export const xyz: CustomerLike = { id: 'cus_xyz', name: 'XYZ AŞ', metadata: { books: { accounts: ['120.01.01.005'] } } }

/** A customer the books have never seen. */
export const newco: CustomerLike = { id: 'cus_new', name: 'Newco', metadata: {} }

/** The landlord: a domestic supplier with a payable account. */
export const landlord: CustomerLike = {
  id: 'sup_kira', name: 'Kirci AŞ', roles: ['supplier'], metadata: { books: { accounts: ['320.01.001'] }, crm: 'keep-me' },
}

/** A foreign supplier whose payable is kept in dollars. */
export const hetzner: CustomerLike = { id: 'sup_hetzner', name: 'Hetzner Online GmbH', roles: ['supplier'], metadata: { books: { accounts: ['320.02.001'] } } }

/** A supplier the books have never seen. */
export const namesilo: CustomerLike = { id: 'sup_namesilo', name: 'NameSilo LLC', roles: ['supplier'], metadata: {} }

export const suppliers = [landlord, hetzner, namesilo]

const product = (id: string, name: string, books: Record<string, unknown>, price?: { cents: number; currency: string }): ProductLike => ({
  id, name, metadata: { books }, price_cents: price?.cents ?? null, currency: price?.currency ?? null,
})

/** "The 20 USD package". */
export const pkg = product('prd_pkg', '20 USD paketi', { account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.020' }, { cents: 2000, currency: 'USD' })
export const hosting = product('prd_host', 'Sunucu barındırma', { account: '600.01.02.002', vat_rate: 20, vat_account: '391.01.01.020' })
export const training = product('prd_train', 'Eğitim', { account: '600.01.01.001', vat_rate: 10, vat_account: '391.01.01.010' })
export const book = product('prd_book', 'Kitap', { account: '600.01.02.002', vat_rate: 1, vat_account: '391.01.01.001' })
export const exempt = product('prd_exempt', 'İhracat hizmeti', { account: '600.01.01.001', vat_rate: 0 })
export const products = [pkg, hosting, training, book, exempt]

/** An invoice as invoice-service would hold it after creating these lines. */
export function invoiceOf(id: string, customer: CustomerLike, currency: string, lines: PlannedInvoiceLine[], extra: Partial<InvoiceLike> = {}): InvoiceLike {
  const priced = lines.map((l) => ({ ...l, product_id: l.product_id ?? null, amount_cents: Math.round(l.quantity * l.unit_price_cents) }))
  return {
    id,
    number: 1,
    status: 'finalized',
    customer_id: customer.id,
    customer_name: customer.name,
    currency,
    lines: priced,
    total_cents: priced.reduce((s, l) => s + l.amount_cents, 0),
    amount_paid_cents: 0,
    issued_at: Date.parse('2026-11-20T12:00:00Z'),
    created_at: Date.parse('2026-11-20T12:00:00Z'),
    ...extra,
  }
}

/** What ledger-service checks before it stores an entry (functional TRY). Throws like it would refuse. */
export function assertPostable(entry: PostEntryInput, accounts: ChartAccount[] = chart, functional = 'TRY'): void {
  const lines = entry.lines.filter((l) => (l.debit ?? 0) !== 0 || (l.credit ?? 0) !== 0)
  assert.ok(lines.length >= 2, 'an entry needs at least two lines that carry an amount')
  let debit = 0
  let credit = 0
  for (const l of entry.lines) {
    assert.ok(Number.isInteger(l.debit) && Number.isInteger(l.credit), `integer amounts on ${l.account}`)
    assert.ok(l.debit >= 0 && l.credit >= 0, `no negative amount on ${l.account}`)
    assert.ok(!(l.debit > 0 && l.credit > 0), `one side only on ${l.account}`)
    debit += l.debit
    credit += l.credit
    if (l.currency && l.currency !== functional) {
      assert.ok(Number.isInteger(l.amount) && l.amount! > 0, `${l.account}: a positive foreign amount`)
      assert.ok(l.rate && isRate(l.rate), `${l.account}: a rate`)
      const side = l.debit || l.credit
      assert.ok(side > 0, `${l.account}: a functional amount`)
      assert.ok(Math.abs(convert(l.amount!, l.rate!) - side) <= 1, `${l.account}: ${l.amount} at ${l.rate} is ${convert(l.amount!, l.rate!)}, the line says ${side}`)
    }
    const a = accounts.find((x) => x.code === l.account)
    assert.ok(a, `${l.account} is in the chart`)
    assert.ok(a.postable !== false, `${l.account} is postable`)
    if (a.currency) assert.equal(l.currency ?? functional, a.currency, `${l.account} is kept in ${a.currency}`)
  }
  assert.ok(debit > 0, 'an entry with an amount')
  assert.equal(debit, credit, 'sum(debit) == sum(credit)')
  const only = lines[0]!.currency
  if (only && only !== functional && lines.every((l) => l.currency === only)) {
    const net = lines.reduce((n, l) => n + (l.debit > 0 ? l.amount! : -l.amount!), 0)
    assert.equal(net, 0, `${only} lines balance`)
  }
}

/** Debit and credit of one account in an entry. */
export function sideOf(entry: PostEntryInput, account: string): { debit: number; credit: number } {
  return entry.lines.filter((l) => l.account === account).reduce((s, l) => ({ debit: s.debit + l.debit, credit: s.credit + l.credit }), { debit: 0, credit: 0 })
}

export const codes = (problems: Array<{ code: string }>) => problems.map((p) => p.code)
