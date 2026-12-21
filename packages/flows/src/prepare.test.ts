import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, chart, codes, landlord, namesilo, products, xyz, newco } from './__fixtures__/books.ts'
import { fakes } from './__fixtures__/fakes.ts'
import {
  prepareExpense, preparePayment, prepareSale, prepareSupplierPayment, recordExpense, recordPayment, recordSale, recordSupplierPayment,
  type RecordExpenseInput, type RecordPaymentInput, type RecordSaleInput,
} from './run.ts'
import * as testing from './testing.ts'

const setup = () => fakes({ chart, customers: [abc, xyz, newco, landlord, namesilo], products })

const saleInput: RecordSaleInput = {
  customer: 'cus_abc', lines: [{ product: 'prd_host', quantity: 1, unit_price: 100000 }], price_includes_vat: false,
  currency: 'TRY', date: '2026-11-20', idempotency_key: 'sale-1',
}
const payInput: RecordPaymentInput = { customer: 'cus_abc', amount: 120000, currency: 'TRY', date: '2026-11-21', cash_account: '102.01.001', idempotency_key: 'p-1' }
const rentInput: RecordExpenseInput = {
  supplier: 'sup_kira', lines: [{ description: 'Kira', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 120000 }],
  price_includes_vat: false, currency: 'TRY', date: '2026-11-20', document_no: 'K-1',
}

describe('prepare: the runners\' reads, nothing written', () => {
  it('prepareSale gives the plan recordSale then runs', async () => {
    const f = setup()
    const prep = await prepareSale(f.clients, { ...saleInput, customer: 'cus_new' })
    assert.deepEqual(codes(prep.problems), ['receivable_will_open'])
    assert.equal(prep.found, null)
    assert.deepEqual(f.writes, [])
    const r = await recordSale(f.clients, { ...saleInput, customer: 'cus_new' })
    assert.deepEqual(r.plan, prep.plan)
  })

  it('prepareSale finds the invoice a crashed run left, and says it will be reused', async () => {
    const f = setup()
    f.failNext('ledger', 'post')
    await assert.rejects(recordSale(f.clients, saleInput))
    f.writes.length = 0
    const prep = await prepareSale(f.clients, saleInput)
    assert.deepEqual(codes(prep.problems), ['invoice_reused'])
    assert.equal(prep.found!.entry, null)
    assert.deepEqual(f.writes, [])
  })

  it('prepareSale reports a missing customer without a plan', async () => {
    const f = setup()
    const prep = await prepareSale(f.clients, { ...saleInput, customer: 'cus_nope' })
    assert.deepEqual(codes(prep.problems), ['customer_not_found'])
    assert.equal(prep.plan, null)
  })

  it('preparePayment plans against the invoices as they were before a crashed run, writing nothing', async () => {
    const f = setup()
    const a = (await recordSale(f.clients, saleInput)).invoice!
    await recordSale(f.clients, { ...saleInput, idempotency_key: 'sale-2', lines: [{ product: 'prd_host', quantity: 1, unit_price: 50000 }] })
    f.failNext('ledger', 'post')
    await assert.rejects(recordPayment(f.clients, payInput))
    f.writes.length = 0
    const prep = await preparePayment(f.clients, payInput)
    assert.ok(prep.prior)
    assert.deepEqual([...prep.recorded], [[a.id, 120000]])
    assert.deepEqual(prep.plan!.allocations.map((x) => x.invoice_id), [a.id])
    assert.equal(prep.done, null)
    assert.deepEqual(f.writes, [])
    const r = await recordPayment(f.clients, payInput)
    assert.deepEqual(r.plan, prep.plan)
    const after = await preparePayment(f.clients, payInput)
    assert.equal(after.done!.entry.id, r.entry!.id)
    assert.equal(after.plan, null)
  })

  it('preparePayment plans without a key (a dry run)', async () => {
    const f = setup()
    await recordSale(f.clients, saleInput)
    f.writes.length = 0
    const { idempotency_key: _, ...noKey } = payInput
    const prep = await preparePayment(f.clients, noKey)
    assert.deepEqual(prep.problems, [])
    assert.equal(prep.plan!.allocations.length, 1)
    assert.deepEqual(f.writes, [])
    // the runner still refuses it
    const r = await recordPayment(f.clients, noKey as RecordPaymentInput)
    assert.deepEqual(codes(r.problems), ['idempotency_key_required'])
    assert.deepEqual(f.writes, [])
  })

  it('prepareExpense says when the supplier invoice is already in the books', async () => {
    const f = setup()
    const before = await prepareExpense(f.clients, rentInput)
    assert.deepEqual(before.problems, [])
    assert.equal(before.existing, null)
    assert.deepEqual(f.writes, [])
    await recordExpense(f.clients, rentInput)
    f.writes.length = 0
    const again = await prepareExpense(f.clients, rentInput)
    assert.deepEqual(codes(again.problems), ['already_recorded'])
    assert.equal(again.existing!.id, 'purchase:sup_kira:K-1')
    assert.deepEqual(f.writes, [])
  })

  it('prepareSupplierPayment reads what is owed; without a key it plans but does not look for an earlier run', async () => {
    const f = setup()
    await recordExpense(f.clients, rentInput)
    f.writes.length = 0
    const prep = await prepareSupplierPayment(f.clients, { supplier: 'sup_kira', amount: 200000, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001' })
    assert.equal(prep.plan!.owed, 144000)
    assert.equal(prep.plan!.remainder, 56000)
    assert.deepEqual(prep.plan!.open, [{ code: '159.01.001', name: 'Kirci AŞ', link_to_customer: true }])
    assert.deepEqual(f.writes, [])
    const r = await recordSupplierPayment(f.clients, { supplier: 'sup_kira', amount: 200000, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001', idempotency_key: 'po-1' })
    const done = await prepareSupplierPayment(f.clients, { supplier: 'sup_kira', amount: 200000, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001', idempotency_key: 'po-1' })
    assert.equal(done.done!.id, r.entry!.id)
  })
})

describe('@tallyroll/flows/testing', () => {
  it('exports the fakes and assertPostable', () => {
    assert.equal(typeof testing.fakes, 'function')
    assert.equal(typeof testing.assertPostable, 'function')
    assert.ok(testing.fakes({ chart: testing.chart, customers: [testing.abc], products: testing.products }).clients.ledger)
  })
})
