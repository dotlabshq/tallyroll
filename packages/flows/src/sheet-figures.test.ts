import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, xyz } from './__fixtures__/books.ts'
import {
  ABC_ADV, ABC_RECV, IN_VAT20, LANDLORD, RENT, SALES, SERVERS, TL_BANK, TL_CASH, USD_BANK, VAT20, WITHHOLDING, XYZ_RECV, FX_GAIN,
  cr, dr, entry, fx, input, invoice, movement, payment, period,
} from './__fixtures__/sheet.ts'
import { epochOf } from './chart.ts'
import { tr } from './packs/tr.ts'
import { agree, buildGrid, buildSheet, cariOf, dayOf, filterSheet, monthOf, questionsOfDay, trailsOfDay, type Sheet } from './sheet/index.ts'
import type { SheetInput } from './sheet/types.ts'

const build = (over: Partial<SheetInput>) => buildSheet(tr, input(over))
const consistent = (s: Sheet) => assert.deepEqual(agree(s, buildGrid(tr, s)), [])
const roundTrip = (s: Sheet): Sheet => JSON.parse(JSON.stringify(s))

describe('day states', () => {
  const s = build({
    entries: [
      entry('a', '2026-11-02', [dr(RENT, 10), cr(TL_BANK, 10)]),
      entry('b', '2026-11-03', [dr(RENT, 10), cr(TL_BANK, 10)], { flagged: true, todo: '?' }),
      entry('c', '2026-11-25', [dr(RENT, 10), cr(TL_BANK, 10)]),
    ],
  })
  const day = (d: string) => dayOf(s, d)!
  it('green with trails and no question, amber with a question, blank with nothing, future after today', () => {
    assert.equal(day('2026-11-02').state, 'green')
    assert.equal(day('2026-11-03').state, 'amber')
    assert.equal(day('2026-11-04').state, 'blank')
    assert.equal(day('2026-11-25').state, 'future')
    assert.equal(day('2026-11-02').entries, 1)
    assert.equal(trailsOfDay(s, '2026-11-03')[0]!.id, 'entry:b')
    assert.equal(questionsOfDay(s, '2026-11-03')[0]!.kind, 'flagged_entry')
  })
  it('the streak counts explained days back from yesterday, today only when green', () => {
    // 19 Nov back to 4 Nov are green or blank (16 days); 3 Nov is amber.
    assert.equal(s.streak, 16)
    const g = build({ entries: [entry('t', '2026-11-20', [dr(RENT, 1), cr(TL_BANK, 1)])] })
    assert.equal(g.streak, 324) // every day of the year up to today
  })
})

describe('month states', () => {
  const twoMonths = period('p1', '2026-01-01', '2026-02-28')
  const half = period('p2', '2026-03-01', '2026-03-15')
  const openP = period('p3', '2026-04-01', '2026-04-30', 'open')
  const s = build({
    periods: [twoMonths, half, openP],
    entries: [
      entry('jan', '2026-01-10', [dr(RENT, 1), cr(TL_BANK, 1)]),
      entry('mar1', '2026-03-10', [dr(RENT, 1), cr(TL_BANK, 1)]),
      entry('mar2', '2026-03-20', [dr(RENT, 1), cr(TL_BANK, 1)]),
      entry('may', '2026-05-10', [dr(RENT, 1), cr(TL_BANK, 1)], { flagged: true }),
    ],
  })
  const state = (m: string) => monthOf(s, m)!.state
  it('a closed period over two months seals both', () => {
    assert.equal(state('2026-01'), 'sealed')
    assert.equal(state('2026-02'), 'sealed')
    assert.equal(monthOf(s, '2026-02')!.period_id, 'p1')
    assert.equal(monthOf(s, '2026-02')!.sealed_at, twoMonths.closed_at)
    assert.equal(s.trails['entry:jan']!.stations.find((x) => x.code === 'sealed')!.done, true)
    assert.equal(s.trails['entry:jan']!.holder, null)
  })
  it('a period over half a month does not seal it, but seals the trails inside it', () => {
    assert.equal(state('2026-03'), 'awaiting_seal')
    assert.equal(s.trails['entry:mar1']!.stations.at(-1)!.done, true)
    assert.equal(s.trails['entry:mar2']!.stations.at(-1)!.done, false)
    assert.equal(s.trails['entry:mar2']!.holder, 'accountant')
  })
  it('open with an amber day, awaiting the seal when ended (or current) without one, future after today', () => {
    assert.equal(state('2026-04'), 'awaiting_seal')
    assert.equal(monthOf(s, '2026-04')!.period_id, 'p3')
    assert.equal(state('2026-05'), 'open')
    assert.equal(state('2026-11'), 'awaiting_seal')
    assert.equal(state('2026-12'), 'future')
  })
  it('the accountant tray counts the ended months awaiting the seal', () => {
    // March, April, June … October (not May: open; not November: current).
    assert.equal(s.trays.accountant, 7)
    assert.equal(s.trays.agent, 0)
  })
  it('with the books off no month is sealed', () => {
    const off = build({ books: false, periods: [twoMonths] })
    assert.equal(monthOf(off, '2026-01')!.state, 'awaiting_seal')
  })
})

// June 2026, by hand. Opening: 1.000,00 TL in the bank and 1.000,00 USD (worth 35.000,00 TL).
const june = [
  entry('open', '2025-12-31', [dr(TL_BANK, 100000), fx(dr(USD_BANK, 3500000), 'USD', 100000, '35'), cr('500', 3600000)], { source: 'opening' }),
  entry('s1', '2026-06-02', [dr(ABC_RECV, 12000), cr(SALES, 10000), cr(VAT20, 2000)], { source: 'invoice_out', source_ref: 'A-1' }),
  entry('pay:x1', '2026-06-05', [dr(TL_BANK, 12000), cr(ABC_RECV, 12000)], { source: 'bank' }),
  entry('purchase:r1', '2026-06-07', [dr(RENT, 5000), dr(IN_VAT20, 1000), cr(LANDLORD, 6000)], { source: 'invoice_in' }),
  entry('payout:r1', '2026-06-10', [dr(LANDLORD, 6000), cr(TL_BANK, 6000)], { source: 'bank' }),
  entry('cash', '2026-06-12', [dr(TL_CASH, 2000), cr(TL_BANK, 2000)]),
  entry('usd', '2026-06-15', [fx(dr(USD_BANK, 3500), 'USD', 10000, '0.35'), cr(TL_BANK, 3500)], { source: 'bank' }),
  entry('s2', '2026-06-20', [dr(XYZ_RECV, 5000), cr(SALES, 5000)], { source: 'invoice_out', source_ref: 'A-2' }),
  entry('purchase:r2', '2026-06-21', [dr(RENT, 2000), cr(LANDLORD, 2000)], { source: 'invoice_in' }),
  entry('wages', '2026-06-25', [dr(WITHHOLDING, 1000), dr(SERVERS, 3000), cr(TL_BANK, 4000)], { source: 'bank' }),
  entry('adv', '2026-06-26', [dr(TL_BANK, 1000), cr(ABC_ADV, 1000)], { source: 'bank' }),
  entry('reval', '2026-06-30', [fx(dr(USD_BANK, 500), 'USD', 0, '1'), cr(FX_GAIN, 500)]),
  entry('vatclose', '2026-06-30', [dr(VAT20, 2000), cr(IN_VAT20, 1000), cr('360.02', 1000)]),
]

describe('month figures, by hand (June)', () => {
  const s = build({ entries: june })
  const F = monthOf(s, '2026-06')!.figures
  it('inflow and outflow from outside, by kind; transfers and the revaluation are not flows', () => {
    assert.equal(F.inflow, 12000 + 1000)
    assert.equal(F.outflow, 6000 + 4000)
    // The rent payout settles a rent bill: "other" there stays "suppliers"; the wages entry splits.
    assert.deepEqual(F.outflow_by_kind, { infrastructure: 3000, people: 0, tax: 1000, suppliers: 6000, other: 0 })
    assert.equal(F.internal, 500)
    assert.equal(F.inflow_items, 2)
    assert.equal(F.outflow_items, 2)
    assert.equal(F.items, 11)
  })
  it('bank per currency of denomination, and its functional value', () => {
    assert.deepEqual(F.bank, { TRY: 100000 + 12000 - 6000 - 3500 - 4000 + 1000, USD: 110000 })
    assert.equal(F.bank_functional, 3600000 + 13000 - 10000 + 500)
    assert.deepEqual(monthOf(s, '2026-05')!.figures.bank, { TRY: 100000, USD: 100000 })
    assert.deepEqual(dayOf(s, '2026-06-15')!.net, { TRY: -3500, USD: 10000 })
  })
  it('receivable and payable at month end; the advance received is in neither; VAT out minus in, the offset left out', () => {
    assert.equal(F.receivable, 5000)
    assert.equal(F.payable, 2000)
    assert.equal(F.vat, 2000 - 1000)
    assert.equal(F.receivable_caris, 1)
  })
  it('a cari standing reads both directions of its accounts', () => {
    const a = cariOf(s, 'cus_abc')!
    assert.deepEqual(a.owes_us, {})
    assert.deepEqual(a.we_owe, { TRY: 1000 })
    assert.equal(a.we_owe_functional, 1000)
    assert.equal(a.last_movement, '2026-06-26')
    assert.deepEqual(cariOf(s, 'cus_xyz')!.owes_us, { TRY: 5000 })
    assert.equal(cariOf(s, 'sup_kira')!.we_owe.TRY, 2000)
  })
  it('now: today\'s bank, receivable and payable', () => {
    assert.deepEqual(s.now.bank, F.bank)
    assert.deepEqual(s.now.receivable, { TRY: 5000 })
    assert.deepEqual(s.now.payable, { TRY: 2000 })
    assert.equal(s.now.receivable_caris, 1)
  })
  it('agrees with itself and its grid', () => consistent(s))
})

describe('the grid', () => {
  const s = build({ entries: [...june, entry('jul', '2026-07-03', [dr(RENT, 11001), cr(TL_BANK, 11001)], { source: 'bank' })] })
  const g = buildGrid(tr, s)
  const row = (k: string) => g.rows.find((r) => r.key === k)!
  it('columns: the current month, earlier ones newest first, future ones last', () => {
    assert.deepEqual(g.months, ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06', '2026-05', '2026-04', '2026-03', '2026-02', '2026-01', '2026-12'])
    assert.deepEqual(g.quarters, ['2026-Q4', '2026-Q3', '2026-Q2', '2026-Q1'])
  })
  it('one child row per kind that occurs', () => {
    assert.deepEqual(g.rows.map((r) => r.key), ['inflow', 'outflow', 'outflow:infrastructure', 'outflow:tax', 'outflow:suppliers', 'outflow:other', 'bank', 'receivable', 'payable', 'vat'])
    assert.equal(row('outflow:tax').parent, 'outflow')
  })
  it('a quarter sums its months\' flows and takes its last begun month\'s balances', () => {
    assert.equal(row('inflow').cells['2026-Q2']!.value, 13000)
    assert.deepEqual(row('bank').cells['2026-Q2']!.value, monthOf(s, '2026-06')!.figures.bank)
    assert.deepEqual(row('bank').cells['2026-Q4']!.value, monthOf(s, '2026-11')!.figures.bank)
  })
  it('flags a rise of more than 10 % where more is worse, never the bank', () => {
    const jul = row('outflow').cells['2026-07']!
    assert.equal(jul.previous, 10000)
    assert.equal(jul.value, 11001)
    assert.equal(jul.above_previous, true)
    assert.equal(row('outflow:other').cells['2026-07']!.above_previous, true)
    assert.equal(Object.values(row('bank').cells).some((c) => c.above_previous), false)
    assert.equal(Object.values(row('inflow').cells).some((c) => c.above_previous), false)
  })
  it('agrees', () => assert.deepEqual(agree(s, g), []))
})

describe('filterSheet', () => {
  const s = build({ entries: june })
  it('by cari: its trails, its standing, its figures; the bank is its own cash effect', () => {
    const a = filterSheet(tr, roundTrip(s), { cari_id: 'cus_abc' })
    assert.deepEqual(Object.keys(a.trails).sort(), ['bank:adv', 'bank:pay:x1', 'sale:entry:s1'])
    assert.deepEqual(a.caris.map((c) => c.id), ['cus_abc'])
    const F = monthOf(a, '2026-06')!.figures
    assert.equal(F.inflow, 13000)
    assert.equal(F.outflow, 0)
    assert.deepEqual(F.bank, { TRY: 13000 })
    assert.equal(F.receivable, 0)
    assert.equal(F.vat, 2000)
    assert.deepEqual(a.filter, { cari_id: 'cus_abc' })
    consistent(a)
  })
  it('by currency: trails and Money in it, functional figures only from its lines', () => {
    const u = filterSheet(tr, roundTrip(s), { currency: 'USD' })
    const F = monthOf(u, '2026-06')!.figures
    assert.deepEqual(F.bank, { USD: 110000 })
    assert.equal(F.inflow, 0)
    assert.equal(F.internal, 3500 + 500)
    assert.equal(F.bank_functional, 3500000 + 4000)
    // The transfer counts in lira (its trail's currency) but moved the dollar account: the figures see it.
    assert.deepEqual(Object.keys(u.trails), ['entry:reval'])
    consistent(u)
  })
  it('by direction: money out keeps the negative trails and the payable', () => {
    const o = filterSheet(tr, roundTrip(s), { direction: 'out' })
    const F = monthOf(o, '2026-06')!.figures
    assert.equal(F.inflow, 0)
    assert.equal(F.outflow, 10000)
    assert.equal(F.receivable, 0)
    assert.equal(F.payable, 2000)
    consistent(o)
  })
  it('filters combine with the one the sheet has', () => {
    const a = filterSheet(tr, filterSheet(tr, s, { cari_id: 'cus_abc' }), { direction: 'in' })
    assert.deepEqual(a.filter, { cari_id: 'cus_abc', direction: 'in' })
    assert.equal(monthOf(a, '2026-06')!.figures.inflow, 13000)
  })
  it('the grid takes a filter', () => {
    const g = buildGrid(tr, s, { cari_id: 'cus_abc' })
    assert.equal(g.rows.find((r) => r.key === 'inflow')!.cells['2026-06']!.value, 13000)
  })
})

describe('books off', () => {
  const inv = invoice('inv_1', abc, '2026-03-03', 120000, { status: 'paid', amount_paid_cents: 120000 })
  const late = invoice('inv_2', xyz, '2026-10-01', 50000, { due_at: epochOf('2026-10-15') })
  const usdInv = invoice('inv_3', abc, '2026-10-02', 2000, { currency: 'USD', due_at: epochOf('2026-12-01') })
  const s = build({
    books: false,
    invoices: [inv, late, usdInv],
    payments: [payment('p1', abc, '2026-03-10', 120000), payment('p2', abc, '2026-10-05', 500, { currency: 'USD' })],
    entries: [entry('ignored', '2026-03-03', [dr(TL_BANK, 1), cr(SALES, 1)])],
    movements: [movement('ignored', '2026-03-03', 1)],
    periods: [period('p', '2026-01-01', '2026-03-31')],
  })
  it('trails come from invoices and payments only', () => {
    assert.deepEqual(Object.keys(s.trails).sort(), ['bank:payment:p2', 'sale:inv_1', 'sale:inv_2', 'sale:inv_3'])
    assert.equal(s.trails['sale:inv_1']!.stations.map((x) => x.code).join(' '), 'recorded invoiced paid')
    assert.equal(s.trails['sale:inv_1']!.holder, null)
    assert.equal(s.trails['sale:inv_3']!.functional, 0)
  })
  it('days have no balances, months are never sealed', () => {
    assert.deepEqual(dayOf(s, '2026-03-10')!.net, {})
    assert.deepEqual(dayOf(s, '2026-03-10')!.balance, {})
    assert.equal(dayOf(s, '2026-03-10')!.state, 'green')
    assert.equal(monthOf(s, '2026-03')!.state, 'awaiting_seal')
    assert.deepEqual(s.now.bank, {})
  })
  it('the grid: inflow from payments, receivable from open invoices, the rest zero', () => {
    const F = monthOf(s, '2026-03')!.figures
    assert.equal(F.inflow, 120000)
    assert.equal(F.outflow, 0)
    assert.deepEqual(F.bank, {})
    assert.equal(F.receivable, 0)
    assert.equal(monthOf(s, '2026-10')!.figures.receivable, 50000)
    assert.equal(monthOf(s, '2026-10')!.figures.inflow, 0) // a dollar payment has no functional value with the books off
    for (const m of s.months) for (const v of [m.figures.inflow, m.figures.outflow, m.figures.payable, m.figures.vat, m.figures.receivable]) assert.ok(Number.isFinite(v))
    assert.deepEqual(s.now.receivable, { TRY: 50000, USD: 2000 })
    assert.equal(s.now.overdue_caris, 1)
    assert.equal(cariOf(s, 'cus_xyz')!.overdue_days, 36)
    assert.deepEqual(dayOf(s, '2026-12-01')!.expected, { USD: 2000 })
    consistent(s)
  })
})
