import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, book, chart, codes, exempt, hosting, invoiceOf, newco, pkg, products, sideOf, training } from './__fixtures__/books.ts'
import { tr } from './packs/tr.ts'
import { planInvoiceEntry, planSale, type InvoiceEntryInput } from './sale.ts'
import type { InvoiceLike, PlannedInvoiceLine } from './types.ts'

const entryFor = (invoice: InvoiceLike, over: Partial<InvoiceEntryInput> = {}) =>
  planInvoiceEntry(tr, { invoice, customer: abc, products, chart, functional_currency: 'TRY', ...over })

const p = (product: { id: string; name: string }, quantity: number, unit: number): PlannedInvoiceLine => ({ description: product.name, quantity, unit_price_cents: unit, product_id: product.id })
const kdv = (rate: number, vat: number): PlannedInvoiceLine => ({ description: `KDV %${rate}`, quantity: 1, unit_price_cents: vat })

describe('planInvoiceEntry', () => {
  it('books an invoice made by planSale exactly as planSale would', () => {
    for (const price_includes_vat of [false, true]) {
      const sale = planSale(tr, {
        customer: abc, price_includes_vat, currency: 'TRY', date: '2026-11-20', functional_currency: 'TRY', chart,
        lines: [
          { product: hosting, quantity: 2, unit_price: 50000 },
          { product: training, quantity: 1, unit_price: 30001 },
          { product: book, quantity: 3, unit_price: 999 },
          { product: exempt, quantity: 1, unit_price: 5000 },
        ],
      })
      const invoice = invoiceOf('inv_1', abc, 'TRY', sale.invoice!.lines, { number: 42 })
      const plan = entryFor(invoice)
      assert.deepEqual(plan.problems, [])
      assertPostable(plan.entry)
      assert.deepEqual(plan.entry.lines, sale.entry.lines)
      assert.equal(plan.entry.id, 'sale:inv_1')
      assert.equal(plan.entry.source_ref, '42')
      assert.equal(plan.entry.date, '2026-11-20')
      assert.equal(plan.entry.source, 'invoice_out')
    }
  })

  it('books a USD invoice made by planSale, given the rate', () => {
    const sale = planSale(tr, { customer: abc, price_includes_vat: false, currency: 'USD', rate: '34.5612', date: '2026-11-20', functional_currency: 'TRY', chart, lines: [{ product: pkg, quantity: 1 }] })
    const invoice = invoiceOf('inv_u', abc, 'USD', sale.invoice!.lines)
    assert.deepEqual(codes(entryFor(invoice).problems), ['rate_required'])
    const plan = entryFor(invoice, { overrides: { rate: '34.5612' } })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.entry.lines, sale.entry.lines)
  })

  it('an invoice with no VAT line (billing-service) blocks until told whether prices include VAT', () => {
    const invoice = invoiceOf('inv_b', abc, 'TRY', [p(hosting, 1, 12000)])
    const blocked = entryFor(invoice)
    assert.deepEqual(codes(blocked.problems), ['vat_line_missing'])
    const plan = entryFor(invoice, { overrides: { price_includes_vat: true } })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '600.01.02.002').credit, 10000)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 2000)
    assert.equal(sideOf(plan.entry, '120.01.01.003').debit, 12000)
  })

  it('a 0 % product needs no VAT line', () => {
    const plan = entryFor(invoiceOf('inv_0', abc, 'TRY', [p(exempt, 2, 5000)]))
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
  })

  it('a line with neither product nor VAT pattern blocks, unless an override maps it', () => {
    const invoice = invoiceOf('inv_x', abc, 'TRY', [{ description: 'Danışmanlık', quantity: 1, unit_price_cents: 10000 }, kdv(20, 2000)])
    const blocked = entryFor(invoice)
    assert.deepEqual(codes(blocked.problems), ['line_unmapped', 'vat_line_orphan'])
    assert.equal(blocked.problems[0]!.line, 0)
    assert.match(blocked.problems[1]!.message, /391\.01\.01\.020/)
    const plan = entryFor(invoice, { overrides: { lines: { 0: { account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.020' } } } })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '600.01.01.001').credit, 10000)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 2000)
  })

  it('an override wins over the product', () => {
    const invoice = invoiceOf('inv_o', abc, 'TRY', [p(hosting, 1, 10000), kdv(10, 1000)])
    const plan = entryFor(invoice, { overrides: { lines: { 0: { account: '600.01.01.001', vat_rate: 10, vat_account: '391.01.01.010' } } } })
    assert.deepEqual(plan.problems, [])
    assert.equal(sideOf(plan.entry, '600.01.01.001').credit, 10000)
    assert.equal(sideOf(plan.entry, '391.01.01.010').credit, 1000)
  })

  it('books the VAT the invoice says, and warns when it is not the rate', () => {
    const invoice = invoiceOf('inv_v', abc, 'TRY', [p(hosting, 1, 10000), kdv(20, 1800)])
    const plan = entryFor(invoice)
    assert.deepEqual(plan.problems.map((x) => [x.code, x.blocking]), [['vat_differs', false]])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 1800)
  })

  it('opens a receivable for a customer that has none', () => {
    const invoice = invoiceOf('inv_n', newco, 'TRY', [p(exempt, 1, 100)])
    const plan = entryFor(invoice, { customer: newco })
    assert.deepEqual(codes(plan.problems), ['receivable_will_open'])
    assert.equal(plan.entry.lines[0]!.account, '120.01.01.008')
  })

  const blockers: Array<[string, InvoiceLike, Partial<InvoiceEntryInput>, string[]]> = [
    ['a draft', invoiceOf('i', abc, 'TRY', [p(exempt, 1, 100)], { status: 'draft', number: null }), {}, ['invoice_not_postable']],
    ['a void invoice', invoiceOf('i', abc, 'TRY', [p(exempt, 1, 100)], { status: 'void' }), {}, ['invoice_not_postable']],
    ['another customer\'s invoice', invoiceOf('i', newco, 'TRY', [p(exempt, 1, 100)]), {}, ['invoice_other_customer']],
    ['no issue date', invoiceOf('i', abc, 'TRY', [p(exempt, 1, 100)], { issued_at: null }), {}, ['bad_date']],
    ['a product that is gone', invoiceOf('i', abc, 'TRY', [{ ...p(exempt, 1, 100), product_id: 'prd_gone' }]), {}, ['product_not_found']],
    ['a product without books', invoiceOf('i', abc, 'TRY', [p(exempt, 1, 100)]), { products: [{ ...exempt, metadata: {} }] }, ['product_no_account', 'product_no_vat_rate']],
    ['one VAT line over two VAT accounts', invoiceOf('i', abc, 'TRY', [p(hosting, 1, 100), { ...p(training, 1, 100) }, kdv(20, 40)]),
      { products: [hosting, { ...training, metadata: { books: { account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.001' } } }] }, ['vat_account_ambiguous']],
    ['a total that does not add up', { ...invoiceOf('i', abc, 'TRY', [p(exempt, 1, 100)]), total_cents: 150 }, {}, ['totals_differ']],
  ]
  for (const [name, invoice, over, want] of blockers) {
    it(`blocks on ${name}`, () => {
      const plan = entryFor(invoice, over)
      assert.deepEqual(codes(plan.problems.filter((x) => x.blocking)), want)
      const d = plan.entry.lines.reduce((s, l) => s + l.debit, 0)
      const c = plan.entry.lines.reduce((s, l) => s + l.credit, 0)
      assert.equal(d, c, 'even a partial entry balances')
    })
  }
})
