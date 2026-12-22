import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, hosting, landlord, newco, products, sideOf, xyz } from './__fixtures__/books.ts'
import { fakes } from './__fixtures__/fakes.ts'
import { planExpense } from './expense.ts'
import { tr } from './packs/tr.ts'
import { planPayment } from './payment.ts'
import {
  LedgerRefused, booksOpen, postInvoice, prepareExpense, preparePayment, prepareSale, prepareSupplierPayment, recordExpense, recordPayment, recordSale,
  recordSupplierPayment, unpostedInvoices, voidSale, type RecordPaymentInput, type RecordSaleInput,
} from './run.ts'
import { planInvoiceEntry, planSale } from './sale.ts'
import { planSupplierPayment } from './supplier-payment.ts'
import type { InvoiceLike } from './types.ts'

// An organization that keeps no books: its chart of accounts is empty (or its ledger is not there).

/** A product of an organization that keeps no books: a price, nothing under `books`. */
const plain = { id: 'prd_plain', name: 'Danışmanlık', metadata: { stripe: 'price_1' }, price_cents: 50000, currency: 'TRY' }
/** One that says its VAT rate, and nothing else. */
const taxed = { id: 'prd_taxed', name: 'Bakım', metadata: { books: { vat_rate: 20 } }, price_cents: 10000, currency: 'TRY' }

const setup = (o: { ledger?: 'absent' | 'forbidden' } = {}) =>
  fakes({ chart: [], customers: [abc, xyz, newco, landlord], products: [...products, plain, taxed], ...o })
const ops = (f: ReturnType<typeof setup>) => f.writes.map((w) => `${w.service}.${w.op}`)

const saleInput: RecordSaleInput = {
  customer: 'cus_new', lines: [{ product: 'prd_plain', quantity: 2 }], price_includes_vat: false,
  currency: 'TRY', date: '2026-11-20', idempotency_key: 'sale-1',
}
const payInput: RecordPaymentInput = { customer: 'cus_new', amount: 100000, currency: 'TRY', date: '2026-11-21', idempotency_key: 'p-1' }

describe('booksOpen', () => {
  it('is the chart: empty is not open, one account is', async () => {
    const f = setup()
    assert.equal(await booksOpen(f.clients), false)
    f.openBooks(chart)
    assert.equal(await booksOpen(f.clients), true)
  })

  it('a ledger that is not there counts as not open; one that refuses, does not answer or fails is an error', async () => {
    assert.equal(await booksOpen(setup({ ledger: 'absent' }).clients), false)
    await assert.rejects(booksOpen(setup({ ledger: 'forbidden' }).clients), LedgerRefused)
    const down = { accounts: async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }) } }
    await assert.rejects(booksOpen({ ledger: down }), /fetch failed/)
    const broken = { accounts: async () => { throw Object.assign(new Error('internal'), { status: 500 }) } }
    await assert.rejects(booksOpen({ ledger: broken }), /internal/)
  })
})

describe('a ledger that refuses (403)', () => {
  it('stops a sale, a payment and a void before anything is written', async () => {
    const f = setup({ ledger: 'forbidden' })
    const refused = (e: unknown) => e instanceof LedgerRefused && e.code === 'ledger_refused' && e.status === 403
    await assert.rejects(recordSale(f.clients, saleInput), refused)
    const raised = f.raiseInvoice(newco, 'TRY', [{ description: plain.name, quantity: 2, unit_price_cents: 50000, product_id: plain.id }])
    const before = f.writes.length
    await assert.rejects(recordPayment(f.clients, payInput), refused)
    await assert.rejects(voidSale(f.clients, { invoice: raised.id, reason: 'yanlış' }), refused)
    assert.equal(f.writes.length, before)
    assert.equal(f.invoices.get(raised.id)!.status, 'finalized')
  })
})

describe('a sale with the books not open', () => {
  it('raises and finalizes the invoice, posts nothing, opens and links nothing', async () => {
    const f = setup()
    const r = await recordSale(f.clients, saleInput)
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.problems[0]!.blocking, false)
    assert.equal(r.entry, null)
    assert.equal(r.invoice!.status, 'finalized')
    assert.deepEqual(r.invoice!.lines.map((l) => [l.description, l.quantity, l.unit_price_cents]), [['Danışmanlık', 2, 50000]], 'no VAT line for a product with no rate')
    assert.equal(r.invoice!.total_cents, 100000)
    assert.deepEqual(ops(f), ['invoice.create', 'invoice.finalize'])
    assert.equal(f.entries.size, 0)
    assert.deepEqual(f.customers.get('cus_new')!.metadata, {}, 'no receivable linked')
    assert.deepEqual(r.plan!.entry.lines, [])
    assert.deepEqual(r.plan!.open, [])
  })

  it('a product\'s VAT rate makes the KDV line; the customer\'s own accounts are not looked at', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, customer: 'cus_abc', lines: [{ product: 'prd_taxed', quantity: 1 }, { product: 'prd_host', quantity: 1, unit_price: 1000 }] })
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.deepEqual(r.invoice!.lines.map((l) => [l.description, l.unit_price_cents]), [['Bakım', 10000], ['Sunucu barındırma', 1000], ['KDV %20', 2200]])
    assert.equal(r.invoice!.total_cents, 13200)
  })

  it('a foreign sale needs no rate', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, currency: 'USD', lines: [{ description: 'Consulting', quantity: 1, unit_price: 2000 }] })
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.invoice!.currency, 'USD')
  })

  it('still blocks on what is wrong with the sale itself, and writes nothing then', async () => {
    const f = setup()
    const blocked = async (input: Partial<RecordSaleInput>) => codes((await recordSale(f.clients, { ...saleInput, ...input })).problems.filter((p) => p.blocking))
    assert.deepEqual(await blocked({ lines: [{ description: 'x', vat_rate: 18, quantity: 1, unit_price: 100 }] }), ['bad_vat_rate'])
    assert.deepEqual(await blocked({ currency: 'usd', lines: [{ description: 'x', quantity: 1, unit_price: 100 }] }), ['bad_currency'])
    assert.deepEqual(await blocked({ lines: [{ product: 'prd_plain', quantity: 0 }] }), ['bad_quantity'])
    assert.deepEqual(f.writes, [])
  })

  it('a retry finds its invoice by its customer, lines and date, and writes nothing', async () => {
    const f = setup()
    const a = await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, saleInput)
    assert.equal(b.invoice!.id, a.invoice!.id)
    assert.deepEqual(codes(b.problems), ['books_off', 'invoice_reused'])
    assert.equal(f.invoices.size, 1)
    assert.deepEqual(ops(f), ['invoice.create', 'invoice.finalize'])
  })

  it('a retry after a crash before finalizing finalizes the draft it left', async () => {
    const f = setup()
    f.failNext('invoice', 'finalize')
    await assert.rejects(recordSale(f.clients, saleInput))
    const r = await recordSale(f.clients, saleInput)
    assert.equal(f.invoices.size, 1)
    assert.equal(r.invoice!.status, 'finalized')
  })

  it('the risk left: the same sale on the same day under another key is taken for the first', async () => {
    const f = setup()
    const a = await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, { ...saleInput, idempotency_key: 'sale-2' })
    assert.equal(b.invoice!.id, a.invoice!.id)
    assert.deepEqual(codes(b.problems), ['books_off', 'invoice_reused'])
    const c = await recordSale(f.clients, { ...saleInput, idempotency_key: 'sale-3', date: '2026-11-21' })
    assert.notEqual(c.invoice!.id, a.invoice!.id, 'another day is another sale')
  })

  it('works the same against a ledger that is not there, and touches it no further', async () => {
    const f = setup({ ledger: 'absent' })
    const r = await recordSale(f.clients, saleInput)
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.invoice!.status, 'finalized')
    const again = await recordSale(f.clients, saleInput)
    assert.equal(again.invoice!.id, r.invoice!.id, 'the retry did not ask the ledger for an entry')
  })

  it('prepareSale gives the plan recordSale runs, and says the books are not open', async () => {
    const f = setup()
    const prep = await prepareSale(f.clients, saleInput)
    assert.equal(prep.books, false)
    assert.deepEqual(codes(prep.problems), ['books_off'])
    assert.deepEqual(f.writes, [])
    assert.deepEqual((await recordSale(f.clients, saleInput)).plan, prep.plan)
  })

  it('opening the books later: the invoice is unposted, and posts', async () => {
    const f = setup()
    const sold = await recordSale(f.clients, { ...saleInput, customer: 'cus_abc', lines: [{ product: 'prd_host', quantity: 1, unit_price: 100000 }] })
    assert.deepEqual(await unpostedInvoices(f.clients), [])
    f.openBooks(chart)
    const [u, ...rest] = await unpostedInvoices(f.clients)
    assert.deepEqual(rest, [])
    assert.equal(u!.invoice.id, sold.invoice!.id)
    assert.deepEqual(u!.problems, [])
    const r = await postInvoice(f.clients, sold.invoice!.id)
    assert.deepEqual(r.problems, [])
    assert.equal(r.entry!.id, `sale:${sold.invoice!.id}`)
    assert.equal(r.entry!.date, '2026-11-20')
    assert.equal(sideOf(r.entry!, '120.01.01.003').debit, 120000)
    assertPostable(r.entry!, f.chart)
    assert.deepEqual(await unpostedInvoices(f.clients), [])
  })
})

describe('a payment with the books not open', () => {
  /** Two invoices of Newco, 1.000,00 and 600,00 TL, raised with the books not open. */
  const twoInvoices = async () => {
    const f = setup()
    const a = (await recordSale(f.clients, { ...saleInput, idempotency_key: 'a' })).invoice!
    const b = (await recordSale(f.clients, { ...saleInput, idempotency_key: 'b', lines: [{ product: 'prd_plain', quantity: 1, unit_price: 60000 }] })).invoice!
    f.writes.length = 0
    return { f, a, b }
  }

  it('charges and records it on the invoices, oldest first; no cash account, no entry', async () => {
    const { f, a, b } = await twoInvoices()
    const r = await recordPayment(f.clients, { ...payInput, amount: 130000 })
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.entry, null)
    assert.equal(r.payment!.amount_cents, 130000)
    assert.deepEqual(r.invoices.map((i) => [i.id, i.status, i.amount_paid_cents]), [[a.id, 'paid', 100000], [b.id, 'finalized', 30000]])
    assert.deepEqual(ops(f), ['pay.charge', 'invoice.recordPayment', 'invoice.recordPayment'])
    assert.equal(f.entries.size, 0)
    assert.deepEqual(f.chart, [])
  })

  it('pays the invoices named', async () => {
    const { f, b } = await twoInvoices()
    const r = await recordPayment(f.clients, { ...payInput, amount: 60000, invoice_ids: [b.id] })
    assert.deepEqual(r.invoices.map((i) => [i.id, i.status]), [[b.id, 'paid']])
  })

  it('an amount that settles no invoice blocks, before anything is charged', async () => {
    const { f } = await twoInvoices()
    const r = await recordPayment(f.clients, { ...payInput, amount: 170000 })
    assert.deepEqual(codes(r.problems), ['books_off', 'payment_unallocated'])
    assert.equal(r.problems[1]!.blocking, true)
    assert.equal(r.payment, null)
    assert.deepEqual(f.writes, [])
    const none = await recordPayment(f.clients, { ...payInput, customer: 'cus_xyz', amount: 1000 })
    assert.deepEqual(codes(none.problems), ['books_off', 'payment_unallocated'], 'a customer with nothing open')
    assert.deepEqual(f.writes, [])
  })

  it('running twice charges once and records each invoice payment once', async () => {
    const { f } = await twoInvoices()
    const one = await recordPayment(f.clients, { ...payInput, amount: 160000 })
    const two = await recordPayment(f.clients, { ...payInput, amount: 160000 })
    assert.equal(two.payment!.id, one.payment!.id)
    assert.deepEqual(two.invoices.map((i) => i.status), ['paid', 'paid'])
    assert.equal(f.payments.size, 1)
    assert.equal(f.transactions.length, 2)
    assert.deepEqual(ops(f), ['pay.charge', 'invoice.recordPayment', 'invoice.recordPayment'], 'the retry wrote nothing')
  })

  it('a retry after a crash between invoice payments finishes the same allocation', async () => {
    const { f, a, b } = await twoInvoices()
    f.failNext('invoice', 'recordPayment', 1)
    await assert.rejects(recordPayment(f.clients, { ...payInput, amount: 130000 }))
    assert.equal(f.transactions.length, 1)
    const r = await recordPayment(f.clients, { ...payInput, amount: 130000 })
    assert.deepEqual(r.plan!.allocations.map((x) => [x.invoice_id, x.amount]), [[a.id, 100000], [b.id, 30000]])
    assert.equal(f.transactions.length, 2)
    assert.equal(f.payments.size, 1)
    assert.equal(f.entries.size, 0)
  })

  it('preparePayment says the books are not open and writes nothing', async () => {
    const { f, a } = await twoInvoices()
    const prep = await preparePayment(f.clients, payInput)
    assert.equal(prep.books, false)
    assert.deepEqual(codes(prep.problems), ['books_off'])
    assert.deepEqual(prep.plan!.allocations.map((x) => x.invoice_id), [a.id])
    assert.deepEqual(f.writes, [])
  })

  it('with the books open the cash account is still required', async () => {
    const f = fakes({ chart, customers: [abc], products })
    const r = await recordPayment(f.clients, { ...payInput, customer: 'cus_abc' })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['account_unknown'])
    assert.deepEqual(f.writes, [])
  })
})

describe('what needs the books', () => {
  it('postInvoice is a blocking books_off; unpostedInvoices is empty', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'TRY', [{ description: hosting.name, quantity: 1, unit_price_cents: 10000, product_id: hosting.id }])
    const r = await postInvoice(f.clients, raised.id)
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.problems[0]!.blocking, true)
    assert.equal(r.entry, null)
    assert.deepEqual(await unpostedInvoices(f.clients), [])
    await assert.rejects(unpostedInvoices(setup({ ledger: 'forbidden' }).clients), LedgerRefused)
    assert.deepEqual(f.writes, [])
  })

  it('an expense and a supplier payment, and their dry runs, are a blocking books_off and write nothing', async () => {
    for (const ledger of [undefined, 'absent'] as const) {
      const f = setup(ledger ? { ledger } : {})
      const expense = { supplier: 'sup_kira', lines: [{ description: 'Kira', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 120000 }], price_includes_vat: false, currency: 'TRY', date: '2026-11-20', document_no: 'K-1' }
      const payout = { supplier: 'sup_kira', amount: 120000, currency: 'TRY', date: '2026-11-21', cash_account: '102.01.001', idempotency_key: 'o-1' }
      for (const r of [await prepareExpense(f.clients, expense), await recordExpense(f.clients, expense), await prepareSupplierPayment(f.clients, payout), await recordSupplierPayment(f.clients, payout)]) {
        assert.deepEqual(codes(r.problems), ['books_off'])
        assert.equal(r.problems[0]!.blocking, true)
        assert.equal(r.plan, null)
      }
      assert.deepEqual(f.writes, [])
      assert.deepEqual(f.customers.get('sup_kira')!.metadata, landlord.metadata, 'no defaults remembered')
    }
  })
})

describe('the planners take the fact as input', () => {
  const sale = { customer: newco, price_includes_vat: false, currency: 'TRY', date: '2026-11-20', functional_currency: 'TRY', chart: [] }

  it('planSale: no entry, no account, a free line with no account', () => {
    const plan = planSale(tr, { ...sale, books: false, lines: [{ description: 'x', quantity: 1, unit_price: 1000, vat_rate: 10 }, { description: 'y', quantity: 1, unit_price: 500 }] })
    assert.deepEqual(codes(plan.problems), ['books_off'])
    assert.deepEqual(plan.invoice!.lines.map((l) => [l.description, l.unit_price_cents]), [['x', 1000], ['y', 500], ['KDV %10', 100]])
    assert.deepEqual(plan.entry.lines, [])
    assert.deepEqual(plan.totals, { net: 1500, vat: 100, gross: 1600, functional_gross: 0 })
    const open = planSale(tr, { ...sale, lines: [{ description: 'y', quantity: 1, unit_price: 500 }] })
    assert.deepEqual(codes(open.problems), ['line_no_account', 'bad_vat_rate', 'receivable_will_open'], 'with the books open both are required')
  })

  it('planSale: VAT-inclusive prices split as with books', () => {
    const plan = planSale(tr, { ...sale, books: false, price_includes_vat: true, lines: [{ product: taxed, quantity: 1, unit_price: 12000 }] })
    assert.deepEqual(plan.invoice!.lines.map((l) => l.unit_price_cents), [10000, 2000])
  })

  it('planPayment: allocations only; a remainder blocks', () => {
    const inv: InvoiceLike = { id: 'i1', number: 1, status: 'finalized', customer_id: newco.id, currency: 'TRY', lines: [], total_cents: 1000, amount_paid_cents: 0, issued_at: 1 }
    const base = { customer: newco, currency: 'TRY', date: '2026-11-21', open_invoices: [inv], chart: [], functional_currency: '', books: false }
    const plan = planPayment(tr, { ...base, amount: 1000 })
    assert.deepEqual(codes(plan.problems), ['books_off'])
    assert.deepEqual(plan.allocations.map((a) => [a.invoice_id, a.amount, a.settles]), [['i1', 1000, true]])
    assert.deepEqual(plan.entry.lines, [])
    assert.equal(plan.entry.flagged, undefined)
    assert.deepEqual(codes(planPayment(tr, { ...base, amount: 1500 }).problems), ['books_off', 'payment_unallocated'])
  })

  it('planInvoiceEntry, planExpense, planSupplierPayment: a blocking books_off', () => {
    const inv: InvoiceLike = { id: 'i1', number: 1, status: 'finalized', customer_id: abc.id, currency: 'TRY', lines: [], total_cents: 1000, amount_paid_cents: 0, issued_at: 1 }
    const plans = [
      planInvoiceEntry(tr, { invoice: inv, customer: abc, products: [], chart: [], functional_currency: 'TRY', books: false }),
      planExpense(tr, { supplier: landlord, lines: [], price_includes_vat: false, currency: 'TRY', date: '2026-11-20', chart: [], functional_currency: 'TRY', books: false }),
      planSupplierPayment(tr, { supplier: landlord, amount: 1, currency: 'TRY', date: '2026-11-20', cash_account: '102.01.001', owed: 0, chart: [], functional_currency: 'TRY', books: false }),
    ]
    for (const plan of plans) {
      assert.deepEqual(plan.problems.map((p) => [p.code, p.blocking]), [['books_off', true]])
      assert.deepEqual(plan.entry.lines, [])
      assert.deepEqual(plan.open, [])
    }
  })
})
