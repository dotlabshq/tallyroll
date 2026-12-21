import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { assertPostable, chart, codes, hetzner, landlord, namesilo, newco, sideOf } from './__fixtures__/books.ts'
import { tr } from './packs/tr.ts'
import { planSupplierPayment, type SupplierPaymentInput } from './supplier-payment.ts'

const base: SupplierPaymentInput = {
  supplier: landlord, amount: 0, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001', owed: 144000,
  idempotency_key: 'po-1', chart, functional_currency: 'TRY',
}
const pay = (over: Partial<SupplierPaymentInput>) => planSupplierPayment(tr, { ...base, ...over })

describe('planSupplierPayment, functional currency', () => {
  it('pays part of what is owed: 320 / 102', () => {
    const plan = pay({ amount: 100000, reference: 'EFT 4411' })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '320.01.001', debit: 100000, credit: 0 },
      { account: '102.01.001', debit: 0, credit: 100000 },
    ])
    assert.equal(plan.entry.id, 'payout:po-1')
    assert.equal(plan.entry.source, 'bank')
    assert.equal(plan.entry.source_ref, 'EFT 4411')
    assert.equal(plan.entry.payee, 'Kirci AŞ')
    assert.equal(plan.entry.description, 'Ödeme: Kirci AŞ')
    assert.equal(plan.entry.flagged, undefined)
    assert.deepEqual([plan.owed, plan.to_payable, plan.remainder], [144000, 100000, 0])
  })

  it('pays all of it; the key is the reference when none is given', () => {
    const plan = pay({ amount: 144000 })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '320.01.001').debit, 144000)
    assert.equal(plan.entry.source_ref, 'po-1')
  })

  it('pays more than owed: the rest to advances paid, opened and linked, flagged with a to-do', () => {
    const plan = pay({ amount: 200000 })
    assert.deepEqual(codes(plan.problems), ['supplier_advances_will_open', 'advance_paid'])
    assert.ok(plan.problems.every((p) => !p.blocking))
    assert.deepEqual(plan.open, [{ code: '159.01.001', name: 'Kirci AŞ', link_to_customer: true }])
    assertPostable(plan.entry, [...chart, { code: '159.01.001', name: 'Kirci AŞ' }])
    assert.equal(sideOf(plan.entry, '320.01.001').debit, 144000)
    assert.equal(sideOf(plan.entry, '159.01.001').debit, 56000)
    assert.equal(sideOf(plan.entry, '102.01.001').credit, 200000)
    assert.equal(plan.entry.flagged, true)
    assert.match(plan.entry.todo!, /560\.00 TRY/)
  })

  it('a supplier owed nothing: all of it is an advance, to the linked account', () => {
    const plan = pay({ supplier: { ...namesilo, metadata: { books: { accounts: ['159.01.001'] } } }, amount: 5000, owed: 0, chart: [...chart, { code: '159.01.001', name: 'NameSilo avans' }] })
    assert.deepEqual(codes(plan.problems), ['advance_paid'])
    assert.deepEqual(plan.entry.lines.map((l) => l.account), ['159.01.001', '102.01.001'])
    assert.deepEqual(plan.open, [])
  })

  it('from the till as well as the bank', () => {
    const plan = pay({ amount: 1000, cash_account: '100.01.001' })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
  })
})

describe('planSupplierPayment, foreign currency', () => {
  const usd = { supplier: hetzner, currency: 'USD', rate: '35', cash_account: '102.02.001', owed: 5000 } as const

  it('at the payment\'s rate, and says the exchange difference is not computed', () => {
    const plan = pay({ ...usd, amount: 5000 })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['fx_not_computed', false]])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '320.02.001', debit: 175000, credit: 0, currency: 'USD', amount: 5000, rate: '35' },
      { account: '102.02.001', debit: 0, credit: 175000, currency: 'USD', amount: 5000, rate: '35' },
    ])
  })

  it('more than owed: every dollar line at one rate balances in dollars too', () => {
    const plan = pay({ ...usd, amount: 7001, rate: '34.56789' })
    assertPostable(plan.entry, [...chart, { code: '159.01.001', name: 'Hetzner avans' }])
    assert.ok(plan.entry.lines.every((l) => l.currency === 'USD'))
    assert.equal(plan.remainder, 2001)
  })
})

describe('planSupplierPayment, blocking problems', () => {
  const cases: Array<[string, Partial<SupplierPaymentInput>, string[]]> = [
    ['zero amount', { amount: 0 }, ['bad_amount']],
    ['fractional amount', { amount: 1.5 }, ['bad_amount']],
    ['bad date', { amount: 1, date: '25.11.2026' }, ['bad_date']],
    ['foreign without a rate', { amount: 1, currency: 'USD', cash_account: '102.02.001', supplier: hetzner }, ['rate_required']],
    ['cash account not in the chart', { amount: 1, cash_account: '102.01.009' }, ['account_unknown']],
    ['cash account is not cash', { amount: 1, cash_account: '770.01' }, ['cash_account_not_cash']],
    ['lira from a dollar account', { amount: 1, cash_account: '102.02.001' }, ['account_currency_mismatch']],
    ['lira to a dollar payable', { amount: 1, supplier: hetzner }, ['account_currency_mismatch']],
    ['owed but no payable account', { amount: 1, supplier: newco }, ['supplier_no_payable']],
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

  it('without a key the entry has no id (the runner refuses it)', () => {
    const { idempotency_key: _, ...noKey } = base
    const plan = planSupplierPayment(tr, { ...noKey, amount: 1 })
    assert.equal(plan.entry.id, undefined)
    assert.equal(plan.entry.source_ref, undefined)
  })
})
