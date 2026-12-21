// `buildSheet`: a year of an organization's records in, the four layers out. Pure: no I/O, no
// clock (`today` is an input), no text of its own (titles are the records' own words).

import type { RulePack } from '../pack.ts'
import { assemble, materialOf, type Material } from './assemble.ts'
import { baseStandings, buildBalances } from './balances.ts'
import { buildTrails, context, type Ctx } from './trails.ts'
import type { Sheet, SheetFilter, SheetInput, Trail } from './types.ts'
import { datesOf, monthsOf } from './util.ts'

export function buildSheet(pack: RulePack, input: SheetInput): Sheet {
  const ctx = context(pack, input)
  const built = buildTrails(ctx)
  const balances = buildBalances(ctx, built.trails)
  const caris = baseStandings(ctx, balances, built.trails)
  // A trail is on the sheet when it touched the year, or when it still waits on you or the customer
  // (an old question, last year's unpaid invoice). Other years' trails stay off it, unsealed ones too.
  const shown = built.trails.filter((t) => t.days.length > 0 || t.holder === 'you' || t.holder === 'customer')
  const material: Material = {
    year: input.year,
    today: input.today,
    functional_currency: input.functional_currency,
    books: input.books,
    trails: byId(shown),
    reversals: byId(built.reversals.filter((t) => t.days.length > 0)),
    questions: built.questions,
    caris,
    balances: balances.rows,
    opening: balances.opening,
    seals: seals(ctx),
  }
  return assemble(pack, material, {})
}

/**
 * The same sheet narrowed: to one cari (its trails, its standing, its figures; the bank becomes that
 * cari's own cash effect since the year began), to one currency (trails in it, Money only in it,
 * functional figures only from lines in it), to one direction (money in: trails with a positive
 * amount and the receivable; money out: negative amounts and the payable). Filters combine with the
 * one the sheet already has. Works on a sheet that crossed a JSON boundary.
 */
export function filterSheet(pack: RulePack, sheet: Sheet, filter: SheetFilter): Sheet {
  return assemble(pack, materialOf(sheet), { ...(sheet.filter ?? {}), ...filter })
}

const byId = (ts: Trail[]) => Object.fromEntries(ts.map((t) => [t.id, t]))

/**
 * A month is sealed when closed periods cover every one of its days: one period may cover several
 * months, and several adjoining periods may cover one. A month covered only in part is not sealed
 * (its state follows its days), though the trails whose entries all fall in the closed part have
 * their `sealed` stop done. `period_id` is the period that covers the month's last day (a closed one
 * first); `sealed_at` the latest closing among the periods that cover the month.
 */
function seals(ctx: Ctx): Material['seals'] {
  const out: Material['seals'] = {}
  for (const mm of monthsOf(ctx.input.year)) {
    const days = datesOf(mm)
    const covering = ctx.closed.filter((p) => p.from <= days.at(-1)! && p.to >= days[0]!)
    const sealed = days.every((d) => covering.some((p) => p.from <= d && d <= p.to))
    const last = days.at(-1)!
    const holder = covering.find((p) => p.from <= last && last <= p.to) ?? ctx.input.periods.find((p) => p.from <= last && last <= p.to)
    const at = covering.map((p) => p.closed_at).filter((x): x is number => typeof x === 'number')
    out[mm] = {
      sealed,
      ...(holder ? { period_id: holder.id } : {}),
      ...(sealed && at.length ? { sealed_at: Math.max(...at) } : {}),
    }
  }
  return out
}
