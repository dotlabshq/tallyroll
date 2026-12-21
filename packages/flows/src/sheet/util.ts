// Calendar and Money helpers for the sheet. Dates are `YYYY-MM-DD` strings compared as strings;
// every calendar step goes through UTC so no time zone or clock is ever read.

import type { Money } from './types.ts'

const DAY_MS = 86_400_000

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const addDays = (date: string, n: number) => iso(utc(date) + n * DAY_MS)

/** Whole days from `a` to `b` (positive when `b` is later). */
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY_MS)

export const monthOfDate = (date: string) => date.slice(0, 7)

/** The months of a year, `YYYY-01` … `YYYY-12`. */
export const monthsOf = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)

export const firstDay = (month: string) => `${month}-01`

export function lastDay(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return iso(Date.UTC(y, m, 0))
}

/** Every date of a month, in order. */
export function datesOf(month: string): string[] {
  const out: string[] = []
  const end = lastDay(month)
  for (let d = firstDay(month); d <= end; d = addDays(d, 1)) out.push(d)
  return out
}

/** `YYYY-Qn` of a month. */
export const quarterOf = (month: string) => `${month.slice(0, 4)}-Q${Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1}`

/** The three months of a quarter `YYYY-Qn`. */
export function monthsOfQuarter(q: string): string[] {
  const year = q.slice(0, 4)
  const n = Number(q.slice(6))
  return [1, 2, 3].map((i) => `${year}-${String((n - 1) * 3 + i).padStart(2, '0')}`)
}

// ── Money: currency → minor units ─────────────────────────────────────────────────────────────

/** `into[c] += v` for every currency of `m`, keeping a currency that occurs even at zero. */
export function addMoney(into: Money, m: Money, sign = 1): Money {
  for (const [c, v] of Object.entries(m)) into[c] = (into[c] ?? 0) + sign * v
  return into
}

export const sumMoney = (m: Money) => Object.values(m).reduce((s, v) => s + v, 0)

/** Only the currency kept by a filter (all of them without one). */
export function pickCurrency(m: Money, currency: string | undefined): Money {
  if (!currency) return { ...m }
  return currency in m ? { [currency]: m[currency]! } : {}
}

export function moneyEqual(a: Money, b: Money): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if ((a[k] ?? 0) !== (b[k] ?? 0)) return false
  return true
}

/** Sorted, each once. */
export const uniqueSorted = (xs: Iterable<string>) => [...new Set(xs)].sort()

/**
 * `total` split by integer weights, largest remainder, so the parts sum to `total` exactly. With
 * no positive weight it all goes to `fallback`.
 */
export function splitByWeights(total: number, weights: Record<string, number>, fallback: string): Record<string, number> {
  const entries = Object.entries(weights).filter(([, w]) => w > 0)
  const sum = entries.reduce((s, [, w]) => s + w, 0)
  if (!entries.length || sum === 0) return total ? { [fallback]: total } : {}
  const parts = entries.map(([k, w]) => {
    const exact = (total * w) / sum
    return { k, floor: Math.floor(exact), frac: exact - Math.floor(exact) }
  })
  let left = total - parts.reduce((s, p) => s + p.floor, 0)
  const order = [...parts].sort((a, b) => b.frac - a.frac || (a.k < b.k ? -1 : 1))
  const out: Record<string, number> = {}
  for (const p of parts) out[p.k] = p.floor
  for (const p of order) {
    if (left <= 0) break
    out[p.k]! += 1
    left -= 1
  }
  return out
}
