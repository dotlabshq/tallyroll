import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chart } from './__fixtures__/books.ts'
import { generate } from './__fixtures__/sheet.ts'
import { under } from './chart.ts'
import { tr } from './packs/tr.ts'
import { agree, buildGrid, buildSheet, filterSheet, type Sheet } from './sheet/index.ts'
import { buildTrails, context } from './sheet/trails.ts'
import type { SheetInput } from './sheet/types.ts'

// Property-style: the same invariants over many generated organization-years (see `generate`:
// sales, dollar sales, expenses and supplier payments, transfers into dollars, revaluations,
// wages, reversed pairs, flagged entries, unmatched bank lines, last year's entries).

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 11, 42]
const isCash = (code: string) => tr.cashRoots.some((r) => under(code, r))
const isFx = (code: string) => under(code, tr.fxGainRoot) || under(code, tr.fxLossRoot)
const roundTrip = (s: Sheet): Sheet => JSON.parse(JSON.stringify(s))

/**
 * Computed here from the input alone, independently of the sheet: per month, the change of
 * functional cash and bank (every cash line of every entry dated in the month, reversed ones
 * included), and the part of it that is no flow: entries whose other lines are all exchange gains
 * or losses, or that have none (transfers between own accounts, revaluations).
 */
function byHand(input: SheetInput) {
  const out = new Map<string, { change: number; internal: number }>()
  for (const e of input.entries) {
    const m = e.date.slice(0, 7)
    if (!m.startsWith(String(input.year))) continue
    const cash = e.lines.filter((l) => isCash(l.account)).reduce((s, l) => s + l.debit - l.credit, 0)
    const internal = e.lines.every((l) => isCash(l.account) || isFx(l.account))
    const o = out.get(m) ?? { change: 0, internal: 0 }
    o.change += cash
    if (internal) o.internal += cash
    out.set(m, o)
  }
  return out
}

describe('invariants over generated books', () => {
  for (const seed of SEEDS) {
    const input = generate(seed, 600)
    const sheet = buildSheet(tr, input)
    const grid = buildGrid(tr, sheet)

    it(`seed ${seed}: agree() finds nothing, whole and after a JSON round trip`, () => {
      assert.deepEqual(agree(sheet, grid), [])
      const back = roundTrip(sheet)
      assert.deepEqual(agree(back, buildGrid(tr, back)), [])
    })

    it(`seed ${seed}: for every month, inflow − outflow is the change of functional cash and bank less what is no flow`, () => {
      // What is asserted: Σ over the month's entries of their functional cash lines, minus that
      // of entries with no outside counterpart (transfers between own cash accounts, entries
      // whose other side is only an exchange gain or loss), equals inflow − outflow. Why: a flow
      // is money that came from or went to someone else; a transfer moves it between our own
      // accounts and a revaluation only re-prices it, so they change the balance and not the flow.
      const hand = byHand(input)
      let prev = sheet.opening!.bank_functional
      for (const m of sheet.months) {
        const h = hand.get(m.month) ?? { change: 0, internal: 0 }
        assert.equal(m.figures.inflow - m.figures.outflow, h.change - h.internal, m.month)
        assert.equal(m.figures.bank_functional! - prev, h.change, `${m.month}: bank_functional`)
        prev = m.figures.bank_functional!
      }
    })

    it(`seed ${seed}: the last day's balance is the next month's opening`, () => {
      for (let i = 0; i + 1 < sheet.months.length; i++) {
        const last = sheet.months[i]!.days.at(-1)!.balance
        const first = sheet.months[i + 1]!.days[0]!
        const opening: Record<string, number> = { ...first.balance }
        for (const [c, v] of Object.entries(first.net)) opening[c] = (opening[c] ?? 0) - v
        for (const c of new Set([...Object.keys(last), ...Object.keys(opening)])) assert.equal(last[c] ?? 0, opening[c] ?? 0, `${sheet.months[i]!.month} ${c}`)
      }
    })

    it(`seed ${seed}: grid cells are the month figures, quarter cells their months`, () => {
      const inflow = grid.rows.find((r) => r.key === 'inflow')!
      const bank = grid.rows.find((r) => r.key === 'bank')!
      for (const m of sheet.months) {
        assert.equal(inflow.cells[m.month]!.value, m.figures.inflow)
        assert.deepEqual(bank.cells[m.month]!.value, m.figures.bank)
      }
      for (const q of [1, 2, 3, 4]) {
        const ms = sheet.months.slice((q - 1) * 3, q * 3)
        assert.equal(inflow.cells[`2026-Q${q}`]!.value, ms.reduce((s, m) => s + m.figures.inflow, 0))
      }
    })

    it(`seed ${seed}: filtered by each cari, flows sum back to the whole (with the trails that have no cari)`, () => {
      const caris = [...new Set(Object.values(sheet.trails).map((t) => t.cari_id).filter((c): c is string => !!c))]
      const parts = caris.map((c) => filterSheet(tr, roundTrip(sheet), { cari_id: c }))
      for (const p of parts) assert.deepEqual(agree(p, buildGrid(tr, p)), [], `cari ${p.filter?.cari_id}`)
      // The flows of the trails with no cari, summed here from their facts.
      const loose = [...Object.values(sheet.trails), ...Object.values(sheet.reversals ?? {})].filter((t) => !t.cari_id)
      for (const m of sheet.months) {
        let inflow = 0
        let outflow = 0
        for (const t of loose) {
          for (const f of t.cash ?? []) {
            if (!f.external || !f.date.startsWith(m.month)) continue
            const net = Object.values(f.functional).reduce((s, v) => s + v, 0)
            if (net > 0) inflow += net
            else outflow -= net
          }
        }
        const at = (p: Sheet) => p.months.find((x) => x.month === m.month)!.figures
        assert.equal(parts.reduce((s, p) => s + at(p).inflow, 0) + inflow, m.figures.inflow, `${m.month} inflow`)
        assert.equal(parts.reduce((s, p) => s + at(p).outflow, 0) + outflow, m.figures.outflow, `${m.month} outflow`)
      }
    })

    it(`seed ${seed}: by currency and by direction the sheet still agrees`, () => {
      for (const filter of [{ currency: 'TRY' }, { currency: 'USD' }, { direction: 'in' as const }, { direction: 'out' as const }]) {
        const f = filterSheet(tr, roundTrip(sheet), filter)
        assert.deepEqual(agree(f, buildGrid(tr, f)), [], JSON.stringify(filter))
      }
      // The currencies' functional flows add up to the whole.
      const t = filterSheet(tr, sheet, { currency: 'TRY' })
      const u = filterSheet(tr, sheet, { currency: 'USD' })
      for (let i = 0; i < 12; i++) {
        const w = sheet.months[i]!.figures
        assert.equal(t.months[i]!.figures.vat + u.months[i]!.figures.vat, w.vat)
        assert.equal(t.months[i]!.figures.bank_functional! + u.months[i]!.figures.bank_functional!, w.bank_functional!)
      }
    })

    it(`seed ${seed}: every entry, invoice, payment and bank line is in exactly one trail`, () => {
      const built = buildTrails(context(tr, input))
      const all = [...built.trails, ...built.reversals]
      const count = (ids: string[], member: (t: (typeof all)[number]) => string[]) => {
        const seen = new Map<string, number>()
        for (const t of all) for (const id of member(t)) seen.set(id, (seen.get(id) ?? 0) + 1)
        for (const id of ids) assert.equal(seen.get(id), 1, id)
        assert.equal(seen.size, ids.length)
      }
      count(input.entries.map((e) => e.id), (t) => t.entry_ids)
      count(input.invoices.filter((i) => i.status === 'finalized' || i.status === 'paid').map((i) => i.id), (t) => (t.invoice_id ? [t.invoice_id] : []))
      count(input.payments.filter((p) => p.status !== 'failed').map((p) => p.id), (t) => t.payment_ids)
      count(input.movements.map((m) => m.id), (t) => t.movement_ids)
    })
  }

  it('with the books off the sheet agrees and has no NaN', () => {
    const input = { ...generate(5, 400), books: false }
    const s = buildSheet(tr, input)
    assert.deepEqual(agree(s, buildGrid(tr, s)), [])
    assert.ok(Object.values(s.trails).every((t) => t.entry_ids.length === 0 && t.movement_ids.length === 0))
    for (const m of s.months) for (const v of Object.values(m.figures)) if (typeof v === 'number') assert.ok(Number.isFinite(v))
  })

  it('a year seen from after it ends, and from before it starts', () => {
    for (const today of ['2027-02-01', '2025-06-01']) {
      const s = buildSheet(tr, generate(3, 300, { today }))
      assert.deepEqual(agree(s, buildGrid(tr, s)), [], today)
    }
  })
})

describe('performance', () => {
  it('5,000 entries build in well under a second', () => {
    const input = generate(9, 5000)
    assert.ok(input.entries.length >= 5000)
    assert.ok(chart.length > 0)
    buildSheet(tr, input) // warm up
    const t0 = performance.now()
    const s = buildSheet(tr, input)
    buildGrid(tr, s)
    const ms = performance.now() - t0
    assert.ok(ms < 500, `${Math.round(ms)} ms`)
  })
})
