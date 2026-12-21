// From trails and balances to the layers. Every figure here is a sum of facts the trails carry
// (`cash`, `vat`, `due` / `open`) or of the balance rows, so the same function serves the whole
// books (`buildSheet`) and a narrowed view (`filterSheet`), on a sheet that crossed a JSON boundary
// as well as on a fresh one.

import type { RulePack } from '../pack.ts'
import { overdueDays } from './balances.ts'
import type { BalanceRow, CariStanding, Day, DayState, Money, Month, MonthFigures, MonthState, Question, Sheet, SheetFilter, Trail } from './types.ts'
import { addMoney, datesOf, firstDay, lastDay, monthOfDate, monthsOf, pickCurrency, splitByWeights } from './util.ts'

/** What a sheet is assembled from; a built sheet carries all of it. */
export interface Material {
  year: number
  today: string
  functional_currency: string
  books: boolean
  trails: Record<string, Trail>
  reversals: Record<string, Trail>
  questions: Question[]
  /** Unfiltered standings (balances only; counts and trails are filled in here). */
  caris: CariStanding[]
  balances: BalanceRow[]
  opening: { bank: Money; functional: Money; bank_functional: number }
  /** Per month: closed periods covering every one of its days. */
  seals: Record<string, { sealed: boolean; period_id?: string; sealed_at?: number }>
}

export function materialOf(sheet: Sheet): Material {
  return {
    year: sheet.year,
    today: sheet.today,
    functional_currency: sheet.functional_currency,
    books: sheet.books,
    trails: sheet.trails,
    reversals: sheet.reversals ?? {},
    questions: sheet.questions,
    caris: sheet.caris,
    balances: sheet.balances ?? [],
    opening: sheet.opening ?? { bank: {}, functional: {}, bank_functional: 0 },
    seals: Object.fromEntries(sheet.months.map((m) => [m.month, {
      sealed: m.state === 'sealed',
      ...(m.period_id ? { period_id: m.period_id } : {}),
      ...(m.sealed_at !== undefined ? { sealed_at: m.sealed_at } : {}),
    }])),
  }
}

/** Does a trail pass the filter: its cari, its currency, its direction (the sign of its amount). */
export function trailPasses(t: Trail, f: SheetFilter): boolean {
  if (f.cari_id && t.cari_id !== f.cari_id) return false
  if (f.currency && t.currency !== f.currency) return false
  if (f.direction === 'in' && !(t.amount > 0)) return false
  if (f.direction === 'out' && !(t.amount < 0)) return false
  return true
}

const isEmpty = (f: SheetFilter) => !f.cari_id && !f.currency && !f.direction

export function assemble(pack: RulePack, m: Material, filter: SheetFilter): Sheet {
  const f: SheetFilter = {
    ...(filter.cari_id ? { cari_id: filter.cari_id } : {}),
    ...(filter.currency ? { currency: filter.currency } : {}),
    ...(filter.direction ? { direction: filter.direction } : {}),
  }
  const cur = f.currency
  const kinds = pack.expenseKinds
  const trails = Object.values(m.trails).filter((t) => trailPasses(t, f))
  const reversals = Object.values(m.reversals).filter((t) => trailPasses(t, f))
  // Money and functional figures under a currency come from every line in that currency, whatever
  // currency the trail itself counts in (a transfer from lira into dollars moves the dollar account).
  const byLines: SheetFilter = { ...f }
  delete byLines.currency
  const factTrails = cur
    ? [...Object.values(m.trails), ...Object.values(m.reversals)].filter((t) => trailPasses(t, byLines))
    : [...trails, ...reversals]
  const kept = new Set(trails.map((t) => t.id))
  const questionIds = new Set(trails.flatMap((t) => t.question_ids ?? []))
  const questions = m.questions.filter((q) => questionIds.has(q.id))
  const months = monthsOf(m.year)
  const yearStart = `${m.year}-01-01`
  const yearEnd = `${m.year}-12-31`

  // ── per day: trails, questions, entries, expected, cash ──
  const dayTrails = new Map<string, string[]>()
  const dayEntries = new Map<string, number>()
  const dayExpected = new Map<string, Money>()
  const dayNet = new Map<string, Money>()
  for (const t of trails) {
    for (const d of t.days) {
      const list = dayTrails.get(d)
      if (list) list.push(t.id)
      else dayTrails.set(d, [t.id])
    }
    for (const d of t.entry_dates ?? []) dayEntries.set(d, (dayEntries.get(d) ?? 0) + 1)
    if (t.due && t.open && t.due > m.today && t.due >= yearStart && t.due <= yearEnd) {
      const e = dayExpected.get(t.due) ?? {}
      e[t.currency] = (e[t.currency] ?? 0) + t.open
      dayExpected.set(t.due, e)
    }
  }
  const dayQuestions = new Map<string, string[]>()
  for (const q of questions) {
    const list = dayQuestions.get(q.date)
    if (list) list.push(q.id)
    else dayQuestions.set(q.date, [q.id])
  }

  // ── per month: flows, VAT, item counts ──
  interface Acc { inflow: number; outflow: number; kinds: Record<string, number>; internal: number; fnet: number; vat: number; items: Set<string>; inT: Set<string>; outT: Set<string>; kindT: Record<string, Set<string>>; bankT: Set<string>; vatT: Set<string> }
  const acc = new Map<string, Acc>(months.map((mm) => [mm, {
    inflow: 0, outflow: 0, kinds: Object.fromEntries(kinds.map((k) => [k, 0])), internal: 0, fnet: 0, vat: 0,
    items: new Set(), inT: new Set(), outT: new Set(), kindT: Object.fromEntries(kinds.map((k) => [k, new Set<string>()])), bankT: new Set(), vatT: new Set(),
  }]))
  const counted = (t: Trail) => kept.has(t.id)
  for (const t of factTrails) {
    for (const fact of t.cash ?? []) {
      const a = acc.get(monthOfDate(fact.date))
      if (!a || fact.date < yearStart || fact.date > yearEnd) continue
      const money = pickCurrency(fact.money, cur)
      const fn = pickCurrency(fact.functional, cur)
      if (!Object.keys(money).length && !Object.keys(fn).length) continue
      if (m.books) {
        const n = dayNet.get(fact.date) ?? {}
        addMoney(n, money)
        dayNet.set(fact.date, n)
      }
      const net = Object.values(fn).reduce((s, v) => s + v, 0)
      a.fnet += net
      if (counted(t)) a.bankT.add(t.id)
      if (!fact.external) {
        a.internal += net
        continue
      }
      if (net > 0) {
        a.inflow += net
        if (counted(t)) a.inT.add(t.id)
      } else if (net < 0) {
        a.outflow += -net
        if (counted(t)) a.outT.add(t.id)
        for (const [k, v] of Object.entries(splitByWeights(-net, fact.kinds ?? {}, 'other'))) {
          a.kinds[k] = (a.kinds[k] ?? 0) + v
          if (counted(t) && v) (a.kindT[k] ??= new Set()).add(t.id)
        }
      }
    }
    for (const v of t.vat ?? []) {
      const a = acc.get(monthOfDate(v.date))
      if (!a || v.date < yearStart || v.date > yearEnd) continue
      const by = pickCurrency(v.by_currency, cur)
      if (!Object.keys(by).length) continue
      a.vat += Object.values(by).reduce((s, x) => s + x, 0)
      if (counted(t)) a.vatT.add(t.id)
    }
  }
  for (const t of trails) for (const d of t.days) acc.get(monthOfDate(d))?.items.add(t.id)

  // ── balances: receivable and payable rows ──
  const rowPasses = (r: BalanceRow) =>
    (!f.cari_id || r.cari_id === f.cari_id) && (!cur || r.currency === cur) &&
    (f.direction !== 'in' || r.side === 'receivable') && (f.direction !== 'out' || r.side === 'payable')
  const rowsAt = new Map<string, BalanceRow[]>()
  for (const r of m.balances) {
    if (!rowPasses(r)) continue
    const list = rowsAt.get(r.at)
    if (list) list.push(r)
    else rowsAt.set(r.at, [r])
  }
  const sideAt = (at: string, side: BalanceRow['side']) => {
    let functional = 0
    const money: Money = {}
    const byCari = new Map<string, number>()
    for (const r of rowsAt.get(at) ?? []) {
      if (r.side !== side) continue
      functional += r.functional
      money[r.currency] = (money[r.currency] ?? 0) + r.amount
      if (r.cari_id) byCari.set(r.cari_id, (byCari.get(r.cari_id) ?? 0) + r.functional)
    }
    return { functional, money, caris: [...byCari.values()].filter((v) => v > 0).length }
  }

  // ── opening: the year's start; a cari or direction view starts from nothing (its own cash effect) ──
  const fromNothing = !!(f.cari_id || f.direction) || !m.books
  let balance: Money = fromNothing ? {} : pickCurrency(m.opening.bank, cur)
  let bankFunctional = fromNothing ? 0 : cur ? (m.opening.functional[cur] ?? 0) : m.opening.bank_functional
  const openingBalance = { ...balance }
  const balanceOn = new Map<string, Money>()

  const outMonths: Month[] = []
  for (const mm of months) {
    const a = acc.get(mm)!
    const days: Day[] = []
    for (const date of datesOf(mm)) {
      const net = m.books ? { ...(dayNet.get(date) ?? {}) } : {}
      if (m.books) balance = addMoney({ ...balance }, net)
      balanceOn.set(date, balance)
      const ids = sortTrailIds(dayTrails.get(date) ?? [], m.trails)
      const state: DayState = date > m.today ? 'future' : ids.some((id) => m.trails[id]!.question) ? 'amber' : ids.length ? 'green' : 'blank'
      const expected = date > m.today ? dayExpected.get(date) : undefined
      days.push({
        date,
        state,
        trail_ids: ids,
        question_ids: dayQuestions.get(date) ?? [],
        net,
        balance: m.books ? { ...balance } : {},
        entries: dayEntries.get(date) ?? 0,
        ...(expected ? { expected } : {}),
      })
    }
    bankFunctional += a.fnet
    const green = days.filter((d) => d.state === 'green').length
    const amber = days.filter((d) => d.state === 'amber').length
    const seal = m.seals[mm] ?? { sealed: false }
    const state: MonthState = m.books && seal.sealed ? 'sealed' : firstDay(mm) > m.today ? 'future' : amber ? 'open' : 'awaiting_seal'
    const recv = sideAt(mm, 'receivable')
    const pay = sideAt(mm, 'payable')
    const figures: MonthFigures = {
      inflow: a.inflow,
      outflow: a.outflow,
      outflow_by_kind: a.kinds,
      bank: m.books ? { ...days.at(-1)!.balance } : {},
      receivable: recv.functional,
      payable: pay.functional,
      vat: a.vat,
      items: a.items.size,
      inflow_items: a.inT.size,
      outflow_items: a.outT.size,
      outflow_items_by_kind: Object.fromEntries(Object.entries(a.kindT).map(([k, s]) => [k, s.size])),
      bank_items: a.bankT.size,
      vat_items: a.vatT.size,
      receivable_caris: recv.caris,
      payable_caris: pay.caris,
      bank_functional: m.books ? bankFunctional : 0,
      internal: a.internal,
    }
    outMonths.push({
      month: mm,
      state,
      days,
      green,
      amber,
      figures,
      ...(seal.period_id ? { period_id: seal.period_id } : {}),
      ...(m.books && seal.sealed && seal.sealed_at !== undefined ? { sealed_at: seal.sealed_at } : {}),
    })
  }

  // ── caris ──
  const caris = standings(m, f, trails)

  // ── now ──
  const bankNow = !m.books ? {} : m.today < yearStart ? openingBalance : m.today > yearEnd ? { ...balance } : { ...(balanceOn.get(m.today) ?? balance) }
  const recvNow = sideAt(m.today, 'receivable')
  const payNow = sideAt(m.today, 'payable')
  const now: Sheet['now'] = {
    bank: bankNow,
    receivable: recvNow.money,
    payable: payNow.money,
    receivable_caris: recvNow.caris,
    overdue_caris: caris.filter((c) => c.overdue_days > 0).length,
    // There are no due dates on what is owed to suppliers (no payables service): nothing is "due this week".
    payable_this_week: 0,
  }

  const allDays = outMonths.flatMap((x) => x.days)
  const sheet: Sheet = {
    year: m.year,
    today: m.today,
    functional_currency: m.functional_currency,
    books: m.books,
    months: outMonths,
    trails: Object.fromEntries(trails.map((t) => [t.id, t])),
    questions,
    caris,
    now,
    streak: streakOf(allDays, m.today),
    trays: {
      you: questions.length,
      agent: 0,
      accountant: outMonths.filter((x) => x.state === 'awaiting_seal' && lastDay(x.month) < m.today).length,
    },
    ...(isEmpty(f) ? {} : { filter: f }),
    reversals: Object.fromEntries(reversals.map((t) => [t.id, t])),
    balances: m.balances,
    opening: m.opening,
  }
  return sheet
}

/** A day's trails: oldest start first, then by kind and id, so a screen lists them the same way every time. */
function sortTrailIds(ids: string[], all: Record<string, Trail>): string[] {
  return [...ids].sort((a, b) => {
    const x = all[a]!
    const y = all[b]!
    return x.date < y.date ? -1 : x.date > y.date ? 1 : a < b ? -1 : a > b ? 1 : 0
  })
}

/**
 * Consecutive explained days (green, or blank: nothing to explain) counted back from yesterday;
 * today counts first when it is green. A day before the year ends the count; an amber day stops it.
 */
export function streakOf(days: Day[], today: string): number {
  let i = days.length - 1
  while (i >= 0 && days[i]!.date > today) i--
  if (i >= 0 && days[i]!.date === today && days[i]!.state !== 'green') i--
  let n = 0
  for (; i >= 0; i--) {
    const s = days[i]!.state
    if (s === 'green' || s === 'blank') n++
    else break
  }
  return n
}

function standings(m: Material, f: SheetFilter, trails: Trail[]): CariStanding[] {
  const byCari = new Map<string, Trail[]>()
  for (const t of trails) {
    if (!t.cari_id) continue
    const list = byCari.get(t.cari_id)
    if (list) list.push(t)
    else byCari.set(t.cari_id, [t])
  }
  const out: CariStanding[] = []
  for (const base of m.caris) {
    if (f.cari_id && base.id !== f.cari_id) continue
    const own = byCari.get(base.id) ?? []
    let owes_us = pickCurrency(base.owes_us, f.currency)
    let we_owe = pickCurrency(base.we_owe, f.currency)
    let fo = pickCurrency(base.functional?.owes_us ?? {}, f.currency)
    let fw = pickCurrency(base.functional?.we_owe ?? {}, f.currency)
    if (f.direction === 'in') (we_owe = {}), (fw = {})
    if (f.direction === 'out') (owes_us = {}), (fo = {})
    const open = own.filter((t) => t.kind === 'sale' && t.invoice_id && (t.open ?? 0) > 0)
    if ((f.currency || f.direction) && !own.length && !Object.keys(owes_us).length && !Object.keys(we_owe).length) continue
    const latest = (t: Trail) => t.days.at(-1) ?? t.date
    out.push({
      ...base,
      owes_us,
      we_owe,
      owes_us_functional: Object.values(fo).reduce((s, v) => s + v, 0),
      we_owe_functional: Object.values(fw).reduce((s, v) => s + v, 0),
      open_invoices: open.length,
      overdue_days: Math.max(0, ...open.map((t) => overdueDays(t.due, m.today))),
      trail_ids: [...own].sort((a, b) => (latest(b) < latest(a) ? -1 : latest(b) > latest(a) ? 1 : a.id < b.id ? -1 : 1)).map((t) => t.id),
      functional: { owes_us: fo, we_owe: fw },
    })
  }
  // Most urgent first: overdue, then what they owe us, then what we owe them, then by name.
  return out.sort((a, b) => b.overdue_days - a.overdue_days || b.owes_us_functional - a.owes_us_functional || b.we_owe_functional - a.we_owe_functional || a.name.localeCompare(b.name, 'tr'))
}
