// Balances: receivable and payable at every month end and today, per cari and currency; cash and
// bank at the start of the year; each cari's standing from its own accounts. One pass over the
// entries sorted by date (every entry: reversed ones and those before the year included).
//
// Sign convention: a receivable is the debit balance of the pack's receivable roots (positive: the
// customer owes us), a payable the credit balance of its payable roots (positive: we owe the
// supplier). A customer that overpaid shows as a negative receivable on its row. Advances received
// and advances paid are in neither (they are not trade receivables or payables); a cari's standing
// shows them, because it reads every account linked to the cari.

import type { BalanceRow, CariStanding, Money, Trail } from './types.ts'
import { type Ctx, amountIn, denomination } from './trails.ts'
import { daysBetween, lastDay, monthsOf } from './util.ts'

export interface Balances {
  rows: BalanceRow[]
  opening: { bank: Money; functional: Money; bank_functional: number }
  /** Today's balance of every account linked to a cari: account → currency → amount and functional. */
  linked: Map<string, Map<string, { amount: number; functional: number }>>
}

export function buildBalances(ctx: Ctx, trails: Trail[]): Balances {
  return ctx.books ? fromEntries(ctx) : fromInvoices(ctx, trails)
}

function fromEntries(ctx: Ctx): Balances {
  const { input } = ctx
  const cuts = [
    ...monthsOf(input.year).map((m) => ({ at: m, date: lastDay(m) })),
    { at: ctx.today, date: ctx.today },
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const entries = [...input.entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const running = new Map<string, BalanceRow>() // side|cari|currency
  const linked: Balances['linked'] = new Map()
  const bank: Money = {}
  const functional: Money = {}
  const rows: BalanceRow[] = []
  let i = 0
  let todayDone = false

  const apply = (e: (typeof entries)[number], countsToday: boolean) => {
    for (const l of e.lines) {
      if (e.date < ctx.yearStart && ctx.isCash(l.account)) {
        const c = denomination(ctx, l)
        bank[c] = (bank[c] ?? 0) + amountIn(ctx, l, c)
        functional[c] = (functional[c] ?? 0) + l.debit - l.credit
      }
      const cari = ctx.cariByAccount.get(l.account)
      if (cari && countsToday) {
        const c = denomination(ctx, l)
        let acc = linked.get(l.account)
        if (!acc) linked.set(l.account, (acc = new Map()))
        const b = acc.get(c) ?? { amount: 0, functional: 0 }
        b.amount += amountIn(ctx, l, c)
        b.functional += l.debit - l.credit
        acc.set(c, b)
      }
      const side = ctx.isReceivable(l.account) ? 'receivable' : ctx.isPayable(l.account) ? 'payable' : null
      if (!side) continue
      const c = denomination(ctx, l)
      const k = `${side}|${cari ?? ''}|${c}`
      let r = running.get(k)
      if (!r) running.set(k, (r = { at: '', side, ...(cari ? { cari_id: cari } : {}), currency: c, amount: 0, functional: 0 }))
      const sign = side === 'receivable' ? 1 : -1
      r.amount += sign * amountIn(ctx, l, c)
      r.functional += sign * (l.debit - l.credit)
    }
  }

  // Today's linked-account balances count entries up to today; the cuts may run past it (future
  // months), so entries after today are applied with `countsToday` false.
  for (const cut of cuts) {
    while (i < entries.length && entries[i]!.date <= cut.date) {
      apply(entries[i]!, entries[i]!.date <= ctx.today)
      i++
    }
    if (cut.at === ctx.today) todayDone = true
    for (const r of running.values()) if (r.amount !== 0 || r.functional !== 0) rows.push({ ...r, at: cut.at })
  }
  for (; i < entries.length; i++) apply(entries[i]!, !todayDone && entries[i]!.date <= ctx.today)
  const bank_functional = Object.values(functional).reduce((s, v) => s + v, 0)
  return { rows, opening: { bank, functional, bank_functional }, linked }
}

/**
 * With the books off the receivable is what invoices leave unpaid. At a past month end an invoice
 * issued by then counts in full unless its last payment came by then, when it counts what it still
 * leaves open today (partial payments before a month end are not dated apart). No payable.
 */
function fromInvoices(ctx: Ctx, trails: Trail[]): Balances {
  const rows: BalanceRow[] = []
  const cuts = [...monthsOf(ctx.input.year).map((m) => ({ at: m, date: lastDay(m) })), { at: ctx.today, date: ctx.today }]
  const sales = trails.filter((t) => t.kind === 'sale' && t.invoice_id)
  for (const cut of cuts) {
    const sum = new Map<string, BalanceRow>()
    for (const t of sales) {
      const issued = t.stations.find((s) => s.code === 'invoiced')?.date
      if (!issued || issued > cut.date) continue
      const paid = t.stations.find((s) => s.code === 'paid')
      const open = paid?.date && paid.date <= cut.date ? (t.open ?? 0) : paid?.done ? t.amount : (t.open ?? t.amount)
      if (!open) continue
      const k = `${t.cari_id ?? ''}|${t.currency}`
      const r = sum.get(k) ?? { at: cut.at, side: 'receivable' as const, ...(t.cari_id ? { cari_id: t.cari_id } : {}), currency: t.currency, amount: 0, functional: 0 }
      r.amount += open
      r.functional += t.currency === ctx.functional ? open : 0
      sum.set(k, r)
    }
    rows.push(...sum.values())
  }
  return { rows, opening: { bank: {}, functional: {}, bank_functional: 0 }, linked: new Map() }
}

/**
 * Each cari's standing from its linked accounts' balances today: an account's debit balance is
 * what the cari owes us, its credit balance what we owe the cari, per currency. With the books off
 * it is the invoices left open. Open invoices, overdue days and trails are filled in by the sheet
 * (they depend on a filter); `last_movement` is the latest day up to today any of its records
 * moved, of any year.
 */
export function baseStandings(ctx: Ctx, balances: Balances, trails: Trail[]): CariStanding[] {
  const lastOf = new Map<string, string>()
  const touched = new Set<string>()
  for (const t of trails) {
    if (!t.cari_id) continue
    touched.add(t.cari_id)
    const dates = [...t.stations.map((s) => s.date), ...(t.entry_dates ?? []), ...t.days].filter((d): d is string => !!d && d <= ctx.today)
    const last = dates.sort().at(-1)
    if (last && (lastOf.get(t.cari_id) ?? '') < last) lastOf.set(t.cari_id, last)
  }
  const out: CariStanding[] = []
  for (const c of ctx.input.customers) {
    const owes_us: Money = {}
    const we_owe: Money = {}
    const fo: Money = {}
    const fw: Money = {}
    if (ctx.books) {
      for (const [account, byCur] of balances.linked) {
        if (ctx.cariByAccount.get(account) !== c.id) continue
        for (const [cur, b] of byCur) {
          if (b.amount > 0 || (b.amount === 0 && b.functional > 0)) {
            owes_us[cur] = (owes_us[cur] ?? 0) + b.amount
            fo[cur] = (fo[cur] ?? 0) + b.functional
          } else if (b.amount < 0 || b.functional < 0) {
            we_owe[cur] = (we_owe[cur] ?? 0) - b.amount
            fw[cur] = (fw[cur] ?? 0) - b.functional
          }
        }
      }
    } else {
      for (const r of balances.rows) {
        if (r.at !== ctx.today || r.cari_id !== c.id) continue
        owes_us[r.currency] = (owes_us[r.currency] ?? 0) + r.amount
        fo[r.currency] = (fo[r.currency] ?? 0) + r.functional
      }
    }
    if (!touched.has(c.id) && !Object.keys(owes_us).length && !Object.keys(we_owe).length) continue
    const last = lastOf.get(c.id)
    out.push({
      id: c.id,
      name: c.name,
      owes_us,
      we_owe,
      owes_us_functional: Object.values(fo).reduce((s, v) => s + v, 0),
      we_owe_functional: Object.values(fw).reduce((s, v) => s + v, 0),
      open_invoices: 0,
      overdue_days: 0,
      ...(last ? { last_movement: last } : {}),
      trail_ids: [],
      functional: { owes_us: fo, we_owe: fw },
    })
  }
  return out
}

export const overdueDays = (due: string | undefined, today: string) => (due && due < today ? daysBetween(due, today) : 0)
