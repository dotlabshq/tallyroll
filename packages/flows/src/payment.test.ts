import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, invoiceOf, newco, sideOf, xyz } from './__fixtures__/books.ts'
import { planPayment, type PaymentInput } from './payment.ts'
import { tr } from './packs/tr.ts'
import type { InvoiceLike } from './types.ts'

const day = (d: number) => Date.parse(`2026-11-${String(d).padStart(2, '0')}T12:00:00Z`)
const inv = (id: string, number: number, total: number, issued: number, extra: Partial<InvoiceLike> = {}) =>
  invoiceOf(id, abc, 'TRY', [{ description: 'x', quantity: 1, unit_price_cents: total }], { number, issued_at: day(issued), ...extra })

// #1 is the oldest, #2 the newer; #9 is paid; #7 is in dollars.
const inv1 = inv('inv_1', 1, 120000, 3)
const inv2 = inv('inv_2', 2, 50000, 10)
const paid = inv('inv_9', 9, 7000, 1, { status: 'paid', amount_paid_cents: 7000 })
const usd = invoiceOf('inv_7', abc, 'USD', [{ description: 'x', quantity: 1, unit_price_cents: 240000 }], { number: 7, issued_at: day(2) })
const other = invoiceOf('inv_other', xyz, 'TRY', [{ description: 'x', quantity: 1, unit_price_cents: 100 }], { number: 5 })

const base: PaymentInput = {
  customer: abc, amount: 0, currency: 'TRY', date: '2026-11-20', cash_account: '102.01.001',
  open_invoices: [inv2, inv1, paid, usd], chart, functional_currency: 'TRY',
}
const pay = (over: Partial<PaymentInput>) => planPayment(tr, { ...base, ...over })

describe('planPayment, functional currency', () => {
  it('settles one invoice exactly: 102 / 120', () => {
    const plan = pay({ amount: 120000 })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations, [{ invoice_id: 'inv_1', invoice_number: 1, amount: 120000, settles: true }])
    assert.equal(plan.remainder, 0)
    assert.deepEqual(plan.entry.lines, [
      { account: '102.01.001', debit: 120000, credit: 0 },
      { account: '120.01.01.003', debit: 0, credit: 120000, memo: '#1' },
    ])
    assert.equal(plan.entry.source, 'bank')
    assert.equal(plan.entry.flagged, undefined)
  })

  it('settles several invoices, oldest first', () => {
    const plan = pay({ amount: 170000 })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_id, a.amount, a.settles]), [['inv_1', 120000, true], ['inv_2', 50000, true]])
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 170000)
  })

  it('pays part of one', () => {
    const plan = pay({ amount: 50000 })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations, [{ invoice_id: 'inv_1', invoice_number: 1, amount: 50000, settles: false }])
  })

  it('counts what an invoice already received', () => {
    const plan = pay({ amount: 100000, open_invoices: [{ ...inv1, amount_paid_cents: 70000 }, inv2] })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_id, a.amount, a.settles]), [['inv_1', 50000, true], ['inv_2', 50000, true]])
  })

  it('overpays into advances: flagged, with a to-do', () => {
    const plan = pay({ amount: 200000 })
    assertPostable(plan.entry)
    assert.equal(plan.remainder, 30000)
    assert.deepEqual(codes(plan.problems), ['advance_remainder'])
    assert.equal(plan.problems[0]!.blocking, false)
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 170000)
    assert.equal(sideOf(plan.entry, '340.01.01.001').credit, 30000)
    assert.equal(plan.entry.flagged, true)
    assert.match(plan.entry.todo!, /300\.00 TRY/)
  })

  it('a payment with no open invoice goes to advances entirely', () => {
    const plan = pay({ amount: 5000, open_invoices: [] })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations, [])
    assert.deepEqual(plan.entry.lines.map((l) => l.account), ['102.01.001', '340.01.01.001'])
  })

  it('settles the invoices named, in that order, the rest to advances', () => {
    const plan = pay({ amount: 60000, invoice_ids: ['inv_2'] })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_id, a.amount]), [['inv_2', 50000]])
    assert.equal(plan.remainder, 10000)
    const both = pay({ amount: 60000, invoice_ids: ['inv_2', 'inv_1'] })
    assert.deepEqual(both.allocations.map((a) => [a.invoice_id, a.amount, a.settles]), [['inv_2', 50000, true], ['inv_1', 10000, false]])
  })

  it('opens an advances account for a customer that has none', () => {
    const plan = pay({ customer: xyz, amount: 1000, open_invoices: [] })
    assert.deepEqual(codes(plan.problems), ['advances_will_open', 'advance_remainder'])
    assert.deepEqual(plan.open, [{ code: '340.01.01.002', name: 'XYZ AŞ', link_to_customer: true }])
    assertPostable(plan.entry, [...chart, { code: '340.01.01.002', name: 'XYZ AŞ' }])
  })

  it('takes cash into a till as well as a bank', () => {
    const plan = pay({ amount: 120000, cash_account: '100.01.001' })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
  })
})

describe('planPayment, foreign currency', () => {
  const usdBase = { currency: 'USD', cash_account: '102.02.001', amount: 240000 } as const

  it('a USD invoice booked at 34 and paid at 35: exchange gain to 646', () => {
    const plan = pay({ ...usdBase, rate: '35', booked: { inv_7: { rate: '34', functional: 8160000 } } })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['fx_difference', false]])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '102.02.001', debit: 8400000, credit: 0, currency: 'USD', amount: 240000, rate: '35' },
      { account: '120.01.01.003', debit: 0, credit: 8160000, memo: '#7', currency: 'USD', amount: 240000, rate: '34' },
      { account: '646.01', debit: 0, credit: 240000 },
    ])
  })

  it('paid at 33.5: exchange loss to 656', () => {
    const plan = pay({ ...usdBase, rate: '33.5', booked: { inv_7: { rate: '34', functional: 8160000 } } })
    assertPostable(plan.entry)
    assert.deepEqual(sideOf(plan.entry, '656.01'), { debit: 120000, credit: 0 })
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 8160000)
  })

  it('credits exactly the booked functional amount when it settles the whole invoice', () => {
    // the sale put 8160001 on the receivable (its rounding remainder): the payment takes off 8160001
    const plan = pay({ ...usdBase, rate: '35', booked: { inv_7: { rate: '34', functional: 8160001 } } })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 8160001)
    assert.equal(sideOf(plan.entry, '646.01').credit, 239999)
  })

  it('part of a USD invoice: the part at the booked rate', () => {
    const plan = pay({ ...usdBase, amount: 100000, rate: '35', booked: { inv_7: { rate: '34', functional: 8160000 } } })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '102.02.001').debit, 3500000)
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 3400000)
    assert.equal(sideOf(plan.entry, '646.01').credit, 100000)
  })

  it('a USD overpayment: the excess to advances at the payment rate', () => {
    const plan = pay({ ...usdBase, amount: 250000, rate: '35', booked: { inv_7: { rate: '34', functional: 8160000 } } })
    assertPostable(plan.entry)
    assert.deepEqual(sideOf(plan.entry, '340.01.01.001'), { debit: 0, credit: 350000 })
    assert.equal(sideOf(plan.entry, '646.01').credit, 240000)
    assert.equal(plan.entry.flagged, true)
  })

  it('booked value unknown: today\'s rate, no FX line, and a warning', () => {
    const plan = pay({ ...usdBase, rate: '35' })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['booked_rate_unknown', false]])
    assertPostable(plan.entry)
    assert.equal(plan.entry.lines.length, 2)
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 8400000)
  })

  it('every USD line at one rate balances in dollars too', () => {
    const plan = pay({ ...usdBase, amount: 250001, rate: '34.56789' })
    assertPostable(plan.entry)
    assert.ok(plan.entry.lines.every((l) => l.currency === 'USD'))
  })
})

describe('planPayment, a USD invoice paid in TL', () => {
  // 109.00 USD invoiced at 50.4444: 5,498.44 TL on the receivable.
  const u = invoiceOf('inv_u', abc, 'USD', [{ description: 'x', quantity: 1, unit_price_cents: 10900 }], { number: 11, issued_at: day(4) })
  const booked = { inv_u: { rate: '50.4444', functional: 549844 } }
  const tl = (over: Partial<PaymentInput>) => pay({ open_invoices: [u, inv1], invoice_ids: ['inv_u'], booked, ...over })

  it('its booked TL value closes it: no exchange difference', () => {
    const plan = tl({ amount: 549844 })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations, [{ invoice_id: 'inv_u', invoice_number: 11, amount: 549844, settles: true, invoice_amount: 10900, invoice_currency: 'USD' }])
    assert.deepEqual(plan.entry.lines, [
      { account: '102.01.001', debit: 549844, credit: 0 },
      { account: '120.01.01.003', debit: 0, credit: 549844, memo: '#11', currency: 'USD', amount: 10900, rate: '50.4444' },
    ])
  })

  it('a kuruş short still closes it; the kuruş is an exchange loss, no warning', () => {
    const plan = tl({ amount: 549843 })
    assert.deepEqual(codes(plan.problems), [])
    assertPostable(plan.entry)
    assert.equal(plan.allocations[0]!.settles, true)
    assert.deepEqual(sideOf(plan.entry, '656.01'), { debit: 1, credit: 0 })
  })

  it('settled at the day\'s rate: the difference to 646, with a kur farkı warning', () => {
    const plan = tl({ amount: 566800, settle_rate: '52' })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['fx_difference', false]])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 549844)
    assert.deepEqual(sideOf(plan.entry, '646.01'), { debit: 0, credit: 16956 })
    assert.equal(plan.entry.flagged, undefined)
  })

  it('part of it: all of the payment goes on the invoice, nothing to advances', () => {
    const plan = tl({ amount: 100000 })
    assertPostable(plan.entry)
    assert.equal(plan.remainder, 0)
    assert.deepEqual(plan.allocations.map((a) => [a.amount, a.invoice_amount, a.settles]), [[100000, 1982, false]])
    assert.equal(sideOf(plan.entry, '120.01.01.003').credit, 99981)
    assert.deepEqual(sideOf(plan.entry, '646.01'), { debit: 0, credit: 19 })
  })

  it('more than it: the rest to advances in TL, flagged', () => {
    const plan = tl({ amount: 600000 })
    assertPostable(plan.entry)
    assert.equal(plan.remainder, 50156)
    assert.deepEqual(sideOf(plan.entry, '340.01.01.001'), { debit: 0, credit: 50156 })
    assert.equal(plan.entry.flagged, true)
  })

  it('a TL invoice named after it takes what is left', () => {
    const plan = tl({ amount: 649844, invoice_ids: ['inv_u', 'inv_1'] })
    assertPostable(plan.entry)
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_id, a.amount, a.settles]), [['inv_u', 549844, true], ['inv_1', 100000, false]])
  })

  it('not named: not guessed onto the USD invoice', () => {
    const plan = pay({ amount: 549844, open_invoices: [u], booked })
    assert.deepEqual(plan.allocations, [])
    assert.equal(plan.remainder, 549844)
  })

  it('booked rate unknown but a settle rate given: credited at it, a warning', () => {
    const plan = tl({ amount: 549844, booked: {}, settle_rate: '50.4444' })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['booked_rate_unknown', false]])
    assertPostable(plan.entry)
    assert.equal(plan.entry.lines.length, 2)
  })

  it('books not open: recorded on the invoice in dollars, no entry', () => {
    const plan = tl({ amount: 549844, books: false, booked: {}, settle_rate: '50.4444' })
    assert.deepEqual(codes(plan.problems), ['books_off'])
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_amount, a.settles]), [[10900, true]])
    assert.deepEqual(plan.entry.lines, [])
  })
})

describe('planPayment, blocking problems', () => {
  const noFx = chart.filter((a) => !a.code.startsWith('646'))
  const cases: Array<[string, Partial<PaymentInput>, string[]]> = [
    ['zero amount', { amount: 0 }, ['bad_amount']],
    ['fractional amount', { amount: 10.5 }, ['bad_amount']],
    ['bad date', { amount: 1, date: '20.11.2026' }, ['bad_date']],
    ['foreign without a rate', { amount: 1, currency: 'USD', cash_account: '102.02.001' }, ['rate_required']],
    ['cash account not in the chart', { amount: 1, cash_account: '102.01.009' }, ['account_unknown']],
    ['cash account is a total', { amount: 1, cash_account: '102.01' }, ['account_not_postable']],
    ['cash account is not cash', { amount: 1, cash_account: '600.01.01.001' }, ['cash_account_not_cash']],
    ['lira into a dollar account', { amount: 1, cash_account: '102.02.001' }, ['account_currency_mismatch']],
    ['named invoice not found', { amount: 1, invoice_ids: ['inv_nope'] }, ['invoice_not_found']],
    ['named invoice of another customer', { amount: 1, invoice_ids: ['inv_other'], open_invoices: [other] }, ['invoice_other_customer']],
    ['named USD invoice paid in TL, no rate to settle at', { amount: 1, invoice_ids: ['inv_7'] }, ['settle_rate_required']],
    ['named TL invoice paid in USD', { amount: 1, currency: 'USD', cash_account: '102.02.001', rate: '35', invoice_ids: ['inv_1'] }, ['invoice_currency_mismatch']],
    ['a settle rate that is not one', { amount: 1, invoice_ids: ['inv_7'], settle_rate: '50,44' }, ['bad_rate', 'settle_rate_required']],
    ['named invoice already paid', { amount: 1, invoice_ids: ['inv_9'] }, ['invoice_not_open']],
    ['named invoice is a draft', { amount: 1, invoice_ids: ['inv_d'], open_invoices: [inv('inv_d', 0, 10, 1, { status: 'draft' })] }, ['invoice_not_open']],
    ['open invoices but no receivable account', { customer: { ...newco, id: 'cus_abc' }, amount: 1 }, ['customer_no_receivable']],
    ['an exchange gain with no 646 account', { amount: 240000, currency: 'USD', cash_account: '102.02.001', rate: '35', booked: { inv_7: { rate: '34', functional: 8160000 } }, chart: noFx }, ['fx_account_missing']],
  ]
  for (const [name, over, want] of cases) {
    it(name, () => {
      const plan = pay(over)
      assert.deepEqual(codes(plan.problems.filter((p) => p.blocking)), want)
      const d = plan.entry.lines.reduce((s, l) => s + l.debit, 0)
      const c = plan.entry.lines.reduce((s, l) => s + l.credit, 0)
      assert.equal(d, c, 'even a partial entry balances')
    })
  }
})
