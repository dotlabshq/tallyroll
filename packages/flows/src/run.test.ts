import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, chart, codes, hosting, newco, pkg, products, sideOf, xyz } from './__fixtures__/books.ts'
import { fakes } from './__fixtures__/fakes.ts'
import { accountsOf } from './chart.ts'
import { postInvoice, recordPayment, recordSale, unpostedInvoices, voidSale, type RecordPaymentInput, type RecordSaleInput } from './run.ts'

const setup = () => fakes({ chart, customers: [abc, xyz, newco], products })

const saleInput: RecordSaleInput = {
  customer: 'cus_abc', lines: [{ product: 'prd_host', quantity: 1, unit_price: 100000 }], price_includes_vat: false,
  currency: 'TRY', date: '2026-11-20', due_date: '2026-12-20', idempotency_key: 'sale-1',
}

describe('recordSale', () => {
  it('an e-Fatura number: the invoice keeps it as its number, the entry refers to it', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, external_number: 'BSF2026000000148' })
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoice!.number_text, 'BSF2026000000148')
    assert.equal(r.invoice!.number, null)
    assert.equal(r.entry!.source_ref, 'BSF2026000000148')
  })

  it('the same e-Fatura number again is a retry: the same invoice, nothing raised twice', async () => {
    const f = setup()
    const first = await recordSale(f.clients, { ...saleInput, idempotency_key: 'a', external_number: 'BSF2026000000148' })
    const again = await recordSale(f.clients, { ...saleInput, idempotency_key: 'b', external_number: 'BSF2026000000148' })
    assert.equal(again.invoice!.id, first.invoice!.id)
    assert.equal(again.entry!.id, first.entry!.id)
    assert.equal((await f.clients.invoice.list({ limit: 50 })).length, 1)
  })

  it('an e-Fatura number another sale already has is refused, nothing written', async () => {
    const f = setup()
    await recordSale(f.clients, { ...saleInput, external_number: 'BSF2026000000148' })
    f.writes.length = 0
    const r = await recordSale(f.clients, { ...saleInput, customer: 'cus_xyz', external_number: 'BSF2026000000148' })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['external_number_taken'])
    assert.deepEqual(f.writes, [])
  })

  it('an e-Fatura number with a space is refused', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, external_number: 'BSF 148' })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['bad_external_number'])
  })

  it('creates and finalizes the invoice and posts its entry', async () => {
    const f = setup()
    const r = await recordSale(f.clients, saleInput)
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoice!.status, 'finalized')
    assert.equal(r.invoice!.total_cents, 120000)
    assert.equal(r.invoice!.issued_at, Date.parse('2026-11-20T12:00:00Z'))
    assert.equal(r.entry!.id, `sale:${r.invoice!.id}`)
    assert.equal(r.entry!.source, 'invoice_out')
    assert.equal(r.entry!.source_ref, String(r.invoice!.number))
    assert.equal(r.entry!.payee, 'ABC Ltd')
    assert.equal(r.entry!.date, '2026-11-20')
    assertPostable(r.entry!, f.chart)
    assert.deepEqual(f.writes.map((w) => `${w.service}.${w.op}`), ['invoice.create', 'invoice.finalize', 'ledger.post'])
  })

  it('running twice with the same key makes one invoice and one entry', async () => {
    const f = setup()
    const a = await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, saleInput)
    assert.equal(b.invoice!.id, a.invoice!.id)
    assert.equal(b.entry!.id, a.entry!.id)
    assert.equal(f.invoices.size, 1)
    assert.equal(f.entries.size, 1)
    assert.equal(f.writes.length, 3, 'the retry wrote nothing')
  })

  it('a retry after a crash before posting finishes on the same invoice', async () => {
    const f = setup()
    f.failNext('ledger', 'post')
    await assert.rejects(recordSale(f.clients, saleInput))
    assert.equal(f.invoices.size, 1)
    assert.equal(f.entries.size, 0)
    const r = await recordSale(f.clients, saleInput)
    assert.deepEqual(codes(r.problems), ['invoice_reused'])
    assert.equal(f.invoices.size, 1)
    assert.equal(f.entries.size, 1)
    assert.equal(r.entry!.id, `sale:${r.invoice!.id}`)
  })

  it('a retry after a crash before finalizing finalizes the draft it left', async () => {
    const f = setup()
    f.failNext('invoice', 'finalize')
    await assert.rejects(recordSale(f.clients, saleInput))
    assert.equal([...f.invoices.values()][0]!.status, 'draft')
    const r = await recordSale(f.clients, saleInput)
    assert.equal(f.invoices.size, 1)
    assert.equal(r.invoice!.status, 'finalized')
    assert.equal(f.entries.size, 1)
  })

  it('the same key with an e-Fatura number added later finds the invoice already raised', async () => {
    const f = setup()
    const a = await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, { ...saleInput, external_number: 'BSA2026000000033' })
    assert.equal(b.invoice!.id, a.invoice!.id)
    assert.equal(b.entry!.id, a.entry!.id)
    assert.equal(f.invoices.size, 1, 'no second invoice')
    assert.deepEqual(codes(b.problems), ['invoice_reused'])
  })

  it('the same key on another day still finds its invoice', async () => {
    const f = setup()
    const a = await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, { ...saleInput, date: '2026-11-27' })
    assert.equal(b.invoice!.id, a.invoice!.id)
    assert.equal(f.invoices.size, 1)
  })

  it('the same key for other lines is a conflict and raises nothing', async () => {
    const f = setup()
    await recordSale(f.clients, saleInput)
    const b = await recordSale(f.clients, { ...saleInput, lines: [{ product: 'prd_host', quantity: 1, unit_price: 90000 }], external_number: 'BSA2026000000033' })
    assert.equal(b.invoice, null)
    assert.deepEqual(codes(b.problems), ['idempotency_conflict'])
    assert.equal(f.invoices.size, 1)
  })

  it('the same sale under another key is another sale', async () => {
    const f = setup()
    await recordSale(f.clients, saleInput)
    await recordSale(f.clients, { ...saleInput, idempotency_key: 'sale-2' })
    assert.equal(f.invoices.size, 2)
    assert.equal(f.entries.size, 2)
  })

  it('without a key every call is a new sale (and still one entry per invoice)', async () => {
    const f = setup()
    const { idempotency_key: _, ...noKey } = saleInput
    await recordSale(f.clients, noKey)
    await recordSale(f.clients, noKey)
    assert.equal(f.invoices.size, 2)
    assert.equal(f.entries.size, 2)
  })

  it('opens and links a receivable for a new customer, keeping its other metadata', async () => {
    const f = setup()
    f.customers.get('cus_new')!.metadata = { crm: 'x' }
    const r = await recordSale(f.clients, { ...saleInput, customer: 'cus_new' })
    assert.deepEqual(codes(r.problems), ['receivable_will_open'])
    assert.ok(f.chart.some((a) => a.code === '120.01.01.008' && a.name === 'Newco'))
    assert.deepEqual(f.customers.get('cus_new')!.metadata, { crm: 'x', books: { accounts: ['120.01.01.008'] } })
    assert.equal(sideOf(r.entry!, '120.01.01.008').debit, 120000)
    assert.deepEqual(f.writes.map((w) => `${w.service}.${w.op}`), ['ledger.importChart', 'customers.update', 'invoice.create', 'invoice.finalize', 'ledger.post'])
  })

  it('"we sold ABC the 20 USD package"', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, currency: 'USD', rate: '34.5612', lines: [{ product: 'prd_pkg', quantity: 1 }] })
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoice!.currency, 'USD')
    assert.equal(r.invoice!.total_cents, 2400)
    assert.ok(r.entry!.lines.every((l) => l.currency === 'USD' && l.rate === '34.5612'))
    void pkg
  })

  it('writes nothing when the plan is blocked', async () => {
    const f = setup()
    const r = await recordSale(f.clients, { ...saleInput, lines: [{ description: 'x', account: '770.01', vat_rate: 0, quantity: 1, unit_price: 100 }] })
    assert.deepEqual(codes(r.problems), ['account_wrong_kind'])
    assert.equal(r.invoice, null)
    assert.equal(r.entry, null)
    assert.deepEqual(f.writes, [])
  })

  it('writes nothing for an unknown customer or product, nor for a new customer whose sale is blocked', async () => {
    const f = setup()
    assert.deepEqual(codes((await recordSale(f.clients, { ...saleInput, customer: 'cus_nope' })).problems), ['customer_not_found'])
    assert.deepEqual(codes((await recordSale(f.clients, { ...saleInput, lines: [{ product: 'prd_nope', quantity: 1 }] })).problems), ['product_not_found'])
    const r = await recordSale(f.clients, { ...saleInput, customer: 'cus_new', currency: 'USD' })
    assert.deepEqual(codes(r.problems.filter((p) => p.blocking)), ['rate_required'])
    assert.deepEqual(f.writes, [], 'not even the receivable was opened')
  })
})

describe('voidSale', () => {
  it('voids the invoice and reverses its sale entry', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, saleInput)
    const r = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'kesildi ama satılmadı', date: '2026-11-25' })
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoice!.status, 'void')
    assert.equal(r.reversal!.date, '2026-11-25')
    const orig = f.entries.get(sale.entry!.id)!
    assert.equal(orig.reversed_by, r.reversal!.id)
    for (const [i, l] of orig.lines.entries()) {
      assert.equal(r.reversal!.lines[i]!.debit, l.credit)
      assert.equal(r.reversal!.lines[i]!.credit, l.debit)
    }
  })

  it('running it again writes nothing and returns the same reversal', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, saleInput)
    const a = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' })
    const n = f.writes.length
    const b = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' })
    assert.equal(b.reversal!.id, a.reversal!.id)
    assert.equal(f.writes.length, n)
  })

  it('a run that died after voiding is finished by the next', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, saleInput)
    f.failNext('ledger', 'reverse')
    await assert.rejects(voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' }))
    assert.equal(f.invoices.get(sale.invoice!.id)!.status, 'void')
    const r = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' })
    assert.ok(r.reversal)
    assert.ok(f.entries.get(sale.entry!.id)!.reversed_by)
  })

  it('an invoice with money on it is refused and nothing is written', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, saleInput)
    await recordPayment(f.clients, { customer: 'cus_abc', amount: 120000, currency: 'TRY', date: '2026-11-21', cash_account: '102.01.001', idempotency_key: 'p-1' })
    const n = f.writes.length
    const r = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' })
    assert.deepEqual(codes(r.problems), ['invoice_has_payments'])
    assert.equal(f.writes.length, n)
  })

  it('an invoice with no sale entry is voided and says so', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, saleInput)
    f.entries.delete(sale.entry!.id)
    const r = await voidSale(f.clients, { invoice: sale.invoice!.id, reason: 'x' })
    assert.equal(r.invoice!.status, 'void')
    assert.equal(r.reversal, null)
    assert.deepEqual(codes(r.problems), ['sale_entry_missing'])
  })

  it('an unknown invoice', async () => {
    const r = await voidSale(setup().clients, { invoice: 'inv_nope', reason: 'x' })
    assert.deepEqual(codes(r.problems), ['invoice_not_found'])
  })
})

describe('recordPayment', () => {
  const twoInvoices = async () => {
    const f = setup()
    const a = (await recordSale(f.clients, { ...saleInput, idempotency_key: 'a' })).invoice!
    const b = (await recordSale(f.clients, { ...saleInput, idempotency_key: 'b', lines: [{ product: 'prd_host', quantity: 1, unit_price: 50000 }] })).invoice!
    f.writes.length = 0
    return { f, a, b }
  }
  const payInput: RecordPaymentInput = { customer: 'cus_abc', amount: 120000, currency: 'TRY', date: '2026-11-21', cash_account: '102.01.001', idempotency_key: 'p-1', reference: 'HAVALE 778' }

  it('"ABC paid": charges, records the payment on the invoice, posts the entry', async () => {
    const { f, a } = await twoInvoices()
    const r = await recordPayment(f.clients, payInput)
    assert.deepEqual(r.problems, [])
    assert.equal(r.payment!.amount_cents, 120000)
    assert.deepEqual(r.invoices.map((i) => [i.id, i.status, i.amount_paid_cents]), [[a.id, 'paid', 120000]])
    assert.equal(r.entry!.id, `pay:${r.payment!.id}`)
    assert.equal(r.entry!.source, 'bank')
    assert.equal(r.entry!.source_ref, 'HAVALE 778')
    assert.equal(r.entry!.payee, 'ABC Ltd')
    assertPostable(r.entry!, f.chart)
    assert.equal(f.transactions[0]!.reference, `pay:${r.payment!.id}`)
    assert.deepEqual(f.writes.map((w) => `${w.service}.${w.op}`), ['pay.charge', 'invoice.recordPayment', 'ledger.post'])
  })

  it('running twice posts one entry and records each invoice payment once', async () => {
    const { f } = await twoInvoices()
    const one = await recordPayment(f.clients, { ...payInput, amount: 200000 })
    const two = await recordPayment(f.clients, { ...payInput, amount: 200000 })
    assert.equal(two.payment!.id, one.payment!.id)
    assert.equal(two.entry!.id, one.entry!.id)
    assert.equal(f.payments.size, 1)
    assert.equal(f.transactions.length, 2)
    assert.equal([...f.entries.keys()].filter((k) => k.startsWith('pay:')).length, 1)
    assert.equal(sideOf(one.entry!, '340.01.01.001').credit, 20000) // 200000 − 120000 − 60000
    assert.equal(one.entry!.flagged, true)
    assert.equal(f.writes.length, 4, 'charge, two invoice payments, one post; the retry wrote nothing')
  })

  it('a retry after a crash between invoice payments finishes the same allocation', async () => {
    const { f, a, b } = await twoInvoices()
    f.failNext('invoice', 'recordPayment', 1) // the first invoice payment goes through, the second fails
    await assert.rejects(recordPayment(f.clients, { ...payInput, amount: 180000 }))
    assert.equal(f.payments.size, 1, 'the charge happened')
    assert.equal(f.transactions.length, 1)
    assert.equal(f.invoices.get(a.id)!.status, 'paid')
    const r = await recordPayment(f.clients, { ...payInput, amount: 180000 })
    assert.deepEqual(r.invoices.map((i) => [i.id, i.status, i.amount_paid_cents]), [[a.id, 'paid', 120000], [b.id, 'paid', 60000]])
    assert.deepEqual(r.plan!.allocations.map((x) => [x.invoice_id, x.amount]), [[a.id, 120000], [b.id, 60000]])
    assert.equal(f.transactions.length, 2)
    assert.equal(f.payments.size, 1)
    assert.equal(f.entries.size, 3) // two sales, one payment
  })

  it('a retry after a crash before posting re-plans against the invoices as they were', async () => {
    const { f, a, b } = await twoInvoices()
    f.failNext('ledger', 'post')
    await assert.rejects(recordPayment(f.clients, { ...payInput, amount: 120000 }))
    assert.equal(f.invoices.get(a.id)!.status, 'paid', 'the invoice payment was recorded')
    const r = await recordPayment(f.clients, { ...payInput, amount: 120000 })
    // still settles #a, not #b, and records nothing twice
    assert.deepEqual(r.plan!.allocations.map((x) => x.invoice_id), [a.id])
    assert.equal(f.invoices.get(b.id)!.amount_paid_cents, 0)
    assert.equal(f.transactions.length, 1)
    assert.equal(sideOf(r.entry!, '120.01.01.003').credit, 120000)
  })

  it('pays the invoices named', async () => {
    const { f, b } = await twoInvoices()
    const r = await recordPayment(f.clients, { ...payInput, amount: 70000, invoice_ids: [b.id] }) // #b is 60000
    assert.deepEqual(r.invoices.map((i) => i.id), [b.id])
    assert.deepEqual(codes(r.problems), ['advance_remainder'])
  })

  it('writes nothing when the plan is blocked', async () => {
    const { f } = await twoInvoices()
    const r = await recordPayment(f.clients, { ...payInput, cash_account: '600.01.01.001' })
    assert.deepEqual(codes(r.problems), ['cash_account_not_cash'])
    assert.equal(r.payment, null)
    assert.deepEqual(f.writes, [])
    const missing = await recordPayment(f.clients, { ...payInput, invoice_ids: ['inv_nope'] })
    assert.deepEqual(codes(missing.problems), ['invoice_not_found'])
    assert.deepEqual(f.writes, [])
  })

  it('a USD payment reads the booked rate from the sale entry and books the exchange difference', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, { ...saleInput, currency: 'USD', rate: '34', lines: [{ product: 'prd_pkg', quantity: 100, unit_price: 2000 }] })
    assert.equal(sale.invoice!.total_cents, 240000)
    const r = await recordPayment(f.clients, { ...payInput, amount: 240000, currency: 'USD', rate: '35', cash_account: '102.02.001' })
    assert.deepEqual(codes(r.problems), ['fx_difference'])
    assert.equal(sideOf(r.entry!, '120.01.01.003').credit, sideOf(sale.entry!, '120.01.01.003').debit)
    assert.equal(sideOf(r.entry!, '646.01').credit, 240000)
    assertPostable(r.entry!, f.chart)
  })

  it('a TL payment closes a named USD invoice at its booked value and records dollars on the invoice', async () => {
    const f = setup()
    const sale = await recordSale(f.clients, { ...saleInput, currency: 'USD', rate: '34', lines: [{ product: 'prd_pkg', quantity: 100, unit_price: 2000 }] })
    const booked = sideOf(sale.entry!, '120.01.01.003').debit
    const r = await recordPayment(f.clients, { ...payInput, amount: booked, currency: 'TRY', invoice_ids: [sale.invoice!.id] })
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoices[0]!.status, 'paid')
    assert.equal(r.invoices[0]!.amount_paid_cents, 240000)
    assert.equal(sideOf(r.entry!, '120.01.01.003').credit, booked)
    assert.equal(r.entry!.lines.length, 2)
    assertPostable(r.entry!, f.chart)
  })

  it('opens the advances account for a customer that has none', async () => {
    const f = setup()
    const r = await recordPayment(f.clients, { ...payInput, customer: 'cus_xyz', amount: 1000 })
    assert.deepEqual(accountsOf(f.customers.get('cus_xyz')!), ['120.01.01.005', '340.01.01.002'])
    assert.equal(sideOf(r.entry!, '340.01.01.002').credit, 1000)
  })
})

describe('postInvoice and unpostedInvoices', () => {
  it('lists an invoice raised elsewhere, posts it once, then lists nothing', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'TRY', [{ description: hosting.name, quantity: 1, unit_price_cents: 10000, product_id: hosting.id }, { description: 'KDV %20', quantity: 1, unit_price_cents: 2000 }])
    await recordSale(f.clients, saleInput) // has its entry already
    const before = await unpostedInvoices(f.clients)
    assert.deepEqual(before.map((u) => [u.invoice.id, u.problems]), [[raised.id, []]])
    f.writes.length = 0
    const r = await postInvoice(f.clients, raised.id)
    assert.deepEqual(r.problems, [])
    assert.equal(r.entry!.id, `sale:${raised.id}`)
    assert.equal(r.entry!.date, '2026-11-18')
    assert.equal(sideOf(r.entry!, '391.01.01.020').credit, 2000)
    const again = await postInvoice(f.clients, raised.id)
    assert.equal(again.entry!.id, r.entry!.id)
    assert.equal(f.writes.filter((w) => w.op === 'post').length, 1)
    assert.deepEqual(await unpostedInvoices(f.clients), [])
  })

  it('shows what is missing, and writes nothing until it is given', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'TRY', [{ description: 'Danışmanlık', quantity: 2, unit_price_cents: 5000 }])
    const [u] = await unpostedInvoices(f.clients)
    assert.deepEqual(codes(u!.problems), ['line_unmapped'])
    const blocked = await postInvoice(f.clients, raised.id)
    assert.equal(blocked.entry, null)
    assert.deepEqual(f.writes.filter((w) => w.service === 'ledger'), [])
    const r = await postInvoice(f.clients, raised.id, { lines: { 0: { account: '600.01.01.001', vat_rate: 0 } } })
    assert.deepEqual(r.problems, [])
    assert.equal(r.entry!.lines.length, 2)
  })

  it('a foreign invoice asks for its rate', async () => {
    const f = setup()
    const raised = f.raiseInvoice(abc, 'USD', [{ description: 'x', quantity: 1, unit_price_cents: 100, product_id: 'prd_exempt' }])
    const [u] = await unpostedInvoices(f.clients)
    assert.deepEqual(codes(u!.problems), ['rate_required'])
    const r = await postInvoice(f.clients, raised.id, { rate: '35.1' })
    assert.deepEqual(r.problems, [])
    assertPostable(r.entry!, f.chart)
  })

  it('a draft is not posted', async () => {
    const f = setup()
    const draft = await f.clients.invoice.create({ customer_id: 'cus_abc', currency: 'TRY', lines: [{ description: 'x', quantity: 1, unit_price_cents: 1, product_id: 'prd_exempt' }] })
    const r = await postInvoice(f.clients, draft.id)
    assert.deepEqual(codes(r.problems), ['invoice_not_postable', 'bad_date'])
    assert.equal(f.entries.size, 0)
  })
})
