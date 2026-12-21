// Small selectors the screens need. Each reads the sheet only.

import type { CariStanding, Day, Month, Question, Sheet, Trail } from './types.ts'

/** A month of the sheet, `YYYY-MM`. */
export const monthOf = (sheet: Sheet, month: string): Month | undefined => sheet.months.find((m) => m.month === month)

/** A day of the sheet, `YYYY-MM-DD`. */
export const dayOf = (sheet: Sheet, date: string): Day | undefined => monthOf(sheet, date.slice(0, 7))?.days.find((d) => d.date === date)

/** The trails on a day, in the day's order. */
export const trailsOfDay = (sheet: Sheet, date: string): Trail[] =>
  (dayOf(sheet, date)?.trail_ids ?? []).map((id) => sheet.trails[id]).filter((t): t is Trail => !!t)

/** The questions dated on a day. */
export function questionsOfDay(sheet: Sheet, date: string): Question[] {
  const ids = new Set(dayOf(sheet, date)?.question_ids ?? [])
  return sheet.questions.filter((q) => ids.has(q.id))
}

/** A cari's standing. */
export const cariOf = (sheet: Sheet, id: string): CariStanding | undefined => sheet.caris.find((c) => c.id === id)
