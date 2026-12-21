import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { abc, landlord, xyz } from './__fixtures__/books.ts'
import {
  ABC_ADV, ABC_RECV, HETZNER, IN_VAT20, LANDLORD, RENT, SALES, SERVERS, TL_BANK, TL_CASH, VAT20, XYZ_RECV,
  cr, dr, entry, fx, input, invoice, movement, payment, period,
} from './__fixtures__/sheet.ts'
import { epochOf } from './chart.ts'
import { tr } from './packs/tr.ts'
import { agree, buildSheet, buildGrid, type Sheet, type Trail } from './sheet/index.ts'
import type { SheetInput } from './sheet/types.ts'

const build = (over: Partial<SheetInput>) => buildSheet(tr, input(over))
const stations = (t: Trail) => t.stations.map((s) => `${s.code}${s.done ? '+' : '-'}`).join(' ')
const only = (s: Sheet, kind?: string) => {
  const ts = Object.values(s.trails).filter((t) => !kind || t.kind === kind)
  assert.equal(ts.length, 1, `one ${kind ?? ''} trail: ${ts.map((t) => t.id).join(', ')}`)
  return ts[0]!
}
const consistent = (s: Sheet) => assert.deepEqual(agree(s, buildGrid(tr, s)), [])

// A sale of 1.000 + 200 KDV to ABC on 3 March, paid on 10 March into the bank.
const inv1 = invoice('inv_1', abc, '2026-03-03', 120000, { status: 'paid', amount_paid_cents: 120000, due_at: epochOf('2026-03-17') })
const saleEntry = entry('sale:inv_1', '2026-03-03', [dr(ABC_RECV, 120000), cr(SALES, 100000), cr(VAT20, 20000)], { source: 'invoice_out', source_ref: '1' })
const pay1 = payment('pay_1', abc, '2026-03-10', 120000)
const payEntry = entry('pay:pay_1', '2026-03-10', [dr(TL_BANK, 120000), cr(ABC_RECV, 120000, '#1')], { source: 'bank' })

describe('sale trails', () => {
  it('a back-dated invoice shows its first stop at the invoice date', () => {
    const late = invoice('inv_bd', abc, '2026-03-03', 1000, { created_at: epochOf('2026-03-21') })
    const t = only(build({ invoices: [late] }))
    assert.equal(t.stations.find((x) => x.code === 'recorded')!.date, '2026-03-03')
    assert.equal(t.stations.find((x) => x.code === 'invoiced')!.date, '2026-03-03')
  })

  it('an invoice, its entry, its payment, the payment entry and the bank line are one trail', () => {
    const s = build({ invoices: [inv1], entries: [saleEntry, payEntry], payments: [pay1], movements: [movement('mv_1', '2026-03-11', 120000, { entry_id: 'pay:pay_1' })] })
    const t = only(s)
    assert.equal(t.id, 'sale:inv_1')
    assert.equal(stations(t), 'recorded+ invoiced+ in_books+ paid+ in_bank+ sealed-')
    assert.deepEqual(t.entry_ids, ['sale:inv_1', 'pay:pay_1'])
    assert.deepEqual(t.payment_ids, ['pay_1'])
    assert.deepEqual(t.movement_ids, ['mv_1'])
    assert.deepEqual(t.days, ['2026-03-03', '2026-03-10', '2026-03-11'])
    assert.equal(t.date, '2026-03-03')
    assert.equal(t.amount, 120000)
    assert.equal(t.functional, 120000)
    assert.equal(t.cari_id, 'cus_abc')
    assert.equal(t.title, 'Hizmet inv_1')
    assert.equal(t.stations.find((x) => x.code === 'paid')!.date, '2026-03-10')
    // Everything done but the seal, March is over: the accountant's.
    assert.equal(t.holder, 'accountant')
    consistent(s)
  })

  it('without bank statements in the organization there is no in_bank stop', () => {
    const t = only(build({ invoices: [inv1], entries: [saleEntry, payEntry], payments: [pay1] }))
    assert.equal(stations(t), 'recorded+ invoiced+ in_books+ paid+ sealed-')
  })

  it('an unpaid invoice waits on the customer', () => {
    const inv = invoice('inv_2', xyz, '2026-11-02', 50000, { due_at: epochOf('2026-11-12') })
    const t = only(build({ invoices: [inv], entries: [entry('sale:inv_2', '2026-11-02', [dr(XYZ_RECV, 50000), cr(SALES, 50000)], { source: 'invoice_out', source_ref: '2' })] }))
    assert.equal(stations(t), 'recorded+ invoiced+ in_books+ paid- sealed-')
    assert.equal(t.holder, 'customer')
    assert.equal(t.open, 50000)
    assert.equal(t.due, '2026-11-12')
  })

  it('an entry is found by its source_ref when it has another id (imported, posted by hand)', () => {
    const t = only(build({ invoices: [invoice('inv_7', abc, '2026-05-05', 1000)], entries: [entry('e-77', '2026-05-05', [dr(ABC_RECV, 1000), cr(SALES, 1000)], { source: 'invoice_out', source_ref: '7' })] }))
    assert.deepEqual(t.entry_ids, ['e-77'])
  })

  it('drafts and voids are ignored', () => {
    const s = build({ invoices: [invoice('inv_8', abc, '2026-05-05', 1000, { status: 'draft' }), invoice('inv_9', abc, '2026-05-05', 1000, { status: 'void' })] })
    assert.equal(Object.keys(s.trails).length, 0)
  })

  it('a payment joins its invoice by pay-service\'s invoice_id, by invoice-service\'s records, by the entry memo, or oldest first', () => {
    const a = invoice('inv_10', abc, '2026-04-01', 1000, { status: 'paid', amount_paid_cents: 1000 })
    const b = invoice('inv_11', abc, '2026-04-02', 1000, { status: 'paid', amount_paid_cents: 1000 })
    const c = invoice('inv_12', abc, '2026-04-03', 1000, { status: 'paid', amount_paid_cents: 1000 })
    const d = invoice('inv_13', abc, '2026-04-04', 1000, { status: 'paid', amount_paid_cents: 1000 })
    const s = build({
      invoices: [a, b, c, d],
      payments: [
        payment('p_id', abc, '2026-04-20', 1000, { invoice_id: 'inv_12' }),
        payment('p_ref', abc, '2026-04-21', 1000),
        payment('p_memo', abc, '2026-04-22', 1000),
        payment('p_old', abc, '2026-04-23', 1000),
      ],
      invoice_payments: [{ invoice_id: 'inv_13', amount_cents: 1000, reference: 'pay:p_ref' }],
      entries: [entry('pay:p_memo', '2026-04-22', [dr(TL_BANK, 1000), cr(ABC_RECV, 1000, '#11')], { source: 'bank' })],
    })
    assert.deepEqual(s.trails['sale:inv_12']!.payment_ids, ['p_id'])
    assert.deepEqual(s.trails['sale:inv_13']!.payment_ids, ['p_ref'])
    assert.deepEqual(s.trails['sale:inv_11']!.payment_ids, ['p_memo'])
    assert.deepEqual(s.trails['sale:inv_11']!.entry_ids, ['pay:p_memo'])
    assert.deepEqual(s.trails['sale:inv_10']!.payment_ids, ['p_old'])
  })

  it('a payment that settled two invoices belongs to the first; both show it as paid', () => {
    const a = invoice('inv_20', abc, '2026-06-01', 1000, { status: 'paid', amount_paid_cents: 1000 })
    const b = invoice('inv_21', abc, '2026-06-02', 500, { status: 'paid', amount_paid_cents: 500 })
    const s = build({ invoices: [a, b], payments: [payment('p', abc, '2026-06-10', 1500)] })
    assert.deepEqual(s.trails['sale:inv_20']!.payment_ids, ['p'])
    assert.deepEqual(s.trails['sale:inv_21']!.payment_ids, [])
    assert.equal(s.trails['sale:inv_21']!.stations.find((x) => x.code === 'paid')!.date, '2026-06-10')
  })

  it('a payment that settled no invoice is a bank trail; a failed payment is left out', () => {
    const s = build({ payments: [payment('p_adv', abc, '2026-06-10', 1500), payment('p_fail', abc, '2026-06-11', 9, { status: 'failed' })], entries: [entry('pay:p_adv', '2026-06-10', [dr(TL_BANK, 1500), cr(ABC_ADV, 1500)], { source: 'bank', flagged: true, todo: 'advance' })] })
    const t = only(s)
    assert.equal(t.kind, 'bank')
    assert.deepEqual(t.payment_ids, ['p_adv'])
    assert.equal(stations(t), 'paid+ in_books- sealed-')
    assert.equal(t.holder, 'you')
    assert.equal(t.question!.kind, 'flagged_entry')
  })

  it('an imported invoice_out entry is a sale made of its entry alone, with no paid stop', () => {
    const e = entry('imp-1', '2026-02-10', [dr(ABC_RECV, 6000), cr(SALES, 5000), cr(VAT20, 1000)], { source: 'invoice_out', source_ref: 'BSE2026000000096', payee: 'ABC Ltd' })
    const t = only(build({ entries: [e] }))
    assert.equal(t.id, 'sale:entry:imp-1')
    assert.equal(stations(t), 'recorded+ invoiced+ in_books+ sealed-')
    assert.equal(t.stations[1]!.ref, 'BSE2026000000096')
    assert.equal(t.amount, 6000)
    assert.equal(t.cari_id, 'cus_abc')
    assert.equal(t.holder, 'accountant')
  })
})

describe('expense trails', () => {
  const bill = entry('purchase:sup_kira:K-1', '2026-07-01', [dr(RENT, 100000), dr(IN_VAT20, 20000), cr(LANDLORD, 120000)], { source: 'invoice_in', source_ref: 'K-1', payee: landlord.name })
  const payout = entry('payout:k1', '2026-07-05', [dr(LANDLORD, 120000), cr(TL_BANK, 120000)], { source: 'bank', payee: landlord.name })

  it('a supplier invoice and the payment tied to it by account and amount', () => {
    const s = build({ entries: [bill, payout] })
    const t = only(s)
    assert.equal(t.kind, 'expense')
    assert.equal(stations(t), 'recorded+ in_books+ paid+ sealed-')
    assert.deepEqual(t.entry_ids, ['purchase:sup_kira:K-1', 'payout:k1'])
    assert.equal(t.amount, -120000)
    assert.equal(t.cari_id, 'sup_kira')
    assert.equal(t.stations[1]!.date, '2026-07-05')
    consistent(s)
  })

  it('an unpaid expense waits on nobody in particular', () => {
    const t = only(build({ entries: [bill] }))
    assert.equal(stations(t), 'recorded+ in_books+ paid- sealed-')
    assert.equal(t.holder, null)
  })

  it('paid on the spot: the entry credits cash', () => {
    const t = only(build({ entries: [entry('purchase:x', '2026-07-01', [dr(RENT, 500), cr(TL_CASH, 500)], { source: 'invoice_in' })] }))
    assert.equal(stations(t), 'recorded+ in_books+ paid+ sealed-')
  })

  it('a payment that two expenses could be is not tied: it is its own bank trail', () => {
    const twin = { ...bill, id: 'purchase:sup_kira:K-2', source_ref: 'K-2', created_at: bill.created_at + 1 }
    const s = build({ entries: [bill, twin, payout] })
    assert.equal(Object.values(s.trails).filter((t) => t.kind === 'expense').length, 2)
    assert.deepEqual(only(s, 'bank').entry_ids, ['payout:k1'])
  })

  it('month by month the same amount ties to its own month (the earlier one is already tied)', () => {
    const feb = { ...bill, id: 'b2', date: '2026-08-01', created_at: epochOf('2026-08-01') }
    const payFeb = { ...payout, id: 'payout:k2', date: '2026-08-05', created_at: epochOf('2026-08-05') }
    const s = build({ entries: [bill, payout, feb, payFeb] })
    assert.deepEqual(s.trails['expense:b2']!.entry_ids, ['b2', 'payout:k2'])
  })

  it('a dollar payment ties by its dollar amount', () => {
    const b = entry('purchase:h', '2026-03-01', [fx(dr(SERVERS, 340000), 'USD', 10000, '34'), fx(cr(HETZNER, 340000), 'USD', 10000, '34')], { source: 'invoice_in' })
    const p = entry('payout:h', '2026-03-20', [fx(dr(HETZNER, 350000), 'USD', 10000, '35'), fx(cr('102.02.001', 350000), 'USD', 10000, '35')], { source: 'bank' })
    const t = only(build({ entries: [b, p] }))
    assert.equal(t.currency, 'USD')
    assert.equal(t.amount, -10000)
    assert.deepEqual(t.entry_ids, ['purchase:h', 'payout:h'])
  })
})

describe('bank and entry trails', () => {
  it('a bank line nobody explained is a bank trail with a question and candidates', () => {
    const open = invoice('inv_30', abc, '2026-10-01', 120000)
    const named = invoice('inv_31', abc, '2026-10-05', 99)
    const s = build({ invoices: [open, named], movements: [movement('mv_9', '2026-11-18', 120000, { description: 'HAVALE ABC LTD ODEME' })] })
    const t = s.trails['bank:movement:mv_9']!
    assert.equal(stations(t), 'in_bank+ in_books- sealed-')
    assert.equal(t.holder, 'you')
    assert.equal(t.question!.kind, 'unmatched_movement')
    assert.deepEqual(t.question!.candidates, ['inv_30', 'inv_31'])
    assert.equal(t.question!.text, 'HAVALE ABC LTD ODEME')
  })

  it('a bank entry that is no sale or expense is a bank trail; a manual one an entry trail', () => {
    const s = build({ entries: [entry('fee', '2026-02-02', [dr('780.01', 35), cr(TL_BANK, 35)], { source: 'bank' }), entry('acc', '2026-02-03', [dr(RENT, 10), cr(LANDLORD, 10)], { source: 'opening' })] })
    assert.equal(stations(s.trails['bank:fee']!), 'in_books+ sealed-')
    assert.equal(s.trails['bank:fee']!.amount, -35)
    assert.equal(stations(s.trails['entry:acc']!), 'in_books+ sealed-')
    assert.equal(s.trails['entry:acc']!.amount, 0)
  })
})

describe('questions', () => {
  it('flagged_entry, unposted_invoice, unmatched_movement; the "you" tray counts them', () => {
    const inv = invoice('inv_40', abc, '2026-09-01', 1000)
    const s = build({
      invoices: [inv],
      unposted_invoice_ids: ['inv_40'],
      entries: [entry('f', '2026-09-02', [dr(RENT, 10), cr(TL_BANK, 10)], { flagged: true, todo: 'what was it?' })],
      movements: [movement('mv', '2026-09-03', -10)],
    })
    assert.deepEqual(s.questions.map((q) => q.kind), ['unposted_invoice', 'flagged_entry', 'unmatched_movement'])
    assert.equal(s.questions[1]!.text, 'what was it?')
    assert.equal(s.trays.you, 3)
    const sale = s.trails['sale:inv_40']!
    assert.equal(sale.question!.kind, 'unposted_invoice')
    assert.equal(stations(sale), 'recorded+ invoiced+ in_books- paid- in_bank- sealed-')
    assert.equal(sale.holder, 'you')
  })
})

describe('reversed entries', () => {
  it('an entry and its reversal are one trail off the days and counts, yet in the balances', () => {
    const wrong = entry('w', '2026-04-28', [dr(RENT, 5000), cr(TL_BANK, 5000)], { reversed_by: 'r', flagged: true, todo: 'x' })
    const rev = entry('r', '2026-05-02', [dr(TL_BANK, 5000), cr(RENT, 5000)], { source: 'reversal' })
    const opening = entry('o', '2025-12-31', [dr(TL_BANK, 10000), cr('500', 10000)], { source: 'opening' })
    const s = build({ entries: [opening, wrong, rev] })
    assert.deepEqual(Object.keys(s.trails), [])
    assert.deepEqual(Object.keys(s.reversals!), ['reversal:w'])
    assert.equal(s.questions.length, 0)
    const apr = s.months[3]!
    const may = s.months[4]!
    assert.equal(apr.days.find((d) => d.date === '2026-04-28')!.state, 'blank')
    assert.equal(apr.days.find((d) => d.date === '2026-04-28')!.entries, 0)
    assert.equal(apr.figures.items, 0)
    assert.deepEqual(apr.figures.bank, { TRY: 5000 })
    assert.deepEqual(may.figures.bank, { TRY: 10000 })
    assert.equal(apr.figures.outflow, 5000)
    assert.equal(may.figures.inflow, 5000)
    consistent(s)
  })
})
