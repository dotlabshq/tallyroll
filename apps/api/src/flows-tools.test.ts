// tallyroll's own MCP tools against small in-memory services: each tool's handler, and the house
// rule that a read-only grant neither sees nor may call a write tool (through @baseworks/mcp's
// real mount, with a fake auth-service for the token exchange).

import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { describe, it } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { jwks, loadSigningKey, mint } from '@baseworks/auth/identity'
import { composeTools, mcpServer, type McpTool } from '@baseworks/mcp'
import { accountsOf, expenseDefaultsOf, tr, withProductBooks, type ProductLike, type SupplierPaymentClients } from '@tallyroll/flows'
import { abc, assertPostable, chart, codes, fakes, sideOf, suppliers } from '@tallyroll/flows/testing'
import { Hono } from 'hono'
import type { z } from 'zod'
import { tallyrollTools } from './flows-tools.ts'

// ── books and services: @tallyroll/flows/testing's chart, customers, suppliers and in-memory services ──

const pkg: ProductLike = { id: 'prd_pkg', name: 'Paket', price_cents: 100000, currency: 'TRY', metadata: withProductBooks({}, { account: '600.01.01.001', vatRate: 20, vatAccount: '391.01.01.020' }) }
const bare: ProductLike = { id: 'prd_bare', name: 'Eşlenmemiş ürün', price_cents: 5000, currency: 'TRY', metadata: {} }
const setup = (o: { chart?: typeof chart } = {}) => fakes({ chart: o.chart ?? chart, customers: [abc, ...suppliers], products: [pkg, bare] })
/** An organization that keeps no books: an empty chart of accounts. */
const noBooks = () => setup({ chart: [] })
type F = ReturnType<typeof setup>
const ops = (f: F) => f.writes.map((w) => `${w.service}.${w.op}`)

// ── calling a tool the way the MCP server does: validate the input, then run ────────────────────

const tools = tallyrollTools()
const byName = new Map(tools.map((t) => [t.name, t]))
async function call(f: F, name: string, args: Record<string, unknown>): Promise<any> {
  const tool = byName.get(name)!
  const parsed = (tool.input as unknown as z.ZodTypeAny).parse(args)
  return tool.run({ clients: f.clients } as never, parsed)
}

const sale = {
  customer: 'cus_abc', lines: [{ product: 'prd_pkg', quantity: 1 }], price_includes_vat: false,
  currency: 'TRY', date: '2026-11-20', due_date: '2026-12-20', idempotency_key: 'sale-abc-1',
}
const { due_date: _d, idempotency_key: _k, ...saleQuestion } = sale
const pay = { customer: 'cus_abc', amount: 120000, currency: 'TRY', date: '2026-11-21', cash_account: '102.01.001', reference: 'EFT-77', idempotency_key: 'eft-77' }
const { reference: _r, idempotency_key: _pk, ...payQuestion } = pay

const rent = {
  supplier: 'sup_kira', lines: [{ description: 'Kasım kirası', account: '770.01', vat_rate: 20, vat_account: '191.01.020', amount: 120000 }],
  price_includes_vat: false, currency: 'TRY', date: '2026-11-20', document_no: 'K-2026-11',
}
const hetznerInvoice = {
  supplier: 'sup_hetzner', lines: [{ description: 'Sunucu kirası', account: '770.02', vat_rate: 20, vat_account: '191.02.020', amount: 5000 }],
  price_includes_vat: false, currency: 'USD', rate: '34.5612', date: '2026-11-20', document_no: 'R0012345', reverse_charge: true,
}
const bankFee = { lines: [{ description: 'Banka masrafı', account: '780.01', vat_rate: 0, amount: 3500 }], price_includes_vat: false, currency: 'TRY', date: '2026-11-20', paid_from: '102.01.001' }
const supplierPay = { supplier: 'sup_kira', amount: 200000, currency: 'TRY', date: '2026-11-25', cash_account: '102.01.001', reference: 'EFT 4411', idempotency_key: 'po-1' }
const { idempotency_key: _spk, ...supplierPayQuestion } = supplierPay

describe('tallyroll tools', () => {
  it('compose with the services\' tool sets: names, access marking', () => {
    assert.equal(composeTools(tools).length, 13)
    const access = Object.fromEntries(tools.map((t) => [t.name, t.access]))
    assert.deepEqual(access, {
      tallyroll_exchange_rate: 'read', tallyroll_status: 'read', tallyroll_plan_sale: 'read', tallyroll_record_sale: 'write', tallyroll_plan_payment: 'read',
      tallyroll_record_payment: 'write', tallyroll_unposted_invoices: 'read', tallyroll_post_invoice: 'write', tallyroll_void_sale: 'write',
      tallyroll_plan_expense: 'read', tallyroll_record_expense: 'write',
      tallyroll_plan_supplier_payment: 'read', tallyroll_record_supplier_payment: 'write',
    })
  })

  it('a write tool asks for an idempotency key', () => {
    const { idempotency_key: _, ...noKey } = sale
    assert.equal((byName.get('tallyroll_record_sale')!.input as unknown as z.ZodTypeAny).safeParse(noKey).success, false)
    assert.equal((byName.get('tallyroll_record_payment')!.input as unknown as z.ZodTypeAny).safeParse({ ...payQuestion }).success, false)
    assert.equal((byName.get('tallyroll_record_supplier_payment')!.input as unknown as z.ZodTypeAny).safeParse(supplierPayQuestion).success, false)
  })

  it('an expense line takes a unit price or an amount, not both', () => {
    const input = byName.get('tallyroll_record_expense')!.input as unknown as z.ZodTypeAny
    const line = rent.lines[0]!
    assert.equal(input.safeParse({ ...rent, lines: [{ ...line, unit_price: 100000, quantity: 1 }] }).success, false)
    const { amount: _a, ...noAmount } = line
    assert.equal(input.safeParse({ ...rent, lines: [noAmount] }).success, false)
    assert.equal(input.safeParse({ ...rent, lines: [{ ...noAmount, unit_price: 60000, quantity: 2 }] }).success, true)
  })

  it('tallyroll_record_sale raises the invoice and posts its entry in one call; a retry records nothing new', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_sale', sale)
    assert.equal(r.blocked, false)
    assert.deepEqual(r.problems, [])
    assert.equal(r.invoice.status, 'finalized')
    assert.equal(r.invoice.total_cents, 120000)
    assert.equal(r.books, 'open')
    assert.equal(r.entry.id, `sale:${r.invoice.id}`)
    assert.equal(r.entry.source_ref, String(r.invoice.number))
    const side = (acc: string) => r.entry.lines.find((l: { account: string }) => l.account === acc)
    assert.equal(side('120.01.01.003').debit, 120000)
    assert.equal(side('600.01.01.001').credit, 100000)
    assert.equal(side('391.01.01.020').credit, 20000)
    assert.deepEqual(ops(f), ['invoice.create', 'invoice.finalize', 'ledger.post'])

    const again = await call(f, 'tallyroll_record_sale', sale)
    assert.equal(again.invoice.id, r.invoice.id)
    assert.equal(again.entry.id, r.entry.id)
    assert.equal(f.writes.length, 3, 'the retry wrote nothing')
  })

  it('a blocked sale is a result with its problems, and writes nothing', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_sale', { ...sale, lines: [{ product: 'prd_bare', quantity: 1 }] })
    assert.equal(r.blocked, true)
    assert.equal(r.invoice, null)
    assert.equal(r.entry, null)
    const p = r.problems.find((x: { code: string }) => x.code === 'product_no_account')
    assert.ok(p, JSON.stringify(r.problems))
    assert.equal(p.blocking, true)
    assert.equal(p.line, 0)
    assert.deepEqual(f.writes, [])

    const unknown = await call(f, 'tallyroll_record_sale', { ...sale, customer: 'nobody' })
    assert.equal(unknown.blocked, true)
    assert.deepEqual(unknown.problems.map((x: { code: string }) => x.code), ['customer_not_found'])
    assert.deepEqual(f.writes, [])
  })

  it('tallyroll_plan_sale shows the invoice, entry and totals and writes nothing', async () => {
    const f = setup()
    const plan = await call(f, 'tallyroll_plan_sale', saleQuestion)
    assert.equal(plan.blocked, false)
    assert.deepEqual(plan.totals, { net: 100000, vat: 20000, gross: 120000, functional_gross: 120000 })
    assert.equal(plan.invoice.lines.length, 2, 'the product line and its KDV line')
    assert.equal(plan.entry.lines.reduce((s: number, l: { debit: number }) => s + l.debit, 0), 120000)
    const blocked = await call(f, 'tallyroll_plan_sale', { ...saleQuestion, lines: [{ product: 'prd_bare', quantity: 1 }] })
    assert.equal(blocked.blocked, true)
    assert.deepEqual(f.writes, [])
    assert.equal(f.invoices.size, 0)
  })

  it('tallyroll_plan_payment shows the allocations and entry and writes nothing; tallyroll_record_payment does it all', async () => {
    const f = setup()
    const s = await call(f, 'tallyroll_record_sale', sale)
    const before = f.writes.length

    const plan = await call(f, 'tallyroll_plan_payment', payQuestion)
    assert.equal(plan.blocked, false)
    assert.deepEqual(plan.allocations.map((a: { invoice_id: string; amount: number; settles: boolean }) => [a.invoice_id, a.amount, a.settles]), [[s.invoice.id, 120000, true]])
    assert.equal(plan.remainder, 0)
    assert.equal(f.writes.length, before, 'planning wrote nothing')

    const r = await call(f, 'tallyroll_record_payment', pay)
    assert.equal(r.blocked, false)
    assert.equal(r.payment.amount_cents, 120000)
    assert.equal(r.invoices[0].status, 'paid')
    assert.equal(r.entry.id, `pay:${r.payment.id}`)
    assert.equal(r.entry.source_ref, 'EFT-77')
    assert.deepEqual(ops(f).slice(before), ['pay.charge', 'invoice.recordPayment', 'ledger.post'])

    const again = await call(f, 'tallyroll_record_payment', pay)
    assert.equal(again.payment.id, r.payment.id)
    assert.equal(f.writes.length, before + 3, 'the retry wrote nothing')
  })

  it('a blocked payment writes nothing', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_payment', { ...pay, cash_account: '600.01.01.001' })
    assert.equal(r.blocked, true)
    assert.ok(r.problems.some((p: { blocking: boolean }) => p.blocking))
    assert.equal(r.payment, null)
    assert.deepEqual(f.writes, [])
  })

  it('tallyroll_void_sale voids the invoice and reverses its entry; a retry writes nothing', async () => {
    const f = setup()
    const inv = f.raiseInvoice(abc, 'TRY', [{ description: 'Paket', quantity: 1, unit_price_cents: 100000, product_id: 'prd_pkg' }, tr.vatLine(20, 20000)])
    await call(f, 'tallyroll_post_invoice', { invoice: inv.id })
    const r = await call(f, 'tallyroll_void_sale', { invoice: inv.id, reason: 'yanlış müşteri' })
    assert.equal(r.blocked, false)
    assert.equal(r.invoice.status, 'void')
    assert.ok(r.reversal)
    const n = f.writes.length
    const again = await call(f, 'tallyroll_void_sale', { invoice: inv.id, reason: 'yanlış müşteri' })
    assert.equal(again.reversal.id, r.reversal.id)
    assert.equal(f.writes.length, n)
  })

  it('tallyroll_unposted_invoices lists an invoice raised elsewhere; tallyroll_post_invoice posts it once', async () => {
    const f = setup()
    const inv = f.raiseInvoice(abc, 'TRY', [{ description: 'Paket', quantity: 1, unit_price_cents: 100000, product_id: 'prd_pkg' }, tr.vatLine(20, 20000)])
    const free = f.raiseInvoice(abc, 'TRY', [{ description: 'Danışmanlık', quantity: 1, unit_price_cents: 50000 }])

    const list = await call(f, 'tallyroll_unposted_invoices', {})
    const of = (id: string) => list.invoices.find((u: { invoice: { id: string } }) => u.invoice.id === id)
    assert.equal(of(inv.id).blocked, false)
    assert.equal(of(free.id).blocked, true, 'a line with no product needs its books')
    assert.deepEqual(f.writes, [])

    const r = await call(f, 'tallyroll_post_invoice', { invoice: inv.id })
    assert.equal(r.blocked, false)
    assert.equal(r.entry.id, `sale:${inv.id}`)
    const stuck = await call(f, 'tallyroll_post_invoice', { invoice: free.id })
    assert.equal(stuck.blocked, true)
    assert.equal(stuck.entry, null)
    const fixed = await call(f, 'tallyroll_post_invoice', {
      invoice: free.id, overrides: { lines: [{ index: 0, account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.020' }], price_includes_vat: true },
    })
    assert.equal(fixed.blocked, false, JSON.stringify(fixed.problems))
    assert.equal(ops(f).filter((w) => w === 'ledger.post').length, 2)

    await call(f, 'tallyroll_post_invoice', { invoice: inv.id })
    assert.equal(ops(f).filter((w) => w === 'ledger.post').length, 2, 'posting again wrote nothing')
    assert.deepEqual((await call(f, 'tallyroll_unposted_invoices', {})).invoices, [])
  })

  it('tallyroll_record_expense on credit: expense and input VAT against the supplier\'s payable, its defaults remembered', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_expense', rent)
    assert.equal(r.blocked, false)
    assert.deepEqual(r.problems, [])
    assert.equal(r.entry.id, 'purchase:sup_kira:K-2026-11')
    assert.equal(r.entry.source, 'invoice_in')
    assert.equal(r.entry.source_ref, 'K-2026-11')
    assertPostable(r.entry, f.chart)
    assert.deepEqual(sideOf(r.entry, '770.01'), { debit: 120000, credit: 0 })
    assert.deepEqual(sideOf(r.entry, '191.01.020'), { debit: 24000, credit: 0 })
    assert.deepEqual(sideOf(r.entry, '320.01.001'), { debit: 0, credit: 144000 })
    assert.deepEqual(r.totals, { net: 120000, vat: 24000, gross: 144000, functional_gross: 144000, reverse_charge_vat: 0 })
    assert.equal(expenseDefaultsOf(r.supplier).account, '770.01')
    assert.equal(r.supplier.metadata.crm, 'keep-me', 'the supplier\'s other metadata is kept')
    assert.deepEqual(ops(f), ['ledger.post', 'customers.update'])
  })

  it('tallyroll_record_expense paid on the spot: no supplier, the bank credited', async () => {
    const f = setup()
    const noKey = await call(f, 'tallyroll_record_expense', bankFee)
    assert.equal(noKey.blocked, true, 'no supplier invoice number: a key is required')
    assert.deepEqual(codes(noKey.problems), ['idempotency_key_required'])
    assert.deepEqual(f.writes, [])

    const r = await call(f, 'tallyroll_record_expense', { ...bankFee, idempotency_key: 'fee-2026-11' })
    assert.equal(r.blocked, false)
    assert.equal(r.entry.id, 'purchase:fee-2026-11')
    assert.equal(r.supplier, null)
    assertPostable(r.entry, f.chart)
    assert.deepEqual(sideOf(r.entry, '102.01.001'), { debit: 0, credit: 3500 })
    assert.deepEqual(ops(f), ['ledger.post'])
  })

  it('tallyroll_record_expense under reverse charge: the supplier owed the net, KDV-2 to input VAT and 360 in TRY', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_expense', hetznerInvoice)
    assert.equal(r.blocked, false, JSON.stringify(r.problems))
    assertPostable(r.entry, f.chart)
    assert.equal(sideOf(r.entry, '320.02.001').credit, 172806, '50 USD at 34.5612, the net only')
    assert.deepEqual(sideOf(r.entry, '191.02.020'), { debit: 34561, credit: 0 })
    assert.deepEqual(sideOf(r.entry, '360.02'), { debit: 0, credit: 34561 })
    assert.equal(r.totals.reverse_charge_vat, 34561)
    assert.equal(expenseDefaultsOf(r.supplier).reverseCharge, true)
  })

  it('the same supplier invoice twice returns already_recorded with the existing entry and writes nothing', async () => {
    const f = setup()
    const a = await call(f, 'tallyroll_record_expense', rent)
    const before = f.writes.length
    const b = await call(f, 'tallyroll_record_expense', rent)
    assert.equal(b.blocked, false)
    assert.deepEqual(b.problems.map((p: { code: string; blocking: boolean }) => [p.code, p.blocking]), [['already_recorded', false]])
    assert.equal(b.entry.id, a.entry.id)
    assert.equal(f.writes.length, before)
    assert.equal(f.entries.size, 1)
  })

  it('a blocked expense writes nothing', async () => {
    const f = setup()
    const r = await call(f, 'tallyroll_record_expense', { ...rent, supplier: 'sup_namesilo', lines: [{ ...rent.lines[0]!, account: '600.01.01.001' }] })
    assert.equal(r.blocked, true)
    assert.equal(r.entry, null)
    assert.deepEqual(codes(r.problems.filter((p: { blocking: boolean }) => p.blocking)), ['account_wrong_kind'])
    const unknown = await call(f, 'tallyroll_record_expense', { ...rent, supplier: 'sup_nope' })
    assert.deepEqual(codes(unknown.problems), ['supplier_not_found'])
    const inclusive = await call(f, 'tallyroll_record_expense', { ...hetznerInvoice, price_includes_vat: true })
    assert.ok(codes(inclusive.problems).includes('reverse_charge_inclusive'))
    assert.deepEqual(f.writes, [], 'not even the new supplier\'s payable was opened')
  })

  it('tallyroll_plan_expense and tallyroll_plan_supplier_payment write nothing', async () => {
    const f = setup()
    const plan = await call(f, 'tallyroll_plan_expense', { ...rent, supplier: 'sup_namesilo' })
    assert.equal(plan.blocked, false)
    assert.deepEqual(codes(plan.problems), ['payable_will_open'])
    assert.deepEqual(plan.accounts_to_open.map((a: { code: string }) => a.code), ['320.01.003'])
    assert.equal(plan.entry.id, 'purchase:sup_namesilo:K-2026-11')
    assert.equal(plan.totals.gross, 144000)
    assert.equal(plan.supplier.id, 'sup_namesilo')
    assert.equal(plan.existing_entry, undefined)
    const sp = await call(f, 'tallyroll_plan_supplier_payment', supplierPayQuestion)
    assert.equal(sp.blocked, false)
    assert.equal(sp.owed, 0)
    assert.deepEqual(f.writes, [])

    await call(f, 'tallyroll_record_expense', rent)
    const before = f.writes.length
    const again = await call(f, 'tallyroll_plan_expense', rent)
    assert.equal(again.existing_entry.id, 'purchase:sup_kira:K-2026-11', 'the plan says it is in the books already')
    assert.equal(f.writes.length, before)
  })

  it('tallyroll_record_supplier_payment settles what the payable holds; the remainder goes to advances, flagged', async () => {
    const f = setup()
    await call(f, 'tallyroll_record_expense', rent) // Kirci is owed 1.440,00
    const before = f.writes.length
    const plan = await call(f, 'tallyroll_plan_supplier_payment', supplierPayQuestion)
    assert.deepEqual([plan.owed, plan.to_payable, plan.remainder], [144000, 144000, 56000])
    assert.equal(f.writes.length, before, 'planning wrote nothing')

    const r = await call(f, 'tallyroll_record_supplier_payment', supplierPay)
    assert.equal(r.blocked, false)
    assert.deepEqual(codes(r.problems), ['supplier_advances_will_open', 'advance_paid'])
    assert.deepEqual([r.owed, r.to_payable, r.remainder], [144000, 144000, 56000])
    assert.equal(r.entry.id, 'payout:po-1')
    assert.equal(r.entry.source_ref, 'EFT 4411')
    assert.equal(r.entry.flagged, true)
    assertPostable(r.entry, f.chart)
    assert.equal(sideOf(r.entry, '320.01.001').debit, 144000)
    assert.equal(sideOf(r.entry, '159.01.001').debit, 56000)
    assert.deepEqual(accountsOf(r.supplier), ['320.01.001', '159.01.001'])
    assert.equal(f.payments.size, 0, 'pay-service is not called')

    const n = f.writes.length
    const again = await call(f, 'tallyroll_record_supplier_payment', supplierPay)
    assert.equal(again.entry.id, r.entry.id)
    assert.equal(f.writes.length, n, 'the retry wrote nothing')
    const done = await call(f, 'tallyroll_plan_supplier_payment', supplierPay)
    assert.equal(done.existing_entry.id, 'payout:po-1')
  })

  it('tallyroll_record_payment needs cash_account with the books open, as a blocked result', async () => {
    const f = setup()
    await call(f, 'tallyroll_record_sale', sale)
    const before = f.writes.length
    const { cash_account: _c, ...noCash } = pay
    const r = await call(f, 'tallyroll_record_payment', noCash)
    assert.equal(r.blocked, true)
    assert.equal(r.books, 'open')
    assert.ok(codes(r.problems).includes('account_unknown'), JSON.stringify(r.problems))
    assert.equal(r.payment, null)
    assert.equal(f.writes.length, before, 'nothing charged or posted')
  })
})

// ── an organization that keeps no books (decision 18) ───────────────────────────────────────────

describe('with the books not open', () => {
  it('tallyroll_status says off; with the books open it counts open invoices and flagged entries', async () => {
    const off = noBooks()
    const s = await call(off, 'tallyroll_status', {})
    assert.deepEqual(s, { books: 'off', functional_currency: 'TRY', country: 'TR', counts: { open_invoices: 0, flagged_entries: 0 } })

    const f = setup()
    // The fakes' ledger ignores `flagged`; ledger-service filters on it. Filter here as it does.
    const ledger = f.clients.ledger
    const clients = { ...f.clients, ledger: { ...ledger, entriesPage: async (o: { flagged?: boolean; limit?: number } = {}) => {
      const page = await ledger.entriesPage({ limit: 10_000 })
      const rows = page.entries.filter((e) => !o.flagged || (e as { flagged?: boolean }).flagged)
      return { entries: rows.slice(0, o.limit ?? 500), next_offset: rows.length > (o.limit ?? 500) ? o.limit ?? 500 : null }
    } } }
    const withFlagged = { ...f, clients } as unknown as F
    await call(withFlagged, 'tallyroll_record_sale', sale) // open: 1.200,00 owed
    await call(withFlagged, 'tallyroll_record_expense', rent)
    await call(withFlagged, 'tallyroll_record_supplier_payment', supplierPay) // more than owed: flagged
    const writes = f.writes.length
    const open = await call(withFlagged, 'tallyroll_status', {})
    assert.deepEqual(open, { books: 'open', functional_currency: 'TRY', country: 'TR', counts: { open_invoices: 1, flagged_entries: 1 } })
    assert.equal(f.writes.length, writes, 'read only')
  })

  it('a ledger that refuses is an error, never books off', async () => {
    const f = fakes({ chart: [], customers: [abc], products: [pkg], ledger: 'forbidden' })
    for (const [name, args] of [['tallyroll_status', {}], ['tallyroll_plan_sale', { customer: sale.customer, lines: sale.lines, price_includes_vat: false, currency: 'TRY', date: sale.date }], ['tallyroll_record_sale', sale]] as const) {
      await assert.rejects(call(f, name, args), (e: { code?: string; status?: number }) => e.code === 'ledger_refused' && e.status === 403, name)
    }
    assert.deepEqual(f.writes, [])
  })

  it('a sale raises and finalizes the invoice, posts no entry, and says books_off without blocking', async () => {
    const f = noBooks()
    const plan = await call(f, 'tallyroll_plan_sale', saleQuestion)
    assert.equal(plan.blocked, false)
    assert.equal(plan.books, 'off')
    assert.equal(plan.entry, null, 'no entry is shown when none will be posted')
    assert.equal(plan.totals.gross, 120000, 'the product\'s VAT rate still makes the KDV line')

    const r = await call(f, 'tallyroll_record_sale', sale)
    assert.equal(r.blocked, false)
    assert.equal(r.books, 'off')
    assert.deepEqual(r.problems.map((p: { code: string; blocking: boolean }) => [p.code, p.blocking]), [['books_off', false]])
    assert.equal(r.invoice.status, 'finalized')
    assert.equal(r.invoice.total_cents, 120000)
    assert.equal(r.entry, null)
    assert.deepEqual(ops(f), ['invoice.create', 'invoice.finalize'])
    assert.equal(f.entries.size, 0)

    const free = await call(f, 'tallyroll_record_sale', { ...sale, lines: [{ description: 'Danışmanlık', quantity: 1, unit_price: 50000 }], idempotency_key: 'sale-free' })
    assert.equal(free.blocked, false, 'a free line needs no account with the books off')
    assert.equal(free.invoice.total_cents, 50000)
  })

  it('a payment is charged and applied with no cash_account and no entry; books_off does not block', async () => {
    const f = noBooks()
    const s = await call(f, 'tallyroll_record_sale', sale)
    const before = f.writes.length
    const { cash_account: _c, ...noCash } = pay
    const { cash_account: _qc, ...noCashQuestion } = payQuestion

    const plan = await call(f, 'tallyroll_plan_payment', noCashQuestion)
    assert.equal(plan.blocked, false)
    assert.equal(plan.books, 'off')
    assert.equal(plan.entry, null)
    assert.deepEqual(plan.allocations.map((a: { invoice_id: string; amount: number }) => [a.invoice_id, a.amount]), [[s.invoice.id, 120000]])

    const r = await call(f, 'tallyroll_record_payment', noCash)
    assert.equal(r.blocked, false)
    assert.equal(r.books, 'off')
    assert.deepEqual(codes(r.problems), ['books_off'])
    assert.equal(r.payment.amount_cents, 120000)
    assert.equal(r.invoices[0].status, 'paid')
    assert.equal(r.entry, null)
    assert.deepEqual(ops(f).slice(before), ['pay.charge', 'invoice.recordPayment'])
    assert.equal(f.entries.size, 0)

    const more = await call(f, 'tallyroll_record_payment', { ...noCash, amount: 5000, idempotency_key: 'eft-78' })
    assert.equal(more.blocked, true, 'an amount that settles no invoice')
    assert.ok(codes(more.problems).includes('payment_unallocated'))
    assert.equal(more.payment, null)
  })

  it('an expense or a supplier payment is blocked with books_off and writes nothing', async () => {
    const f = noBooks()
    for (const [name, args] of [
      ['tallyroll_plan_expense', rent], ['tallyroll_record_expense', rent],
      ['tallyroll_plan_supplier_payment', supplierPayQuestion], ['tallyroll_record_supplier_payment', supplierPay],
      ['tallyroll_post_invoice', { invoice: 'inv_1' }],
    ] as const) {
      const r = await call(f, name, args)
      assert.equal(r.blocked, true, name)
      assert.equal(r.books, 'off', name)
      assert.deepEqual(codes(r.problems), ['books_off'], name)
      assert.equal(r.entry, null, name)
    }
    assert.deepEqual((await call(f, 'tallyroll_unposted_invoices', {})).invoices, [])
    assert.deepEqual(f.writes, [])
  })
})

// ── the house rule, through the real mount ──────────────────────────────────────────────────────

describe('a read-only grant', () => {
  const RESOURCE = 'https://tallyroll.test/v1/mcp'
  const ISSUER = 'https://auth.test/v1/auth'
  const AUTH_URL = 'http://auth.internal/api'

  async function mount() {
    const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    const key = await loadSigningKey(pem)
    const f = setup()
    const mcp = mcpServer<SupplierPaymentClients>({
      resource: RESOURCE, issuer: ISSUER, auth_url: AUTH_URL, service_token: async () => 'svc', jwks: jwks(key),
      tools: composeTools(tools as McpTool<SupplierPaymentClients>[]),
      clients: () => f.clients,
      // The token exchange at auth-service. @baseworks/mcp 0.2 reads who is acting and what they
      // may do from the exchanged token, so the stand-in answers with the grant's own token (an
      // agent's, with its access), as auth-service's realm token carries the same claims.
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const subject = new URLSearchParams(String(init?.body ?? '')).get('subject_token') ?? ''
        return new Response(JSON.stringify({ access_token: subject, token_type: 'Bearer', expires_in: 300 }), { status: 200 })
      }) as typeof fetch,
    })
    const app = new Hono()
    mcp.mount(app, { path: '/v1/mcp' })
    const appFetch = (url: string | URL | Request, init?: RequestInit) => Promise.resolve(app.fetch(new Request(url as never, init)))
    let n = 0
    const token = (access: Array<'read' | 'write'>) => mint(key, {
      sub: 'agent-1', type: 'assistant', kind: 'agent', via: 'oauth', actor: 'agent:test@ada', on_behalf_of: 'user:u1',
      credential_id: `grant-${++n}`, access, client_id: 'https://client.test', client: 'mcp',
    } as never, { issuer: ISSUER, audience: RESOURCE, expires_in_seconds: 300 })
    const connect = async (access: Array<'read' | 'write'>) => {
      const client = new Client({ name: 'test', version: '0.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(RESOURCE), {
        fetch: appFetch, requestInit: { headers: { Authorization: `Bearer ${await token(access)}` } },
      }))
      return client
    }
    return { f, connect, appFetch, token }
  }

  it('sees only the read tools and is refused a write tool with insufficient_scope; nothing is written', async () => {
    const { f, connect, appFetch, token } = await mount()
    const reader = await connect(['read'])
    const names = (await reader.listTools()).tools.map((t) => t.name).sort()
    assert.deepEqual(names, ['tallyroll_exchange_rate', 'tallyroll_plan_expense', 'tallyroll_plan_payment', 'tallyroll_plan_sale', 'tallyroll_plan_supplier_payment', 'tallyroll_status', 'tallyroll_unposted_invoices'])
    await reader.close()

    const res = await appFetch(RESOURCE, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token(['read'])}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tallyroll_record_sale', arguments: sale } }),
    })
    assert.equal(res.status, 403)
    assert.equal(((await res.json()) as { error: string }).error, 'insufficient_scope')
    for (const name of ['tallyroll_record_expense', 'tallyroll_record_supplier_payment']) {
      const refused = await appFetch(RESOURCE, {
        method: 'POST',
        headers: { authorization: `Bearer ${await token(['read'])}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: name === 'tallyroll_record_expense' ? rent : supplierPay } }),
      })
      assert.equal(refused.status, 403, name)
    }
    assert.deepEqual(f.writes, [])

    const writer = await connect(['read', 'write'])
    assert.equal((await writer.listTools()).tools.length, 13)
    const r = (await writer.callTool({ name: 'tallyroll_record_sale', arguments: sale })) as { content: Array<{ text: string }>; isError?: boolean }
    assert.ok(!r.isError, r.content[0]?.text ?? '')
    assert.equal(JSON.parse(r.content[0]!.text).blocked, false)
    await writer.close()
  })
})
