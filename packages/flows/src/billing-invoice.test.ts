import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, hosting, invoiceOf, products, sideOf, training } from './__fixtures__/books.ts'
import { fakes } from './__fixtures__/fakes.ts'
import { readBillingLine } from './billing-lines.ts'
import { tr } from './packs/tr.ts'
import { postInvoice, unpostedInvoices } from './run.ts'
import { planInvoiceEntry, type InvoiceEntryInput } from './sale.ts'
import type { InvoiceLike, PlannedInvoiceLine, ProductLike } from './types.ts'

// A plan's catalog product as the plan screens write it: SKU = the plan's code, KDV-inclusive price.
const sub = (id: string, sku: string, books: Record<string, unknown>, price: { cents: number; currency: string }): ProductLike => ({
  id, sku, name: sku, price_cents: price.cents, currency: price.currency, metadata: { books: { subscription: true, ...books } },
})
const serverPro = sub('prd_sp', 'server-pro', { account: '600.01.02.002', vat_rate: 20, vat_account: '391.01.01.020', price_includes_vat: true }, { cents: 120000, currency: 'TRY' })
const serverUsd = sub('prd_su', 'server-usd', { account: '600.09.001', vat_rate: 20, vat_account: '391.01.01.020', price_includes_vat: true }, { cents: 2400, currency: 'USD' })
const team = sub('prd_team', 'team', { account: '600.01.02.002', vat_rate: 20, vat_account: '391.01.01.020', price_includes_vat: true }, { cents: 60000, currency: 'TRY' })
/** A usage metric's product: SKU = the metric's code. */
const apiCalls = sub('prd_api', 'api-calls', { account: '600.01.01.001', vat_rate: 10, vat_account: '391.01.01.010', price_includes_vat: true }, { cents: 11, currency: 'TRY' })
/** The same metric, with nothing said about VAT in its price. */
const apiUnsaid = sub('prd_api', 'api-calls', { account: '600.01.01.001', vat_rate: 10, vat_account: '391.01.01.010' }, { cents: 11, currency: 'TRY' })
const subs = [serverPro, serverUsd, team, apiCalls]

/** billing-service's lines (`closeOne`): no product, no tax line. */
const base = (code: string, amount: number): PlannedInvoiceLine => ({ description: `${code} base fee`, quantity: 1, unit_price_cents: amount })
const usage = (code: string, quantity: number, unit: number, agg = 'sum'): PlannedInvoiceLine => ({ description: `${code} (${quantity} ${agg})`, quantity, unit_price_cents: unit })
const kdv = (rate: number, vat: number): PlannedInvoiceLine => ({ description: `KDV %${rate}`, quantity: 1, unit_price_cents: vat })

const entryFor = (invoice: InvoiceLike, over: Partial<InvoiceEntryInput> = {}) =>
  planInvoiceEntry(tr, { invoice, customer: abc, products: [...products, ...subs], chart, functional_currency: 'TRY', ...over })

const credits = (plan: { entry: { lines: Array<{ credit: number }> } }) => plan.entry.lines.reduce((s, l) => s + l.credit, 0)

describe('readBillingLine', () => {
  it('reads billing-service\'s base-fee and usage lines, and nothing else', () => {
    assert.deepEqual(readBillingLine({ description: 'server-pro base fee', product_id: null }), { sku: 'server-pro', kind: 'base_fee' })
    assert.deepEqual(readBillingLine({ description: 'api-calls (1250 sum)', product_id: null }), { sku: 'api-calls', kind: 'usage' })
    assert.deepEqual(readBillingLine({ description: 'storage gb (12.5 max)', product_id: null }), { sku: 'storage gb', kind: 'usage' })
    assert.deepEqual(readBillingLine({ description: 'seats (3 count)', product_id: null }), { sku: 'seats', kind: 'usage' })
    assert.equal(readBillingLine({ description: 'server-pro base fee', product_id: 'prd_sp' }), null)
    assert.equal(readBillingLine({ description: 'KDV %20', product_id: null }), null)
    assert.equal(readBillingLine({ description: 'Danışmanlık', product_id: null }), null)
    assert.equal(readBillingLine({ description: 'api-calls (many sum)', product_id: null }), null)
  })
})

describe('planInvoiceEntry: billing-service invoices', () => {
  it('a base fee for a KDV-inclusive subscription posts 120 / revenue net / 391 VAT', () => {
    const invoice = invoiceOf('inv_s', abc, 'TRY', [base('server-pro', 120000)])
    const plan = entryFor(invoice)
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '120.01.01.003').debit, 120000)
    assert.equal(sideOf(plan.entry, '600.01.02.002').credit, 100000)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 20000)
    assert.equal(credits(plan), invoice.total_cents)
  })

  it('a USD subscription asks for its rate, then posts at it', () => {
    const invoice = invoiceOf('inv_su', abc, 'USD', [base('server-usd', 2400)])
    assert.deepEqual(codes(entryFor(invoice).problems), ['rate_required'])
    const plan = entryFor(invoice, { overrides: { rate: '34.5612' } })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    const amount = (code: string) => plan.entry.lines.find((l) => l.account === code)?.amount
    assert.equal(amount('120.01.01.003'), 2400)
    assert.equal(amount('600.09.001'), 2000)
    assert.equal(amount('391.01.01.020'), 400)
  })

  it('a base fee and a usage line on two products at different rates', () => {
    const invoice = invoiceOf('inv_m', abc, 'TRY', [base('team', 60000), usage('api-calls', 1250, 11)])
    const plan = entryFor(invoice)
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '600.01.02.002').credit, 50000)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 10000)
    assert.equal(sideOf(plan.entry, '600.01.01.001').credit, 12500)
    assert.equal(sideOf(plan.entry, '391.01.01.010').credit, 1250)
    assert.equal(sideOf(plan.entry, '120.01.01.003').debit, 73750)
    assert.equal(credits(plan), invoice.total_cents)
  })

  it('a product that does not say its price includes VAT still blocks on its own line', () => {
    const invoice = invoiceOf('inv_u', abc, 'TRY', [base('team', 60000), usage('api-calls', 1250, 11)])
    const plan = entryFor(invoice, { products: [team, apiUnsaid] })
    assert.deepEqual(codes(plan.problems), ['vat_line_missing'])
    assert.equal(plan.problems[0]!.line, 1)
    assert.deepEqual(entryFor(invoice, { products: [team, apiUnsaid], overrides: { price_includes_vat: true } }).problems, [])
  })

  it('an explicit price_includes_vat: false wins over the product', () => {
    const plan = entryFor(invoiceOf('inv_f', abc, 'TRY', [base('server-pro', 120000)]), { overrides: { price_includes_vat: false } })
    assert.deepEqual(codes(plan.problems), ['vat_line_missing'])
  })

  it('a code with no product stays unmapped', () => {
    const plan = entryFor(invoiceOf('inv_n', abc, 'TRY', [base('nobody', 1000)]))
    assert.deepEqual(codes(plan.problems), ['line_unmapped'])
    assert.match(plan.problems[0]!.message, /"nobody"/)
  })

  it('a product without books gives the product problems', () => {
    const bare = { ...serverPro, metadata: { books: { subscription: true } } }
    const plan = entryFor(invoiceOf('inv_b', abc, 'TRY', [base('server-pro', 120000)]), { products: [bare] })
    assert.deepEqual(codes(plan.problems), ['product_no_account', 'product_no_vat_rate'])
  })

  it('an override on the line wins over the SKU', () => {
    const invoice = invoiceOf('inv_o', abc, 'TRY', [base('server-pro', 120000)])
    const plan = entryFor(invoice, { overrides: { price_includes_vat: true, lines: { 0: { account: '600.01.01.001', vat_rate: 10, vat_account: '391.01.01.010' } } } })
    assert.deepEqual(plan.problems, [])
    assert.equal(sideOf(plan.entry, '391.01.01.010').credit, 10909)
  })

  it('mixed: an inclusive subscription beside a product line with its own VAT line balances', () => {
    const invoice = invoiceOf('inv_x', abc, 'TRY', [base('server-pro', 120000), { description: training.name, quantity: 1, unit_price_cents: 10000, product_id: training.id }, kdv(10, 1000)])
    const plan = entryFor(invoice)
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 20000)
    assert.equal(sideOf(plan.entry, '391.01.01.010').credit, 1000)
    assert.equal(credits(plan), invoice.total_cents)
  })

  it('mixed at one rate: a VAT line for that rate is the invoice\'s figure, and the difference is said', () => {
    const invoice = invoiceOf('inv_y', abc, 'TRY', [base('server-pro', 120000), { description: hosting.name, quantity: 1, unit_price_cents: 10000, product_id: hosting.id }, kdv(20, 2000)])
    const plan = entryFor(invoice)
    assert.deepEqual(plan.problems.map((x) => [x.code, x.blocking]), [['vat_differs', false]])
    assertPostable(plan.entry)
    assert.equal(credits(plan), invoice.total_cents)
  })
})

describe('postInvoice and unpostedInvoices: billing-service invoices', () => {
  const setup = () => fakes({ chart, customers: [abc], products: [...products, ...subs] })

  it('a TRY subscription invoice needs nothing; a USD one asks for its rate', async () => {
    const f = setup()
    let lookups = 0
    const bySku = f.clients.catalog.getBySku.bind(f.clients.catalog)
    f.clients.catalog.getBySku = (sku) => (lookups++, bySku(sku))
    const lira = f.raiseInvoice(abc, 'TRY', [base('team', 60000), usage('api-calls', 1250, 11)])
    const lira2 = f.raiseInvoice(abc, 'TRY', [base('team', 60000)])
    const dollar = f.raiseInvoice(abc, 'USD', [base('server-usd', 2400)])
    const shown = new Map((await unpostedInvoices(f.clients)).map((u) => [u.invoice.id, codes(u.problems)]))
    assert.deepEqual(shown.get(lira.id), [])
    assert.deepEqual(shown.get(lira2.id), [])
    assert.deepEqual(shown.get(dollar.id), ['rate_required'])
    assert.equal(lookups, 3, 'each code looked up once per run')
  })

  it('posts a subscription invoice from its products, once', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'TRY', [base('server-pro', 120000)])
    const r = await postInvoice(f.clients, raised.id)
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
    assert.equal(sideOf(r.entry!, '600.01.02.002').credit, 100000)
    assert.equal(sideOf(r.entry!, '391.01.01.020').credit, 20000)
    await postInvoice(f.clients, raised.id)
    assert.equal(f.writes.filter((w) => w.op === 'post').length, 1)
    assert.deepEqual(await unpostedInvoices(f.clients), [])
  })

  it('posts a USD subscription invoice given the rate', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'USD', [base('server-usd', 2400)])
    const r = await postInvoice(f.clients, raised.id, { rate: '34.5612' })
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
  })

  it('a code the catalog does not know leaves the line unmapped and writes nothing', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'TRY', [base('nobody', 1000)])
    const r = await postInvoice(f.clients, raised.id)
    assert.deepEqual(codes(r.problems), ['line_unmapped'])
    assert.equal(r.entry, null)
    assert.deepEqual(f.writes.filter((w) => w.service === 'ledger'), [])
  })
})
