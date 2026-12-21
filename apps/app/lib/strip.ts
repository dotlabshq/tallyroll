// Para şeridi: the money on hand per currency, the past 30 days from the books and the next 30
// days from what is expected in. Past: every line on a cash or bank account (100, 102), as the
// books hold it. Future: finalized invoices with a balance, by due date (overdue ones land on
// today), and active subscriptions renewing in the window, at their plan's base amount. There is
// no payables service yet, so the future side has inflows only; the page says so. With the
// organization's books not open (decision 18) there is no past side: the ledger is not asked, and
// only the expected inflows (and the overdue count) are worth showing.

import { invoiceNo } from '@tallyroll/flows'
import type { Ctx } from './server'

export const DAYS = 30
const CASH = /^10[02](\.|$)/

export interface StripEvent {
  day: number // index into the lane's days, DAYS = today
  amount: number // minor units, in the lane's currency
  label: string
  kind: 'invoice' | 'overdue' | 'subscription'
  href: string
}

export interface Lane {
  currency: string
  days: string[] // ISO dates, 2·DAYS + 1 of them, today in the middle
  past: number[] // closing balance per day, indexes 0..DAYS
  projected: number[] // expected balance per day, indexes DAYS..2·DAYS (index 0 = today)
  events: StripEvent[]
  moved: boolean // any cash line in the books at all
}

export interface StripData {
  lanes: Lane[]
  today: string
  overdue: { count: number; byCurrency: Record<string, number> }
  pastDue: number
  missing: string[] // services that did not answer
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
function istanbulToday(): string {
  // en-CA formats as YYYY-MM-DD.
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' })
}
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return iso(d)
}
const toIso = (t: number) => {
  const ms = t < 1e12 ? t * 1000 : t
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' })
}
const cur = (c: string | null | undefined) => (c ?? 'TRY').toUpperCase()

export async function loadStrip(ctx: Ctx, opts: { books?: boolean } = {}): Promise<StripData> {
  const books = opts.books !== false
  const missing: string[] = []
  const soft = <T,>(name: string, p: Promise<T>): Promise<T | null> =>
    p.catch(() => {
      missing.push(name)
      return null
    })

  const [accounts, entries, invoices, subs, plans] = await Promise.all([
    books ? ctx.ledger.accounts({ postable: true }) : Promise.resolve([]),
    books ? ctx.ledger.entries({ limit: 10000 }) : Promise.resolve([]),
    soft('invoice-service', ctx.invoice.list({ status: 'finalized', limit: 500 })),
    soft('billing-service', ctx.billing.listSubscriptions()),
    soft('billing-service', ctx.billing.listPlans()),
  ])

  const today = istanbulToday()
  const days = Array.from({ length: 2 * DAYS + 1 }, (_, i) => addDays(today, i - DAYS))
  const first = days[0]!
  const last = days[days.length - 1]!

  // Which currency each cash account's lines count in.
  const cash = new Map<string, string>()
  for (const a of accounts) if (CASH.test(a.code)) cash.set(a.code, cur(a.currency))

  const currencies = new Set<string>(['TRY', ...cash.values()])
  for (const i of invoices ?? []) currencies.add(cur(i.currency))

  // Daily movement per currency, and what came before the window.
  const before = new Map<string, number>()
  const daily = new Map<string, Map<string, number>>()
  const moved = new Set<string>()
  for (const e of entries) {
    for (const l of e.lines) {
      const c = cash.get(l.account)
      if (!c) continue
      let delta: number
      if (c === 'TRY') delta = l.debit - l.credit
      else if (l.amount != null && cur(l.currency) === c) delta = l.debit > 0 ? l.amount : -l.amount
      else continue
      moved.add(c)
      if (e.date < first) before.set(c, (before.get(c) ?? 0) + delta)
      else if (e.date <= today) {
        const m = daily.get(c) ?? new Map<string, number>()
        m.set(e.date, (m.get(e.date) ?? 0) + delta)
        daily.set(c, m)
      }
    }
  }

  const events = new Map<string, StripEvent[]>()
  const push = (c: string, ev: StripEvent) => events.set(c, [...(events.get(c) ?? []), ev])
  const dayIndex = (d: string) => days.indexOf(d)

  const overdue = { count: 0, byCurrency: {} as Record<string, number> }
  for (const i of invoices ?? []) {
    if (i.balance_cents <= 0 || !i.due_at) continue
    const due = toIso(i.due_at)
    const c = cur(i.currency)
    const who = i.customer_name ?? 'Cari'
    const no = invoiceNo(i) ? `#${invoiceNo(i)}` : 'fatura'
    if (due < today) {
      overdue.count++
      overdue.byCurrency[c] = (overdue.byCurrency[c] ?? 0) + i.balance_cents
      push(c, { day: DAYS, amount: i.balance_cents, label: `${who} · ${no} · vadesi geçti`, kind: 'overdue', href: '/invoices?status=finalized' })
    } else if (due <= last) {
      push(c, { day: dayIndex(due), amount: i.balance_cents, label: `${who} · ${no}`, kind: 'invoice', href: '/invoices?status=finalized' })
    }
  }

  const planById = new Map((plans ?? []).map((p) => [p.id, p]))
  let pastDue = 0
  for (const s of subs ?? []) {
    if (s.status === 'past_due') pastDue++
    if (s.status !== 'active' || s.cancel_at_period_end) continue
    const plan = planById.get(s.plan_id)
    if (!plan || plan.base_amount_cents <= 0) continue
    const renews = toIso(s.current_period_end)
    if (renews < today || renews > last) continue
    const c = cur(s.currency)
    currencies.add(c)
    push(c, {
      day: dayIndex(renews),
      amount: plan.base_amount_cents,
      label: `${s.customer_name ?? 'Cari'} · ${plan.name} yenilenir`,
      kind: 'subscription',
      href: '/billing',
    })
  }

  const lanes: Lane[] = [...currencies]
    .sort((a, b) => (a === 'TRY' ? -1 : b === 'TRY' ? 1 : a.localeCompare(b)))
    .filter((c) => c === 'TRY' || moved.has(c) || events.has(c) || [...cash.values()].includes(c))
    .map((c) => {
      const m = daily.get(c)
      let run = before.get(c) ?? 0
      const past = days.slice(0, DAYS + 1).map((d) => (run += m?.get(d) ?? 0))
      const evs = (events.get(c) ?? []).sort((a, b) => a.day - b.day)
      let proj = past[DAYS]!
      const projected = days.slice(DAYS).map((_, k) => {
        for (const ev of evs) if (ev.day === DAYS + k) proj += ev.amount
        return proj
      })
      return { currency: c, days, past, projected, events: evs, moved: moved.has(c) }
    })

  return { lanes, today, overdue, pastDue, missing: [...new Set(missing)] }
}
