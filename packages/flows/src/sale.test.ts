import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, assertPostable, book, chart, codes, exempt, hosting, newco, pkg, sideOf, training } from './__fixtures__/books.ts'
import { convert } from './money.ts'
import { tr } from './packs/tr.ts'
import { planSale, type SaleInput } from './sale.ts'

const base = { customer: abc, price_includes_vat: false, currency: 'TRY', date: '2026-11-20', functional_currency: 'TRY', chart } as const
const sale = (over: Partial<SaleInput>) => planSale(tr, { ...base, lines: [], ...over })

describe('planSale, functional currency', () => {
  it('books one line exclusive of VAT: 120 / 600 + 391', () => {
    const plan = sale({ lines: [{ product: hosting, quantity: 1, unit_price: 100000 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    assert.deepEqual(plan.invoice, {
      customer_id: 'cus_abc',
      currency: 'TRY',
      lines: [
        { description: 'Sunucu barındırma', quantity: 1, unit_price_cents: 100000, product_id: 'prd_host' },
        { description: 'KDV %20', quantity: 1, unit_price_cents: 20000 },
      ],
    })
    assert.deepEqual(plan.entry.lines, [
      { account: '120.01.01.003', debit: 120000, credit: 0 },
      { account: '600.01.02.002', debit: 0, credit: 100000 },
      { account: '391.01.01.020', debit: 0, credit: 20000 },
    ])
    assert.equal(plan.entry.source, 'invoice_out')
    assert.equal(plan.entry.payee, 'ABC Ltd')
    assert.equal(plan.entry.id, undefined, 'the runner names the entry after the invoice')
    assert.deepEqual(plan.totals, { net: 100000, vat: 20000, gross: 120000, functional_gross: 120000 })
  })

  it('100,00 inclusive at 20 % is 83,33 + 16,67, and the invoice totals 100,00', () => {
    const plan = sale({ price_includes_vat: true, lines: [{ product: hosting, quantity: 1, unit_price: 10000 }] })
    assertPostable(plan.entry)
    assert.equal(sideOf(plan.entry, '120.01.01.003').debit, 10000)
    assert.equal(sideOf(plan.entry, '600.01.02.002').credit, 8333)
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 1667)
    const lines = plan.invoice!.lines
    assert.equal(lines.reduce((s, l) => s + Math.round(l.quantity * l.unit_price_cents), 0), 10000)
  })

  it('keeps the invoice total exact when an inclusive net does not divide by the quantity', () => {
    const plan = sale({ price_includes_vat: true, lines: [{ product: hosting, quantity: 3, unit_price: 10000 }] })
    assertPostable(plan.entry)
    assert.equal(plan.totals.net, 25000)
    assert.equal(plan.totals.vat, 5000)
    // 25000 / 3 is no whole kuruş: one line of quantity 1, the quantity in its description
    assert.deepEqual(plan.invoice!.lines[0], { description: 'Sunucu barındırma × 3', quantity: 1, unit_price_cents: 25000, product_id: 'prd_host' })
    const net2 = sale({ price_includes_vat: true, lines: [{ product: hosting, quantity: 4, unit_price: 12000 }] })
    assert.deepEqual(net2.invoice!.lines[0], { description: 'Sunucu barındırma', quantity: 4, unit_price_cents: 10000, product_id: 'prd_host' })
  })

  it('keeps the invoice total exact where floating point would round a fractional quantity the other way', () => {
    const plan = sale({ lines: [{ product: hosting, quantity: 1.005, unit_price: 100 }] })
    assert.equal(plan.totals.net, 101)
    const l = plan.invoice!.lines[0]!
    assert.equal(Math.round(l.quantity * l.unit_price_cents), 101)
  })

  it('groups two rates and two revenue accounts', () => {
    const plan = sale({
      lines: [
        { product: hosting, quantity: 2, unit_price: 50000 }, // 600.01.02.002, 20 %
        { product: training, quantity: 1, unit_price: 30000 }, // 600.01.01.001, 10 %
        { product: hosting, quantity: 1, unit_price: 12345 }, // 600.01.02.002, 20 %
        { description: 'Danışmanlık', account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.020', quantity: 1.5, unit_price: 40000 },
      ],
    })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    // 600.01.02.002: 100000 + 12345; 600.01.01.001: 30000 + 60000
    assert.equal(sideOf(plan.entry, '600.01.02.002').credit, 112345)
    assert.equal(sideOf(plan.entry, '600.01.01.001').credit, 90000)
    // VAT per line, half up: 20000 + 2469 (2469,0) + 12000 at 20 %; 3000 at 10 %
    assert.equal(sideOf(plan.entry, '391.01.01.020').credit, 20000 + 2469 + 12000)
    assert.equal(sideOf(plan.entry, '391.01.01.010').credit, 3000)
    assert.equal(plan.entry.lines.filter((l) => l.account === '600.01.02.002').length, 1, 'one line per revenue account')
    const vatLines = plan.invoice!.lines.filter((l) => l.description.startsWith('KDV'))
    assert.deepEqual(vatLines, [
      { description: 'KDV %10', quantity: 1, unit_price_cents: 3000 },
      { description: 'KDV %20', quantity: 1, unit_price_cents: 34469 },
    ])
    const invoiceTotal = plan.invoice!.lines.reduce((s, l) => s + Math.round(l.quantity * l.unit_price_cents), 0)
    assert.equal(invoiceTotal, sideOf(plan.entry, '120.01.01.003').debit)
  })

  it('handles every rate, 0 % making no VAT line', () => {
    for (const inc of [false, true]) {
      const plan = sale({
        price_includes_vat: inc,
        lines: [
          { product: exempt, quantity: 1, unit_price: 9999 },
          { product: book, quantity: 7, unit_price: 1333 },
          { product: training, quantity: 1, unit_price: 777 },
          { product: hosting, quantity: 1, unit_price: 101 },
        ],
      })
      assert.deepEqual(plan.problems, [])
      assertPostable(plan.entry)
      assert.deepEqual(plan.invoice!.lines.filter((l) => !l.product_id).map((l) => l.description), ['KDV %1', 'KDV %10', 'KDV %20'])
      const invoiceTotal = plan.invoice!.lines.reduce((s, l) => s + Math.round(l.quantity * l.unit_price_cents), 0)
      assert.equal(invoiceTotal, plan.totals.gross)
    }
  })

  it('opens a receivable for a customer that has none, without blocking', () => {
    const plan = sale({ customer: newco, lines: [{ product: hosting, quantity: 1, unit_price: 1000 }] })
    assert.deepEqual(codes(plan.problems), ['receivable_will_open'])
    assert.deepEqual(plan.open, [{ code: '120.01.01.008', name: 'Newco', link_to_customer: true }])
    assert.equal(plan.entry.lines[0]!.account, '120.01.01.008')
    assert.ok(plan.invoice)
    assertPostable(plan.entry, [...chart, { code: '120.01.01.008', name: 'Newco' }])
  })

  it('warns that a rate on a functional sale is ignored', () => {
    const plan = sale({ rate: '1.5', lines: [{ product: hosting, quantity: 1, unit_price: 1000 }] })
    assert.deepEqual(codes(plan.problems), ['rate_ignored'])
    assert.equal(plan.entry.lines.some((l) => l.currency), false)
  })
})

describe('planSale, foreign currency', () => {
  it('"we sold ABC the 20 USD package": every line in USD, balanced to the kuruş', () => {
    const plan = sale({ currency: 'USD', rate: '34.5612', lines: [{ product: pkg, quantity: 1 }] })
    assert.deepEqual(plan.problems, [])
    assertPostable(plan.entry)
    for (const l of plan.entry.lines) {
      assert.equal(l.currency, 'USD')
      assert.equal(l.rate, '34.5612')
    }
    assert.deepEqual(plan.entry.lines.map((l) => [l.account, l.debit, l.credit, l.amount]), [
      ['120.01.01.003', 82946, 0, 2400],
      ['600.01.01.001', 0, 69122, 2000],
      ['391.01.01.020', 0, 13824, 400],
    ])
    // 2400 × 34.5612 = 82946,88 → 82947; the credits make 82946: the kuruş of rounding sits on the receivable
    assert.equal(convert(2400, '34.5612'), 82947)
    assert.equal(plan.totals.functional_gross, 82946)
    assert.deepEqual(plan.invoice!.lines, [
      { description: '20 USD paketi', quantity: 1, unit_price_cents: 2000, product_id: 'prd_pkg' },
      { description: 'KDV %20', quantity: 1, unit_price_cents: 400 },
    ])
  })

  it('stays within the ledger tolerance on many lines at awkward rates', () => {
    let seed = 42
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n)
    const items = [pkg, hosting, training, book, exempt]
    for (let k = 0; k < 300; k++) {
      const rate = `${1 + rnd(50)}.${String(rnd(10 ** 6)).padStart(6, '0')}`
      const lines = Array.from({ length: 1 + rnd(6) }, () => ({ product: items[rnd(items.length)]!, quantity: 1 + rnd(5), unit_price: 1 + rnd(100000) }))
      const plan = sale({ currency: 'EUR', rate, price_includes_vat: rnd(2) === 1, lines })
      assert.equal(plan.problems.filter((p) => p.blocking).length, 0)
      assertPostable(plan.entry)
      const receivable = plan.entry.lines[0]!
      assert.ok(Math.abs(receivable.debit - convert(plan.totals.gross, rate)) <= 1)
    }
  })

  it('refuses a lira line on a USD-denominated revenue account, and takes a USD one', () => {
    const line = { description: 'Lisans', account: '600.09.001', vat_rate: 0, quantity: 1, unit_price: 1000 }
    assert.deepEqual(codes(sale({ lines: [line] }).problems), ['account_currency_mismatch'])
    const usd = sale({ currency: 'USD', rate: '35', lines: [line] })
    assert.deepEqual(usd.problems, [])
    assertPostable(usd.entry)
  })
})

describe('planSale, blocking problems', () => {
  const one = (l: SaleInput['lines'][number], over: Partial<SaleInput> = {}) => sale({ lines: [l], ...over })
  const noBooks = { ...hosting, metadata: {} }
  const cases: Array<[string, ReturnType<typeof sale>, string[]]> = [
    ['no lines', sale({}), ['no_lines']],
    ['bad date', one({ product: hosting, quantity: 1, unit_price: 1 }, { date: '2026-13-01' }), ['bad_date']],
    ['bad currency', one({ product: hosting, quantity: 1, unit_price: 1 }, { currency: 'usd' }), ['bad_currency']],
    ['foreign without a rate', one({ product: hosting, quantity: 1, unit_price: 1 }, { currency: 'USD' }), ['rate_required']],
    ['malformed rate', one({ product: hosting, quantity: 1, unit_price: 1 }, { currency: 'USD', rate: '34,5' }), ['bad_rate']],
    ['product without books', one({ product: noBooks, quantity: 1, unit_price: 1 }), ['product_no_account', 'product_no_vat_rate']],
    ['product without a VAT account', one({ product: { ...hosting, metadata: { books: { account: '600.01.02.002', vat_rate: 20 } } }, quantity: 1, unit_price: 1 }), ['product_no_vat_account']],
    ['VAT rate the pack does not know', one({ product: { ...hosting, metadata: { books: { ...(hosting.metadata['books'] as object), vat_rate: 18 } } }, quantity: 1, unit_price: 1 }), ['bad_vat_rate']],
    ['product with no list price', one({ product: hosting, quantity: 1 }), ['product_no_price']],
    ['list price in another currency', one({ product: pkg, quantity: 1 }), ['product_no_price']],
    ['free line without an account', one({ description: 'x', account: '', vat_rate: 0, quantity: 1, unit_price: 1 }), ['line_no_account']],
    ['free line without a VAT account', one({ description: 'x', account: '600.01.01.001', vat_rate: 10, quantity: 1, unit_price: 1 }), ['line_no_vat_account']],
    ['free line without a description', one({ description: ' ', account: '600.01.01.001', vat_rate: 0, quantity: 1, unit_price: 1 }), ['line_no_description']],
    ['unknown account', one({ description: 'x', account: '600.01.01.999', vat_rate: 0, quantity: 1, unit_price: 1 }), ['account_unknown']],
    ['a total', one({ description: 'x', account: '600.01', vat_rate: 0, quantity: 1, unit_price: 1 }), ['account_not_postable']],
    ['an expense as revenue', one({ description: 'x', account: '770.01', vat_rate: 0, quantity: 1, unit_price: 1 }), ['account_wrong_kind']],
    ['revenue as the VAT account', one({ description: 'x', account: '600.01.01.001', vat_rate: 20, vat_account: '600.01.02.002', quantity: 1, unit_price: 1 }), ['account_wrong_kind']],
    ['negative price', one({ product: hosting, quantity: 1, unit_price: -5 }), ['bad_amount']],
    ['fractional kuruş', one({ product: hosting, quantity: 1, unit_price: 10.5 }), ['bad_amount']],
    ['zero quantity', one({ product: hosting, quantity: 0, unit_price: 100 }), ['bad_quantity']],
    ['nothing to sell', one({ product: hosting, quantity: 1, unit_price: 0 }), ['zero_total']],
    ['customer receivable not in the chart', one({ product: hosting, quantity: 1, unit_price: 1 }, { customer: { ...abc, metadata: { books: { accounts: ['120.09.001'] } } } }), ['account_unknown']],
  ]
  for (const [name, plan, want] of cases) {
    it(name, () => {
      assert.deepEqual(codes(plan.problems.filter((p) => p.blocking)), want)
      assert.equal(plan.invoice, undefined, 'a blocked plan has no invoice')
      for (const p of plan.problems) assert.ok(p.message.length > 0)
      if (plan.entry.lines.length) {
        const d = plan.entry.lines.reduce((s, l) => s + l.debit, 0)
        const c = plan.entry.lines.reduce((s, l) => s + l.credit, 0)
        assert.equal(d, c, 'even a partial entry balances')
      }
    })
  }

  it('names the line a problem is on', () => {
    const plan = sale({ lines: [{ product: hosting, quantity: 1, unit_price: 1 }, { product: { ...hosting, metadata: {} }, quantity: 1, unit_price: 1 }] })
    assert.ok(plan.problems.every((p) => p.line === 1))
  })
})
