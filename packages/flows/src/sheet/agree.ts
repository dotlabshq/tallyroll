// `agree`: the invariants every sheet and its grid keep, checked. Empty when consistent; otherwise
// one English line per violation (for a developer's console, not for the screen).

import { trailPasses } from './assemble.ts'
import { itemsOf, quarterValue, valueOf } from './grid.ts'
import type { Grid, Money, Sheet } from './types.ts'
import { addMoney, monthOfDate, moneyEqual, sumMoney } from './util.ts'

const show = (v: number | Money) => (typeof v === 'number' ? String(v) : JSON.stringify(v))
const same = (a: number | Money, b: number | Money) =>
  typeof a === 'number' || typeof b === 'number' ? a === b : moneyEqual(a, b)

export function agree(sheet: Sheet, grid?: Grid): string[] {
  const bad: string[] = []
  const say = (s: string) => bad.push(s)
  const f = sheet.filter ?? {}
  const fromNothing = !!(f.cari_id || f.direction) || !sheet.books
  const opening: Money = fromNothing ? {} : f.currency ? (f.currency in (sheet.opening?.bank ?? {}) ? { [f.currency]: sheet.opening!.bank[f.currency]! } : {}) : { ...(sheet.opening?.bank ?? {}) }
  let prevBalance: Money = opening
  let prevFunctional = fromNothing ? 0 : f.currency ? (sheet.opening?.functional[f.currency] ?? 0) : (sheet.opening?.bank_functional ?? 0)
  const questionIds = new Set(sheet.questions.map((q) => q.id))

  for (const m of sheet.months) {
    const F = m.figures
    // Days chain: each day's balance is the day before plus its net; the month's bank is its last day.
    for (const d of m.days) {
      if (sheet.books) {
        const expect = addMoney({ ...prevBalance }, d.net)
        if (!moneyEqual(expect, d.balance)) say(`${d.date}: balance ${show(d.balance)} is not the day before ${show(prevBalance)} plus the net ${show(d.net)}`)
        prevBalance = d.balance
      } else if (Object.keys(d.net).length || Object.keys(d.balance).length) say(`${d.date}: the books are off, yet the day has cash figures`)
      for (const id of d.trail_ids) {
        const t = sheet.trails[id]
        if (!t) say(`${d.date}: trail ${id} is not on the sheet`)
        else if (!t.days.includes(d.date)) say(`${d.date}: trail ${id} does not list the day`)
      }
      for (const id of d.question_ids) if (!questionIds.has(id)) say(`${d.date}: question ${id} is not on the sheet`)
      const amber = d.trail_ids.some((id) => sheet.trails[id]?.question)
      const want = d.date > sheet.today ? 'future' : amber ? 'amber' : d.trail_ids.length ? 'green' : 'blank'
      if (d.state !== want) say(`${d.date}: state ${d.state}, its trails say ${want}`)
    }
    if (sheet.books && !moneyEqual(F.bank, m.days.at(-1)!.balance)) say(`${m.month}: bank ${show(F.bank)} is not the last day's balance ${show(m.days.at(-1)!.balance)}`)
    const kinds = Object.values(F.outflow_by_kind).reduce((s, v) => s + v, 0)
    if (kinds !== F.outflow) say(`${m.month}: outflow ${F.outflow} is not the sum of its kinds ${kinds}`)
    if (sheet.books && F.bank_functional !== undefined && F.internal !== undefined) {
      const change = F.bank_functional - prevFunctional
      if (F.inflow - F.outflow + F.internal !== change) say(`${m.month}: inflow ${F.inflow} − outflow ${F.outflow} + internal ${F.internal} is not the change of functional cash and bank ${change}`)
      prevFunctional = F.bank_functional
    }
    if (m.green !== m.days.filter((d) => d.state === 'green').length) say(`${m.month}: green count`)
    if (m.amber !== m.days.filter((d) => d.state === 'amber').length) say(`${m.month}: amber count`)
    const items = new Set(m.days.flatMap((d) => d.trail_ids)).size
    if (items !== F.items) say(`${m.month}: ${F.items} items, its days hold ${items} trails`)
    if (m.state === 'open' && !m.amber) say(`${m.month}: open with no amber day`)
    if (m.state !== 'sealed' && m.state !== 'future' && m.amber && m.state !== 'open') say(`${m.month}: has amber days but is ${m.state}`)
  }

  // Trails and the filter.
  for (const t of Object.values(sheet.trails)) {
    if (!trailPasses(t, f)) say(`trail ${t.id} does not pass the sheet's filter`)
    for (const d of t.days) if (monthOfDate(d).slice(0, 4) === String(sheet.year) && !sheet.months.find((m) => m.month === monthOfDate(d))?.days.find((x) => x.date === d)?.trail_ids.includes(t.id)) say(`trail ${t.id} lists ${d}, the day does not list it`)
    if (t.question && t.holder !== 'you') say(`trail ${t.id} has a question but waits on ${t.holder}`)
  }
  if (sheet.trays.you !== sheet.questions.length) say(`the "you" tray holds ${sheet.trays.you}, there are ${sheet.questions.length} questions`)
  if (sheet.books && sheet.today >= `${sheet.year}-01-01` && sheet.today <= `${sheet.year}-12-31`) {
    const today = sheet.months.find((m) => m.month === monthOfDate(sheet.today))?.days.find((d) => d.date === sheet.today)
    if (today && !moneyEqual(today.balance, sheet.now.bank)) say(`now.bank ${show(sheet.now.bank)} is not today's balance ${show(today.balance)}`)
  }
  for (const c of sheet.caris) {
    if (c.functional && sumMoney(c.functional.owes_us) !== c.owes_us_functional) say(`cari ${c.id}: owes_us_functional`)
    if (c.functional && sumMoney(c.functional.we_owe) !== c.we_owe_functional) say(`cari ${c.id}: we_owe_functional`)
  }

  // The grid: every month cell is the month's figure, every quarter cell its months'.
  if (grid) {
    const byMonth = new Map(sheet.months.map((m) => [m.month, m]))
    for (const row of grid.rows) {
      for (const m of sheet.months) {
        const c = row.cells[m.month]
        if (!c) {
          say(`grid ${row.key}: no cell for ${m.month}`)
          continue
        }
        const v = valueOf(row.key, m)
        if (!same(c.value, v)) say(`grid ${row.key} ${m.month}: ${show(c.value)}, the month says ${show(v)}`)
        if (c.items !== itemsOf(row.key, m)) say(`grid ${row.key} ${m.month}: ${c.items} items, the month says ${itemsOf(row.key, m)}`)
        if (c.state !== m.state) say(`grid ${row.key} ${m.month}: state ${c.state}, the month is ${m.state}`)
      }
      for (const q of grid.quarters) {
        const c = row.cells[q]
        const v = quarterValue(row.key, q, byMonth, sheet.today)
        if (!c) say(`grid ${row.key}: no cell for ${q}`)
        else if (!same(c.value, v.value)) say(`grid ${row.key} ${q}: ${show(c.value)}, its months say ${show(v.value)}`)
      }
    }
    const outflow = grid.rows.find((r) => r.key === 'outflow')
    for (const p of [...grid.months, ...grid.quarters]) {
      const children = grid.rows.filter((r) => r.parent === 'outflow').reduce((s, r) => s + (r.cells[p]?.value as number ?? 0), 0)
      const total = outflow?.cells[p]?.value
      if (typeof total === 'number' && children !== total) say(`grid outflow ${p}: ${total}, its kinds sum to ${children}`)
    }
  }
  return bad
}
