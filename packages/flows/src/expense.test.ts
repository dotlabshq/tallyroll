import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, hetzner, landlord, namesilo, sideOf } from './__fixtures__/books.ts'
import { expenseDefaultsOf } from './chart.ts'
import { expenseEntryId, planExpense, type ExpenseInput, type ExpenseLine } from './expense.ts'
import { convert } from './money.ts'
import { tr } from './packs/tr.ts'

const base = { supplier: landlord, price_includes_vat: false, currency: 'TRY', date: '2026-11-20', functional_currency: 'TRY', chart } as const
const expense = (over: Partial<ExpenseInput>) => planExpense(tr, { ...base, lines: [], ...over })
const rent: ExpenseLine = { description: 'Kasım kirası', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 120000 }

describe('planExpense, functional currency', () => {
  it('"we paid 1.200 TL + KDV rent", on credit: 770 + 191 / 320', () => {
    const plan = expense({ lines: [rent], document_no: 'K-2026-11' })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '770.01', debit: 120000, credit: 0 },
      { account: '191.01.020', debit: 24000, credit: 0 },
      { account: '320.01.001', debit: 0, credit: 144000 },
    ])
    assert.equal(plan.entry.id, 'purchase:sup_kira:K-2026-11')
    assert.equal(plan.entry.source, 'invoice_in')
    assert.equal(plan.entry.source_ref, 'K-2026-11')
    assert.equal(plan.entry.payee, 'Kirci AŞ')
    assert.equal(plan.entry.description, 'Gider: Kirci AŞ')
    assert.deepEqual(plan.totals, { net: 120000, vat: 24000, gross: 144000, functional_gross: 144000, reverse_charge_vat: 0 })
    assert.deepEqual(plan.defaults, { account: '770.01', vatRate: 20, vatAccount: '191.01.020', reverseCharge: false })
  })

  it('100,00 inclusive at 20 % is 83,33 + 16,67', () => {
    const plan = expense({ price_includes_vat: true, lines: [{ ...rent, amount: 10000 }] })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '770.01').debit, 8333)
    assert.equal(sideOf(plan.entry, '191.01.020').debit, 1667)
    assert.equal(sideOf(plan.entry, '320.01.001').credit, 10000)
  })

  it('a unit price times a quantity, inclusive', () => {
    const plan = expense({ price_includes_vat: true, lines: [{ description: 'Toner', account: '770.01', vat_rate: 20, vat_account: '191.01.020', quantity: 3, unit_price: 1200 }] })
    assertPostable(plan.entry)
    assert.deepEqual(plan.totals, { net: 3000, vat: 600, gross: 3600, functional_gross: 3600, reverse_charge_vat: 0 })
  })

  it('groups two rates and two expense accounts, VAT per line half up', () => {
    const plan = expense({
      lines: [
        { description: 'Kira', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 100000 },
        { description: 'Eğitim', account: '770.02', vat_rate: 10, vat_account: '191.01.010', amount: 30000 },
        { description: 'Aidat', account: '770.01', vat_rate: 20, vat_account: '191.01.020', quantity: 1, unit_price: 12345 },
        { description: 'Lisans', account: '770.02', vat_rate: 20, vat_account: '191.01.020', quantity: 1.5, unit_price: 40000 },
      ],
    })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '770.01').debit, 112345)
    assert.equal(sideOf(plan.entry, '770.02').debit, 90000)
    assert.equal(sideOf(plan.entry, '191.01.020').debit, 20000 + 2469 + 12000)
    assert.equal(sideOf(plan.entry, '191.01.010').debit, 3000)
    assert.equal(sideOf(plan.entry, '320.01.001').credit, 239814)
    assert.equal(plan.entry.lines.filter((l) => l.account === '770.01').length, 1, 'one line per expense account')
    assert.equal(plan.defaults, null, 'more than one account: nothing to remember')
  })

  it('a fixed asset and a VAT-free line', () => {
    const plan = expense({ lines: [{ description: 'Dizüstü', account: '255.01', vat_rate: 20, vat_account: '191.01.020', amount: 4000000 }, { description: 'Damga vergisi', account: '770.01', vat_rate: 0, amount: 948 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '320.01.001').credit, 4800948)
  })

  it('"bank fee 35 TL", paid on the spot: no supplier, no identity', () => {
    const { supplier: _, ...noSupplier } = base
    const plan = planExpense(tr, { ...noSupplier, paid_from: '102.01.001', lines: [{ description: 'Banka masrafı', account: '780.01', vat_rate: 0, amount: 3500 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '780.01', debit: 3500, credit: 0 },
      { account: '102.01.001', debit: 0, credit: 3500 },
    ])
    assert.equal(plan.entry.id, undefined)
    assert.equal(plan.entry.payee, undefined)
    assert.equal(plan.entry.description, 'Gider: Banka masrafı')
    assert.deepEqual(plan.open, [])
    assert.equal(plan.defaults, null)
  })

  it('paid on the spot to a named supplier: the till is credited, the payable untouched', () => {
    const plan = expense({ paid_from: '100.01.001', lines: [rent] })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '100.01.001').credit, 144000)
    assert.equal(sideOf(plan.entry, '320.01.001').credit, 0)
    assert.equal(plan.entry.payee, 'Kirci AŞ')
  })

  it('opens a payable for a supplier that has none', () => {
    const plan = expense({ supplier: namesilo, lines: [rent] })
    assert.deepEqual(codes(plan.problems), ['payable_will_open'])
    assert.equal(plan.problems[0]!.blocking, false)
    assert.deepEqual(plan.open, [{ code: '320.01.003', name: 'NameSilo LLC', link_to_customer: true }])
    assertPostable(plan.entry, [...chart, { code: '320.01.003', name: 'NameSilo LLC' }])
  })

  it('warns when the record is not marked as a supplier', () => {
    const plan = expense({ supplier: { ...abc, roles: ['customer'] }, paid_from: '102.01.001', lines: [rent] })
    assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['not_a_supplier', false]])
  })
})

describe('planExpense, reverse charge (KDV-2)', () => {
  const hosting: ExpenseLine = { description: 'Sunucu kirası', account: '770.02', vat_rate: 20, vat_account: '191.02.020', amount: 5000 }

  it('Hetzner, 50 USD: the supplier is credited the net, VAT to 191 and 360 in lira', () => {
    const plan = expense({ supplier: hetzner, currency: 'USD', rate: '34.5612', reverse_charge: true, lines: [hosting], document_no: 'R0012345' })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, [
      { account: '770.02', debit: 172806, credit: 0, currency: 'USD', amount: 5000, rate: '34.5612' },
      { account: '320.02.001', debit: 0, credit: 172806, currency: 'USD', amount: 5000, rate: '34.5612' },
      { account: '191.02.020', debit: 34561, credit: 0 },
      { account: '360.02', debit: 0, credit: 34561 },
    ])
    assert.deepEqual(plan.totals, { net: 5000, vat: 0, gross: 5000, functional_gross: 172806, reverse_charge_vat: 34561 })
    assert.deepEqual(plan.defaults, { account: '770.02', vatRate: 20, vatAccount: '191.02.020', reverseCharge: true })
  })

  it('"we paid NameSilo 30 USD" by dollar card: the bank is credited the net', () => {
    const plan = expense({ supplier: namesilo, currency: 'USD', rate: '34.5612', reverse_charge: true, paid_from: '102.02.001', lines: [{ ...hosting, description: 'Alan adı', amount: 3000 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '102.02.001').credit, 103684)
    assert.equal(sideOf(plan.entry, '360.02').credit, 20737) // 20 % of 1.036,84 TL
    assert.deepEqual(plan.open, [], 'paid on the spot: no payable opened')
  })

  it('in lira, and with the account given', () => {
    const plan = expense({ reverse_charge: true, reverse_charge_account: '360.02', lines: [{ ...hosting, amount: 100000 }] })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '320.01.001').credit, 100000)
    assert.deepEqual(sideOf(plan.entry, '191.02.020'), { debit: 20000, credit: 0 })
    assert.deepEqual(sideOf(plan.entry, '360.02'), { debit: 0, credit: 20000 })
  })

  it('at rate 0 needs no reverse-charge account', () => {
    const noRc = chart.filter((a) => !a.code.startsWith('360'))
    const plan = expense({ reverse_charge: true, chart: noRc, lines: [{ description: 'x', account: '770.02', vat_rate: 0, amount: 100 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry, noRc)
  })
})

describe('planExpense, foreign currency', () => {
  it('balances to the kuruş over many lines at an awkward rate', () => {
    const lines: ExpenseLine[] = [1, 3, 5, 7, 11, 13, 17].map((n, i) => ({
      description: `kalem ${n}`, account: i % 2 ? '770.01' : '770.02', vat_rate: i % 3 ? 20 : 10, vat_account: i % 3 ? '191.01.020' : '191.01.010', amount: 10001 * n + 7,
    }))
    const plan = expense({ currency: 'USD', rate: '34.56789', lines })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.ok(plan.entry.lines.every((l) => l.currency === 'USD' && l.rate === '34.56789'))
    const credit = sideOf(plan.entry, '320.01.001').credit
    assert.ok(Math.abs(credit - convert(plan.totals.gross, '34.56789')) <= 1)
    assert.equal(plan.totals.functional_gross, credit)
  })

  it('a dollar expense on credit to a dollar payable', () => {
    const plan = expense({ supplier: hetzner, currency: 'USD', rate: '35', lines: [{ description: 'x', account: '770.02', vat_rate: 0, amount: 2000 }] })
    assertPostable(plan.entry)
    assert.deepEqual(sideOf(plan.entry, '320.02.001'), { debit: 0, credit: 70000 })
  })
})

describe('planExpense, identity', () => {
  it('the supplier invoice, else the key, else none', () => {
    assert.equal(expense({ lines: [rent], document_no: ' A-1 ', idempotency_key: 'k' }).entry.id, 'purchase:sup_kira:A-1')
    assert.equal(expense({ lines: [rent], idempotency_key: 'k' }).entry.id, 'purchase:k')
    assert.equal(expense({ lines: [rent] }).entry.id, undefined)
    assert.equal(expenseEntryId({ document_no: 'A-1', idempotency_key: 'k' }), 'purchase:k', 'a document number needs its supplier')
    assert.equal(expenseEntryId({}), null)
  })
})

describe('planExpense, blocking problems', () => {
  const noRc = chart.filter((a) => !a.code.startsWith('360'))
  const line = (over: Partial<ExpenseLine>): ExpenseLine => ({ ...rent, ...over })
  const cases: Array<[string, Partial<ExpenseInput>, string[]]> = [
    ['no lines', { lines: [] }, ['no_lines']],
    ['bad date', { lines: [rent], date: '2026-02-30' }, ['bad_date']],
    ['foreign without a rate', { lines: [rent], currency: 'USD' }, ['rate_required']],
    ['on credit with no supplier', { supplier: undefined, lines: [rent] }, ['supplier_required']],
    ['reverse charge and VAT-inclusive', { lines: [rent], reverse_charge: true, price_includes_vat: true }, ['reverse_charge_inclusive']],
    ['a revenue account', { lines: [line({ account: '600.01.01.001' })] }, ['account_wrong_kind']],
    ['a supplier-advances account is not an expense', { lines: [line({ account: '159.01.001' })], chart: [...chart, { code: '159.01.001', name: 'avans' }] }, ['account_wrong_kind']],
    ['an account not in the chart', { lines: [line({ account: '770.09' })] }, ['account_unknown']],
    ['a total', { lines: [line({ account: '770' })] }, ['account_not_postable']],
    ['no account', { lines: [line({ account: '' })] }, ['line_no_account']],
    ['a VAT rate that does not exist', { lines: [line({ vat_rate: 18 })] }, ['bad_vat_rate']],
    ['no input-VAT account', { lines: [line({ vat_account: null })] }, ['line_no_vat_account']],
    ['output VAT as input VAT', { lines: [line({ vat_account: '391.01.01.020' })] }, ['account_wrong_kind']],
    ['both a unit price and an amount', { lines: [line({ unit_price: 100 })] }, ['bad_amount']],
    ['neither', { lines: [{ description: 'x', account: '770.01', vat_rate: 0 }] }, ['bad_amount']],
    ['a fractional amount', { lines: [line({ amount: 10.5 })] }, ['bad_amount']],
    ['a bad quantity', { lines: [{ description: 'x', account: '770.01', vat_rate: 0, unit_price: 100, quantity: 0 }] }, ['bad_quantity']],
    ['no description', { lines: [line({ description: ' ' })] }, ['line_no_description']],
    ['nothing to pay', { lines: [line({ amount: 0 })] }, ['zero_total']],
    ['paid from an account that is not cash', { lines: [rent], paid_from: '770.01' }, ['cash_account_not_cash']],
    ['lira from a dollar account', { lines: [rent], paid_from: '102.02.001' }, ['account_currency_mismatch']],
    ['lira to a dollar payable', { supplier: hetzner, lines: [rent] }, ['account_currency_mismatch']],
    ['reverse charge with no account under 360', { lines: [line({ vat_account: '191.02.020' })], reverse_charge: true, chart: noRc }, ['reverse_charge_account_missing']],
    ['reverse charge to an account outside 360', { lines: [line({ vat_account: '191.02.020' })], reverse_charge: true, reverse_charge_account: '191.01.020' }, ['account_wrong_kind']],
  ]
  for (const [name, over, want] of cases) {
    it(name, () => {
      const plan = expense(over)
      assert.deepEqual(codes(plan.problems.filter((p) => p.blocking)), want)
      assert.equal(plan.defaults, null)
      const d = plan.entry.lines.reduce((s, l) => s + l.debit, 0)
      const c = plan.entry.lines.reduce((s, l) => s + l.credit, 0)
      assert.equal(d, c, 'even a partial entry balances')
    })
  }

  it('names the line a problem is on, and hints the input-VAT account', () => {
    const plan = expense({ lines: [rent, line({ vat_account: undefined })] })
    assert.equal(plan.problems[0]!.line, 1)
    assert.match(plan.problems[0]!.message, /191\.01\.020/)
  })
})

describe('the pack, purchase side', () => {
  it('knows which accounts a purchase may debit', () => {
    for (const c of ['150.01', '153', '157.01', '180.01', '255.01', '264.01', '280', '632.01', '653', '659.01', '660.01', '661', '689', '710.01', '760', '770.01', '780.01', '790', '797.01']) {
      assert.ok(tr.isExpenseAccount(c), c)
    }
    for (const c of ['100.01.001', '120.01', '158', '159.01', '191.01.020', '257.01', '259', '268', '269', '320.01', '391.01', '600.01', '646.01', '700', '711', '771', '798', '799', '1500']) {
      assert.ok(!tr.isExpenseAccount(c), c)
    }
  })

  it('knows input VAT', () => {
    assert.ok(tr.isInputVatAccount('191.01.020'))
    assert.ok(!tr.isInputVatAccount('191'))
    assert.ok(!tr.isInputVatAccount('391.01.01.020'))
  })

  it('suggests an input-VAT account by name; the responsible-party account only under reverse charge', () => {
    assert.equal(tr.suggestInputVatAccount(chart, 20), '191.01.020')
    assert.equal(tr.suggestInputVatAccount(chart, 1), '191.01.001')
    assert.equal(tr.suggestInputVatAccount(chart, 10), '191.01.010')
    assert.equal(tr.suggestInputVatAccount(chart, 0), null)
    assert.equal(tr.suggestInputVatAccount(chart, 20, { reverseCharge: true }), '191.02.020')
    // no responsible-party account at 10 %: the one without a rate, then the ordinary one
    assert.equal(tr.suggestInputVatAccount(chart, 10, { reverseCharge: true }), '191.01.010')
    const named = [...chart, { code: '191.02.001', name: 'KDV-2 ödenen' }]
    assert.equal(tr.suggestInputVatAccount(named, 10, { reverseCharge: true }), '191.02.001')
  })

  it('suggests the reverse-charge account by name', () => {
    assert.equal(tr.suggestReverseChargeAccount(chart), '360.02')
    assert.equal(tr.suggestReverseChargeAccount(chart.filter((a) => a.code !== '360.02')), null, 'not the withholding account')
    assert.equal(tr.suggestReverseChargeAccount([{ code: '360.05', name: 'KDV 2 tevkifat' }]), '360.05')
  })

  it('reads a supplier\'s expense defaults, dropping what is malformed', () => {
    assert.deepEqual(expenseDefaultsOf({ metadata: { books: { expense: { account: ' 770.01 ', vat_rate: 20, vat_account: '191.01.020', reverse_charge: false } } } }), {
      account: '770.01', vatRate: 20, vatAccount: '191.01.020', reverseCharge: false,
    })
    assert.deepEqual(expenseDefaultsOf({ metadata: { books: { expense: { account: 7, vat_rate: 1.5, vat_account: null, reverse_charge: 'yes' } } } }), {
      account: null, vatRate: null, vatAccount: null, reverseCharge: null,
    })
    assert.deepEqual(expenseDefaultsOf({ metadata: {} }), { account: null, vatRate: null, vatAccount: null, reverseCharge: null })
  })
})
