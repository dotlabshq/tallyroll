import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, hetzner, landlord, namesilo, products, sideOf } from './__fixtures__/books.ts'
import { fakes } from './__fixtures__/fakes.ts'
import { accountsOf, expenseDefaultsOf } from './chart.ts'
import { recordExpense, recordSupplierPayment, type RecordExpenseInput, type RecordSupplierPaymentInput } from './run.ts'

const setup = () => fakes({ chart, customers: [abc, landlord, hetzner, namesilo], products })
const ops = (f: ReturnType<typeof setup>) => f.writes.map((w) => `${w.service}.${w.op}`)

const rentInput: RecordExpenseInput = {
  supplier: 'sup_kira', lines: [{ description: 'Kasım kirası', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 120000 }],
  price_includes_vat: false, currency: 'TRY', date: '2026-11-20', document_no: 'K-2026-11',
}
const hetznerInput: RecordExpenseInput = {
  supplier: 'sup_hetzner', lines: [{ description: 'Sunucu kirası', account: '770.02', vat_rate: 20, vat_account: '191.02.020', amount: 5000 }],
  price_includes_vat: false, currency: 'USD', rate: '34.5612', date: '2026-11-20', document_no: 'R0012345', reverse_charge: true,
}

describe('recordExpense', () => {
  it('posts the entry and remembers the supplier\'s defaults, its other metadata kept', async () => {
    const f = setup()
    const r = await recordExpense(f.clients, rentInput)
    assert.deepEqual(r.problems, [])
    assert.equal(r.entry!.id, 'purchase:sup_kira:K-2026-11')
    assert.equal(r.entry!.source, 'invoice_in')
    assert.equal(r.entry!.source_ref, 'K-2026-11')
    assert.equal(r.entry!.payee, 'Kirci AŞ')
    assertPostable(r.entry!, f.chart)
    assert.equal(sideOf(r.entry!, '320.01.001').credit, 144000)
    assert.deepEqual(f.customers.get('sup_kira')!.metadata, {
      crm: 'keep-me',
      books: { accounts: ['320.01.001'], expense: { account: '770.01', vat_rate: 20, vat_account: '191.01.020', reverse_charge: false } },
    })
    assert.deepEqual(expenseDefaultsOf(r.supplier!), { account: '770.01', vatRate: 20, vatAccount: '191.01.020', reverseCharge: false })
    assert.deepEqual(ops(f), ['ledger.post', 'customers.update'])
  })

  it('the same supplier invoice twice: the existing entry, a warning, nothing written', async () => {
    const f = setup()
    const a = await recordExpense(f.clients, rentInput)
    f.writes.length = 0
    const b = await recordExpense(f.clients, { ...rentInput, idempotency_key: 'other' })
    assert.deepEqual(b.problems.map((p) => [p.code, p.blocking]), [['already_recorded', false]])
    assert.equal(b.entry!.id, a.entry!.id)
    assert.equal(f.entries.size, 1)
    assert.deepEqual(f.writes, [])
  })

  it('another supplier\'s invoice of the same number is another expense', async () => {
    const f = setup()
    await recordExpense(f.clients, rentInput)
    await recordExpense(f.clients, { ...rentInput, supplier: 'sup_namesilo' })
    assert.equal(f.entries.size, 2)
  })

  it('with a key and no invoice number, a retry gets its entry back', async () => {
    const f = setup()
    const { document_no: _, ...noDoc } = rentInput
    const a = await recordExpense(f.clients, { ...noDoc, idempotency_key: 'exp-1' })
    const b = await recordExpense(f.clients, { ...noDoc, idempotency_key: 'exp-1' })
    assert.equal(a.entry!.id, 'purchase:exp-1')
    assert.equal(b.entry!.id, a.entry!.id)
    assert.deepEqual(b.problems, [])
    assert.equal(f.entries.size, 1)
  })

  it('a retry after a crash before posting posts once, on the account the first run opened', async () => {
    const f = setup()
    f.failNext('ledger', 'post')
    await assert.rejects(recordExpense(f.clients, { ...rentInput, supplier: 'sup_namesilo' }))
    assert.deepEqual(accountsOf(f.customers.get('sup_namesilo')!), ['320.01.003'])
    const r = await recordExpense(f.clients, { ...rentInput, supplier: 'sup_namesilo' })
    assert.deepEqual(r.problems, [], 'the payable is linked now')
    assert.equal(sideOf(r.entry!, '320.01.003').credit, 144000)
    assert.equal(f.entries.size, 1)
    assert.equal(f.chart.filter((a) => a.code.startsWith('320.01.')).length, 3)
  })

  it('without a key or an invoice number every call is a new expense', async () => {
    const f = setup()
    const { document_no: _, ...noDoc } = rentInput
    await recordExpense(f.clients, noDoc)
    await recordExpense(f.clients, noDoc)
    assert.equal(f.entries.size, 2)
  })

  it('opens and links the payable of a new supplier', async () => {
    const f = setup()
    const r = await recordExpense(f.clients, { ...rentInput, supplier: 'sup_namesilo' })
    assert.deepEqual(codes(r.problems), ['payable_will_open'])
    assert.ok(f.chart.some((a) => a.code === '320.01.003' && a.name === 'NameSilo LLC'))
    assert.deepEqual(accountsOf(f.customers.get('sup_namesilo')!), ['320.01.003'])
    assert.deepEqual(ops(f), ['ledger.importChart', 'customers.update', 'ledger.post', 'customers.update'])
  })

  it('Hetzner under reverse charge: remembered as reverse charge, read back for the next one', async () => {
    const f = setup()
    const r = await recordExpense(f.clients, hetznerInput)
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
    assert.equal(sideOf(r.entry!, '360.02').credit, 34561)
    const d = expenseDefaultsOf(f.customers.get('sup_hetzner')!)
    assert.deepEqual(d, { account: '770.02', vatRate: 20, vatAccount: '191.02.020', reverseCharge: true })
    // the next invoice, prefilled from the record
    const next = await recordExpense(f.clients, {
      ...hetznerInput, document_no: 'R0012999', reverse_charge: d.reverseCharge!,
      lines: [{ description: 'Aralık', account: d.account!, vat_rate: d.vatRate!, vat_account: d.vatAccount, amount: 5000 }],
    })
    assert.deepEqual(next.problems, [])
    assert.equal(f.writes.filter((w) => w.op === 'update').length, 1, 'the same defaults are not written again')
  })

  it('does not remember defaults for a several-account expense', async () => {
    const f = setup()
    await recordExpense(f.clients, { ...rentInput, lines: [...rentInput.lines, { description: 'Aidat', account: '770.02', vat_rate: 20, vat_account: '191.01.020', amount: 1000 }] })
    assert.deepEqual(expenseDefaultsOf(f.customers.get('sup_kira')!), { account: null, vatRate: null, vatAccount: null, reverseCharge: null })
    assert.deepEqual(ops(f), ['ledger.post'])
  })

  it('"bank fee 35 TL": paid on the spot, no supplier', async () => {
    const f = setup()
    const r = await recordExpense(f.clients, { lines: [{ description: 'Banka masrafı', account: '780.01', vat_rate: 0, amount: 3500 }], price_includes_vat: false, currency: 'TRY', date: '2026-11-20', paid_from: '102.01.001' })
    assert.deepEqual(r.problems, [])
    assert.equal(r.supplier, null)
    assertPostable(r.entry!, f.chart)
    assert.deepEqual(ops(f), ['ledger.post'])
  })

  it('writes nothing when the plan is blocked, or the supplier is not found', async () => {
    const f = setup()
    const r = await recordExpense(f.clients, { ...rentInput, supplier: 'sup_namesilo', lines: [{ ...rentInput.lines[0]!, account: '600.01.01.001' }] })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['account_wrong_kind'])
    assert.equal(r.entry, null)
    const missing = await recordExpense(f.clients, { ...rentInput, supplier: 'sup_nope' })
    assert.deepEqual(codes(missing.problems), ['supplier_not_found'])
    assert.equal(missing.plan, null)
    const noSupplier = await recordExpense(f.clients, { ...rentInput, supplier: undefined })
    assert.deepEqual(codes(noSupplier.problems), ['supplier_required'])
    assert.deepEqual(f.writes, [], 'not even the payable was opened')
  })
})

describe('recordSupplierPayment', () => {
  const payInput: RecordSupplierPaymentInput = { supplier: 'sup_kira', amount: 100000, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001', idempotency_key: 'po-1', reference: 'EFT 4411' }
  const owing = async () => {
    const f = setup()
    await recordExpense(f.clients, rentInput) // Kirci is owed 1.440,00
    f.writes.length = 0
    return f
  }

  it('pays part of what is owed, read from the payable\'s balance', async () => {
    const f = await owing()
    const r = await recordSupplierPayment(f.clients, payInput)
    assert.deepEqual(r.problems, [])
    assert.equal(r.plan!.owed, 144000)
    assert.equal(r.entry!.id, 'payout:po-1')
    assert.equal(r.entry!.source, 'bank')
    assert.equal(r.entry!.source_ref, 'EFT 4411')
    assertPostable(r.entry!, f.chart)
    assert.equal(sideOf(r.entry!, '320.01.001').debit, 100000)
    assert.deepEqual(ops(f), ['ledger.post'])
    assert.equal(f.payments.size, 0, 'pay-service is not called')
  })

  it('then the rest, then more than owed: the excess to advances paid', async () => {
    const f = await owing()
    await recordSupplierPayment(f.clients, payInput)
    const rest = await recordSupplierPayment(f.clients, { ...payInput, idempotency_key: 'po-2', amount: 44000 })
    assert.deepEqual(rest.problems, [])
    assert.equal(rest.plan!.owed, 44000)
    const over = await recordSupplierPayment(f.clients, { ...payInput, idempotency_key: 'po-3', amount: 30000 })
    assert.equal(over.plan!.owed, 0)
    assert.deepEqual(codes(over.problems), ['supplier_advances_will_open', 'advance_paid'])
    assert.equal(sideOf(over.entry!, '159.01.001').debit, 30000)
    assert.equal(over.entry!.flagged, true)
    assert.deepEqual(accountsOf(f.customers.get('sup_kira')!), ['320.01.001', '159.01.001'])
    assertPostable(over.entry!, f.chart)
  })

  it('pays all and more in one go', async () => {
    const f = await owing()
    const r = await recordSupplierPayment(f.clients, { ...payInput, amount: 200000 })
    assert.equal(sideOf(r.entry!, '320.01.001').debit, 144000)
    assert.equal(sideOf(r.entry!, '159.01.001').debit, 56000)
  })

  it('running twice posts once; the same key for another amount is a conflict', async () => {
    const f = await owing()
    const a = await recordSupplierPayment(f.clients, payInput)
    const b = await recordSupplierPayment(f.clients, payInput)
    assert.equal(b.entry!.id, a.entry!.id)
    assert.deepEqual(b.problems, [])
    assert.equal(f.writes.length, 1)
    const c = await recordSupplierPayment(f.clients, { ...payInput, amount: 99000 })
    assert.deepEqual(c.problems.map((p) => [p.code, p.blocking]), [['idempotency_conflict', true]])
    assert.equal(c.entry, null)
    assert.equal(f.writes.length, 1)
  })

  it('a USD payment of a USD debt at another rate: the payable at its carrying value, the difference to 656', async () => {
    const f = setup()
    await recordExpense(f.clients, hetznerInput) // 50.00 USD at 34.5612: 1.728,06 TL
    const r = await recordSupplierPayment(f.clients, { ...payInput, supplier: 'sup_hetzner', amount: 5000, currency: 'USD', rate: '35', cash_account: '102.02.001' })
    assert.deepEqual(r.problems.map((p) => [p.code, p.blocking]), [['fx_difference', false]])
    assert.equal(r.plan!.owed, 5000)
    assertPostable(r.entry!, f.chart)
    assert.deepEqual(sideOf(r.entry!, '320.02.001'), { debit: 172806, credit: 0 })
    assert.deepEqual(sideOf(r.entry!, '102.02.001'), { debit: 0, credit: 175000 })
    assert.deepEqual(sideOf(r.entry!, '656.01'), { debit: 2194, credit: 0 })
  })

  it('a TL payment of a USD debt at its booked value pays it off, nothing to advances', async () => {
    const f = setup()
    await recordExpense(f.clients, hetznerInput)
    const r = await recordSupplierPayment(f.clients, { ...payInput, supplier: 'sup_hetzner', amount: 172806, settle_currency: 'USD' })
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
    assert.equal(r.plan!.remainder, 0)
    assert.deepEqual(sideOf(r.entry!, '320.02.001'), { debit: 172806, credit: 0 })
    assert.equal(r.entry!.lines.length, 2)
    const left = await f.clients.ledger.balance('320.02.001', '2026-11-30', { currency: 'USD' })
    assert.equal(left.books, 0, 'no dollars left on the payable')
  })

  it('a TL payment of a USD debt at the day\'s rate: the payable at its carrying value, the extra TL is an exchange loss', async () => {
    const f = setup()
    await recordExpense(f.clients, hetznerInput)
    const r = await recordSupplierPayment(f.clients, { ...payInput, supplier: 'sup_hetzner', amount: 180000, settle_currency: 'USD', settle_rate: '36' })
    assert.deepEqual(r.problems.map((p) => [p.code, p.blocking]), [['fx_difference', false]])
    assertPostable(r.entry!, f.chart)
    assert.equal(r.plan!.remainder, 0)
    assert.deepEqual(sideOf(r.entry!, '320.02.001'), { debit: 172806, credit: 0 })
    assert.deepEqual(sideOf(r.entry!, '656.01'), { debit: 7194, credit: 0 })
  })

  it('a TL payment of more than the USD debt: the rest to advances in TL, flagged', async () => {
    const f = setup()
    await recordExpense(f.clients, hetznerInput)
    const r = await recordSupplierPayment(f.clients, { ...payInput, supplier: 'sup_hetzner', amount: 200000, settle_currency: 'USD' })
    assertPostable(r.entry!, f.chart)
    assert.equal(r.plan!.remainder, 27194)
    assert.equal(r.entry!.flagged, true)
  })

  it('a partner paid the supplier: the payable comes off, the company owes the partner (331)', async () => {
    const f = await owing()
    const r = await recordSupplierPayment(f.clients, { ...payInput, cash_account: '331.01' })
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
    assert.deepEqual(sideOf(r.entry!, '320.01.001'), { debit: 100000, credit: 0 })
    assert.deepEqual(sideOf(r.entry!, '331.01'), { debit: 0, credit: 100000 })
  })

  it('a TL payment naming a currency the supplier is not owed in is refused', async () => {
    const f = await owing()
    const r = await recordSupplierPayment(f.clients, { ...payInput, settle_currency: 'EUR' })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['supplier_not_owed_in_currency'])
    assert.deepEqual(f.writes, [])
  })

  it('writes nothing when blocked, without a key, or for an unknown supplier', async () => {
    const f = await owing()
    assert.deepEqual(codes((await recordSupplierPayment(f.clients, { ...payInput, cash_account: '770.01' })).problems), ['cash_account_not_cash'])
    assert.deepEqual(codes((await recordSupplierPayment(f.clients, { ...payInput, idempotency_key: '' })).problems), ['idempotency_key_required'])
    assert.deepEqual(codes((await recordSupplierPayment(f.clients, { ...payInput, supplier: 'sup_nope' })).problems), ['supplier_not_found'])
    const over = await recordSupplierPayment(f.clients, { ...payInput, amount: 200000, currency: 'USD', cash_account: '102.02.001' })
    assert.ok(codes(over.problems).includes('rate_required'))
    assert.deepEqual(f.writes, [], 'not even the advances account was opened')
  })
})
