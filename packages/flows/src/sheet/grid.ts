// L0: the year as a grid. Rows are subjects, columns months and quarters; every cell is a month's
// figure as the sheet has it (`agree` checks it), a quarter's flow cell the sum of its months and
// its balance cell the figure of its last month that has begun.

import type { RulePack } from '../pack.ts'
import { filterSheet } from './build.ts'
import type { Grid, GridCell, GridRowKey, Money, Month, MonthState, Sheet, SheetFilter } from './types.ts'
import { addMoney, firstDay, monthOfDate, monthsOfQuarter, quarterOf } from './util.ts'

/** Rows where more is worse: their cells say when they rose more than 10 % over the period before. */
const MORE_IS_WORSE = (key: GridRowKey) => key === 'outflow' || key.startsWith('outflow:') || key === 'receivable' || key === 'payable' || key === 'vat'

/** Rows whose figure is a balance at the period's end (the rest are flows over it). */
const IS_BALANCE = (key: GridRowKey) => key === 'bank' || key === 'receivable' || key === 'payable'

export function buildGrid(pack: RulePack, sheet: Sheet, filter?: SheetFilter): Grid {
  const s = filter && (filter.cari_id || filter.currency || filter.direction) ? filterSheet(pack, sheet, filter) : sheet
  const months = columnOrder(s.months.map((m) => m.month), monthOfDate(s.today))
  const quarters = columnOrder([...new Set(s.months.map((m) => quarterOf(m.month)))], quarterOf(monthOfDate(s.today)))
  const kinds = pack.expenseKinds.filter((k) => s.months.some((m) => (m.figures.outflow_by_kind[k] ?? 0) !== 0))
  const keys: GridRowKey[] = ['inflow', 'outflow', ...kinds.map((k) => `outflow:${k}` as const), 'bank', 'receivable', 'payable', 'vat']
  const byMonth = new Map(s.months.map((m) => [m.month, m]))
  const inOrder = s.months.map((m) => m.month)

  const rows = keys.map((key) => {
    const cells: Record<string, GridCell> = {}
    inOrder.forEach((mm, i) => {
      const m = byMonth.get(mm)!
      const prev = i > 0 ? byMonth.get(inOrder[i - 1]!)! : undefined
      cells[mm] = cell(key, mm, valueOf(key, m), itemsOf(key, m), m.state, prev ? valueOf(key, prev) : undefined)
    })
    const qs = [...new Set(inOrder.map(quarterOf))]
    qs.forEach((q, i) => {
      const v = quarterValue(key, q, byMonth, s.today)
      const p = i > 0 ? quarterValue(key, qs[i - 1]!, byMonth, s.today) : undefined
      cells[q] = cell(key, q, v.value, v.items, v.state, p?.value)
    })
    return { key, ...(key.startsWith('outflow:') ? { parent: 'outflow' as const } : {}), cells }
  })
  return { months, quarters, rows }
}

function cell(key: GridRowKey, period: string, value: number | Money, items: number, state: MonthState, previous?: number | Money): GridCell {
  const above = MORE_IS_WORSE(key) && typeof value === 'number' && typeof previous === 'number' && value > 0 && value * 10 > previous * 11
  return { period, value, ...(previous !== undefined ? { previous } : {}), items, state, above_previous: above }
}

/** A month's figure for a row: functional numbers, the bank as Money. */
export function valueOf(key: GridRowKey, m: Month): number | Money {
  const f = m.figures
  switch (key) {
    case 'inflow': return f.inflow
    case 'outflow': return f.outflow
    case 'bank': return { ...f.bank }
    case 'receivable': return f.receivable
    case 'payable': return f.payable
    case 'vat': return f.vat
    default: return f.outflow_by_kind[key.slice('outflow:'.length)] ?? 0
  }
}

export function itemsOf(key: GridRowKey, m: Month): number {
  const f = m.figures
  switch (key) {
    case 'inflow': return f.inflow_items
    case 'outflow': return f.outflow_items
    case 'bank': return f.bank_items ?? 0
    case 'receivable': return f.receivable_caris ?? 0
    case 'payable': return f.payable_caris ?? 0
    case 'vat': return f.vat_items ?? 0
    default: return f.outflow_items_by_kind?.[key.slice('outflow:'.length)] ?? 0
  }
}

/**
 * A quarter's cell: flows sum their months; a balance is its last month that has begun (the
 * current month in the current quarter; the quarter's last month once it is over or when none has
 * begun). The state: sealed when all three are, future when all three are, open when any is, else
 * awaiting the seal.
 */
export function quarterValue(key: GridRowKey, q: string, byMonth: Map<string, Month>, today: string): { value: number | Money; items: number; state: MonthState } {
  const ms = monthsOfQuarter(q).map((mm) => byMonth.get(mm)).filter((m): m is Month => !!m)
  const states = ms.map((m) => m.state)
  const state: MonthState = states.every((x) => x === 'sealed') ? 'sealed' : states.every((x) => x === 'future') ? 'future' : states.includes('open') ? 'open' : 'awaiting_seal'
  if (IS_BALANCE(key)) {
    const begun = ms.filter((m) => firstDay(m.month) <= today)
    const last = begun.at(-1) ?? ms.at(-1)!
    return { value: valueOf(key, last), items: itemsOf(key, last), state }
  }
  let value: number | Money = 0
  let items = 0
  for (const m of ms) {
    const v = valueOf(key, m)
    value = typeof v === 'number' && typeof value === 'number' ? value + v : addMoney(typeof value === 'number' ? {} : value, v as Money)
    items += itemsOf(key, m)
  }
  return { value, items, state }
}

/** The current period first, then earlier ones newest first, then future ones in order. */
function columnOrder(periods: string[], current: string): string[] {
  const past = periods.filter((p) => p < current).sort().reverse()
  const future = periods.filter((p) => p > current).sort()
  return [...periods.filter((p) => p === current), ...past, ...future]
}
