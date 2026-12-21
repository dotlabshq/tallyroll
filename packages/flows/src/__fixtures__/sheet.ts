// Sheet fixtures: small builders for entries, invoices, payments and movements in the test books'
// chart (books.ts), and a random organization-year generator for the property tests.

import { epochOf } from '../chart.ts'
import type { SheetEntry, SheetInput, SheetMovement, SheetPayment, SheetPeriod } from '../sheet/types.ts'
import type { CustomerLike } from '../types.ts'
import { addDays } from '../sheet/util.ts'
import { abc, chart, hetzner, landlord, xyz } from './books.ts'

type Line = SheetEntry['lines'][number]

/** A functional line. */
export const dr = (account: string, amount: number, memo?: string): Line => ({ account, debit: amount, credit: 0, ...(memo ? { memo } : {}) })
export const cr = (account: string, amount: number, memo?: string): Line => ({ account, debit: 0, credit: amount, ...(memo ? { memo } : {}) })
/** A foreign line: `amount` of `currency` at `rate`, worth `functional`. */
export const fx = (line: Line, currency: string, amount: number, rate: string): Line => ({ ...line, currency, amount, rate })

let seq = 0
export function entry(id: string, date: string, lines: Line[], extra: Partial<SheetEntry> = {}): SheetEntry {
  return { id, date, source: 'manual', created_at: epochOf(date) + seq++, lines, ...extra }
}

export function invoice(id: string, customer: CustomerLike, date: string, total: number, extra: Partial<SheetInput['invoices'][number]> = {}): SheetInput['invoices'][number] {
  return {
    id,
    number: Number(id.replace(/\D/g, '')) || 1,
    status: 'finalized',
    customer_id: customer.id,
    customer_name: customer.name,
    currency: 'TRY',
    lines: [{ description: `Hizmet ${id}`, quantity: 1, unit_price_cents: total, amount_cents: total, product_id: null }],
    total_cents: total,
    amount_paid_cents: 0,
    issued_at: epochOf(date),
    created_at: epochOf(date),
    due_at: null,
    ...extra,
  }
}

export const payment = (id: string, customer: CustomerLike, date: string, amount: number, extra: Partial<SheetPayment> = {}): SheetPayment => ({
  id, customer_id: customer.id, amount_cents: amount, currency: 'TRY', status: 'succeeded', created_at: epochOf(date), ...extra,
})

export const movement = (id: string, date: string, amount: number, extra: Partial<SheetMovement> = {}): SheetMovement => ({
  id, date, description: `EFT ${id}`, amount, currency: 'TRY', bank_account: TL_BANK, ...extra,
})

export const period = (id: string, from: string, to: string, status: SheetPeriod['status'] = 'closed'): SheetPeriod => ({
  id, from, to, name: id, status, ...(status === 'closed' ? { closed_at: epochOf(to) + 86_400_000 * 5 } : {}),
})

// The test chart's accounts, by role.
export const TL_BANK = '102.01.001'
export const USD_BANK = '102.02.001'
export const TL_CASH = '100.01.001'
export const ABC_RECV = '120.01.01.003'
export const ABC_ADV = '340.01.01.001'
export const XYZ_RECV = '120.01.01.005'
export const SALES = '600.01.01.001'
export const VAT20 = '391.01.01.020'
export const IN_VAT20 = '191.01.020'
export const RENT = '770.01'
export const SERVERS = '770.02'
export const BANK_FEES = '780.01'
export const LANDLORD = '320.01.001'
export const HETZNER = '320.02.001'
export const WITHHOLDING = '360.01'
export const FX_GAIN = '646.01'

export const customers: CustomerLike[] = [abc, xyz, landlord, hetzner]

export function input(over: Partial<SheetInput> = {}): SheetInput {
  return {
    year: 2026,
    today: '2026-11-20',
    functional_currency: 'TRY',
    chart,
    entries: [],
    customers,
    invoices: [],
    payments: [],
    movements: [],
    periods: [],
    unposted_invoice_ids: [],
    books: true,
    ...over,
  }
}

// ── a random organization-year, for the invariants ─────────────────────────────────────────────

/** A small deterministic PRNG (mulberry32), so a failing seed can be replayed. */
export function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  }
}

const minDate = (a: string, b: string) => (a < b ? a : b)
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * A year of plausible records: sales with invoices (paid, part-paid, unpaid; some through the bank
 * statement), dollar sales, expenses on credit and paid on the spot, supplier payments, transfers
 * between own accounts (some at a rate), revaluations, wage-like entries, reversed pairs, flagged
 * entries, unmatched bank lines, entries from the year before. Every entry balances.
 */
export function generate(seed: number, n: number, o: { year?: number; today?: string } = {}): SheetInput {
  const r = rng(seed)
  const year = o.year ?? 2026
  const date = (y = year) => `${y}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`
  const entries: SheetEntry[] = []
  const invoices: SheetInput['invoices'] = []
  const payments: SheetPayment[] = []
  const movements: SheetMovement[] = []
  const unposted: string[] = []
  let k = 0
  const id = (p: string) => `${p}${++k}`
  while (entries.length < n) {
    const d = r.chance(0.05) ? date(year - 1) : date()
    const roll = r.next()
    if (roll < 0.25) {
      // A sale: invoice, its entry, perhaps a payment and a movement.
      const c = r.pick([abc, xyz])
      const recv = c === abc ? ABC_RECV : XYZ_RECV
      const net = r.int(10, 5000) * 100
      const vat = Math.round(net / 5)
      const inv = invoice(id('inv'), c, d, net + vat, { due_at: epochOf(d) + 86_400_000 * 30 })
      invoices.push(inv)
      if (r.chance(0.1)) {
        unposted.push(inv.id)
      } else {
        entries.push(entry(`sale:${inv.id}`, d, [dr(recv, net + vat), cr(SALES, net), cr(VAT20, vat)], { source: 'invoice_out', source_ref: String(inv.number) }))
      }
      if (r.chance(0.7)) {
        const pd = minDate(addDays(d, r.int(0, 40)), `${year}-12-31`)
        const amount = r.chance(0.8) ? net + vat : Math.round((net + vat) / 2)
        const p = payment(id('pay'), c, pd, amount)
        payments.push(p)
        inv.amount_paid_cents = amount
        if (amount === inv.total_cents) inv.status = 'paid'
        entries.push(entry(`pay:${p.id}`, pd, [dr(TL_BANK, amount), cr(recv, amount, `#${inv.number}`)], { source: 'bank', ...(r.chance(0.05) ? { flagged: true, todo: 'kontrol' } : {}) }))
        if (r.chance(0.5)) movements.push(movement(id('mv'), pd, amount, { entry_id: `pay:${p.id}` }))
      }
    } else if (roll < 0.32) {
      // A dollar sale paid into the dollar account at another rate.
      const usd = r.int(10, 300) * 100
      const rate = r.pick(['34.1', '35.25', '36'])
      const f = Math.round((usd * Number(rate)))
      entries.push(entry(id('usd'), d, [fx(dr(USD_BANK, f), 'USD', usd, rate), cr(SALES, f)], { source: 'bank' }))
    } else if (roll < 0.5) {
      // An expense on credit, perhaps paid later in full.
      const net = r.int(5, 2000) * 100
      const vat = Math.round(net / 5)
      const account = r.pick([RENT, SERVERS])
      const e = entry(id('purchase:'), d, [dr(account, net), dr(IN_VAT20, vat), cr(LANDLORD, net + vat)], { source: 'invoice_in', payee: landlord.name })
      entries.push(e)
      if (r.chance(0.6) && d >= `${year}-01-01`) {
        entries.push(entry(id('payout:'), d, [dr(LANDLORD, net + vat), cr(TL_BANK, net + vat)], { source: 'bank', payee: landlord.name }))
      }
    } else if (roll < 0.58) {
      // Paid on the spot from cash.
      const net = r.int(1, 300) * 100
      entries.push(entry(id('purchase:'), d, [dr(BANK_FEES, net), cr(r.pick([TL_CASH, TL_BANK]), net)], { source: 'invoice_in' }))
    } else if (roll < 0.64) {
      // A transfer between own accounts, sometimes into dollars.
      const a = r.int(1, 500) * 100
      if (r.chance(0.5)) entries.push(entry(id('tr'), d, [dr(TL_CASH, a), cr(TL_BANK, a)], { source: 'manual' }))
      else entries.push(entry(id('trx'), d, [fx(dr(USD_BANK, a * 35), 'USD', a, '35'), cr(TL_BANK, a * 35)], { source: 'bank' }))
    } else if (roll < 0.67) {
      // A revaluation of the dollar account: exchange gain only.
      const a = r.int(1, 100) * 100
      entries.push(entry(id('rev'), d, [fx(dr(USD_BANK, a), 'USD', 1, '1'), cr(FX_GAIN, a)], { source: 'manual' }))
    } else if (roll < 0.73) {
      // Wages and withholding paid.
      const w = r.int(100, 3000) * 100
      const t = Math.round(w / 10)
      entries.push(entry(id('wage'), d, [dr(WITHHOLDING, t), dr(RENT, w), cr(TL_BANK, w + t)], { source: 'bank' }))
    } else if (roll < 0.78) {
      // A reversed pair.
      const a = r.int(1, 900) * 100
      const e = entry(id('wrong'), d, [dr(RENT, a), cr(TL_BANK, a)], { source: 'manual' })
      const rd = minDate(addDays(d, r.int(0, 45)), `${year}-12-31`)
      const rev = entry(id('reversal'), rd, [dr(TL_BANK, a), cr(RENT, a)], { source: 'reversal' })
      e.reversed_by = rev.id
      entries.push(e, rev)
    } else if (roll < 0.83) {
      // A flagged manual entry with no cash.
      const a = r.int(1, 900) * 100
      entries.push(entry(id('acc'), d, [dr(RENT, a), cr(LANDLORD, a)], { source: 'manual', flagged: true, todo: 'neydi bu?' }))
    } else if (roll < 0.86) {
      // A bank line nobody explained.
      movements.push(movement(id('mv'), d, r.chance(0.5) ? r.int(1, 900) * 100 : -r.int(1, 900) * 100))
    } else {
      // A bank-sourced entry with no sale or expense: a fee.
      const a = r.int(1, 50) * 100
      entries.push(entry(id('fee'), d, [dr(BANK_FEES, a), cr(TL_BANK, a)], { source: 'bank' }))
    }
  }
  return input({ year, today: o.today ?? `${year}-11-20`, entries, invoices, payments, movements, unposted_invoice_ids: unposted })
}
