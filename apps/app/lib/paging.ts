// Long lists, a page at a time. ledger-service answers at most 10 000 entries a call and says
// where the next page starts; `allEntries` reads on until the end, so a screen never shows only
// the first page without saying so. The screens then cut what they show into pages of `PAGE`.

import type { LedgerClient } from '@baseworks/ledger/client'

type EntryQuery = Parameters<LedgerClient['entriesPage']>[0]
export type Entry = Awaited<ReturnType<LedgerClient['entries']>>[number]

export const PAGE = 50

/** Every entry the query matches, in book order (oldest first). */
export async function allEntries(ledger: LedgerClient, q: EntryQuery = {}): Promise<Entry[]> {
  const out: Entry[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const r: { entries: Entry[]; next_offset: number | null } = await ledger.entriesPage({ ...q, limit: 10000, offset })
    out.push(...r.entries)
    offset = r.next_offset
  }
  return out
}

export interface Paged<T> {
  rows: T[]
  page: number
  pages: number
  total: number
  first: number
  last: number
}

/** Page `p` (1-based, from the query string) of `items`; a page past the end shows the last. */
export function paginate<T>(items: T[], p: string | undefined, size = PAGE): Paged<T> {
  const total = items.length
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(Math.max(1, parseInt(p ?? '1', 10) || 1), pages)
  const start = (page - 1) * size
  const rows = items.slice(start, start + size)
  return { rows, page, pages, total, first: total ? start + 1 : 0, last: start + rows.length }
}
