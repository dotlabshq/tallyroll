// Yeşil şerit's place in the URL. Every view is a link, so Back works and a view can be shared:
//
//   /?l=0|1|2|3       the layer: the year, the months, a month, a day (default 2)
//    &m=YYYY-MM        the month (L2; default the current month)
//    &d=YYYY-MM-DD     the day (L3; implies l=3)
//    &e=<trail id>     the event on that day, scrolled to and marked (implies l=3)
//    &cari=<id>        filters (filterSheet): one cari,
//    &cur=TRY|USD        one currency,
//    &dir=in|out         money in or out
//    &y=2026           the year (default this year)
//    &q=1,2            L0: past quarters unfolded into their months
//    &k=1              L0: outflow split into its kinds
//    &cs=recv|pay|closed  "Kim ne durumda" filter
//    &done=<id>        the trail an answer just settled: its stripe is marked
//
// Pure: no React, no Next. The page parses once and builds every link with `href`.

import type { Sheet, SheetFilter } from '@tallyroll/flows'
import type { CariSide } from '@/lib/sheet-text'

export type Layer = 0 | 1 | 2 | 3

export interface View {
  /** Today (not in the URL): the defaults are relative to it. */
  today: string
  l: Layer
  y: number
  m: string
  d?: string
  e?: string
  cari?: string
  cur?: string
  dir?: 'in' | 'out'
  q: number[]
  k: boolean
  cs: CariSide
  done?: string
}

type Search = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** The view a query string asks for, made consistent (a day implies its month and L3). */
export function parseView(sp: Search, today: string): View {
  const thisYear = Number(today.slice(0, 4))
  const yRaw = Number(one(sp.y))
  const y = Number.isInteger(yRaw) && yRaw > 1900 && yRaw < 3000 ? yRaw : thisYear
  const dRaw = one(sp.d)
  const d = dRaw && DATE.test(dRaw) && dRaw.startsWith(`${y}-`) ? dRaw : undefined
  const mRaw = one(sp.m)
  const m = d ? d.slice(0, 7) : mRaw && MONTH.test(mRaw) && mRaw.startsWith(`${y}-`) ? mRaw : y === thisYear ? today.slice(0, 7) : `${y}-12`
  const e = one(sp.e) || undefined
  const lRaw = Number(one(sp.l))
  let l: Layer = lRaw === 0 || lRaw === 1 || lRaw === 2 || lRaw === 3 ? lRaw : 2
  if ((d || e) && one(sp.l) === undefined) l = 3
  const cur = one(sp.cur)
  const dir = one(sp.dir)
  const cs = one(sp.cs)
  const q = (one(sp.q) ?? '')
    .split(',')
    .map(Number)
    .filter((n) => n >= 1 && n <= 4)
  return {
    today,
    l,
    y,
    m,
    ...(d ? { d } : {}),
    ...(e ? { e } : {}),
    ...(one(sp.cari) ? { cari: one(sp.cari)! } : {}),
    ...(cur && /^[A-Z]{3}$/.test(cur) ? { cur } : {}),
    ...(dir === 'in' || dir === 'out' ? { dir } : {}),
    q,
    k: one(sp.k) === '1',
    cs: cs === 'recv' || cs === 'pay' || cs === 'closed' ? cs : 'all',
    ...(one(sp.done) ? { done: one(sp.done)! } : {}),
  }
}

/** The filter part of a view, for filterSheet / buildGrid. */
export function filterOf(v: View): SheetFilter {
  return { ...(v.cari ? { cari_id: v.cari } : {}), ...(v.cur ? { currency: v.cur } : {}), ...(v.dir ? { direction: v.dir } : {}) }
}

export const filtered = (v: View) => !!(v.cari || v.cur || v.dir)

/**
 * A link to the view with `patch` applied. Layer moves drop what belongs to deeper layers; the
 * filters, the year and the side's own filter travel along. `done` only when patched in.
 */
export function href(v: View, patch: Partial<Omit<View, 'today'>> & { clear?: boolean } = {}): string {
  const n: View = { ...v, ...patch, done: patch.done }
  if (patch.clear) {
    delete n.cari
    delete n.cur
    delete n.dir
  }
  const p = new URLSearchParams()
  if (n.l !== 2) p.set('l', String(n.l))
  if (n.y !== Number(v.today.slice(0, 4))) p.set('y', String(n.y))
  if (n.l === 2 && n.m !== v.today.slice(0, 7)) p.set('m', n.m)
  if (n.l === 3 && n.d) p.set('d', n.d)
  if (n.l === 3 && n.e) p.set('e', n.e)
  if (n.cari) p.set('cari', n.cari)
  if (n.cur) p.set('cur', n.cur)
  if (n.dir) p.set('dir', n.dir)
  if (n.l === 0 && n.q.length) p.set('q', [...n.q].sort().join(','))
  if (n.l === 0 && n.k) p.set('k', '1')
  if (n.cs !== 'all') p.set('cs', n.cs)
  if (n.done) p.set('done', n.done)
  const s = p.toString()
  return s ? `/?${s}` : '/'
}

/** The default day of a month for L3: today in the current month, else its first day with a trail, else its first day. */
export function defaultDay(sheet: Sheet, mm: string): string {
  if (sheet.today.startsWith(mm)) return sheet.today
  const m = sheet.months.find((x) => x.month === mm)
  return m?.days.find((d) => d.trail_ids.length)?.date ?? `${mm}-01`
}

/** The latest month before `mm` that has anything on it (for "son hareketli ay"). */
export function lastActiveBefore(sheet: Sheet, mm: string): string | undefined {
  return [...sheet.months].reverse().find((m) => m.month < mm && m.figures.items > 0)?.month
}

/** The first amber day of the year (the "Sizde" tray), and the first after a date (the walk through the flags). */
export function firstAmber(sheet: Sheet, after?: string): string | undefined {
  for (const m of sheet.months) for (const d of m.days) if (d.state === 'amber' && (!after || d.date > after)) return d.date
  return undefined
}
