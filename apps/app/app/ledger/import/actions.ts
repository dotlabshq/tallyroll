'use server'

// İçe aktar: a year's old books into ledger-service, with the person's token. The file is read
// whole first; if anything in it is not understood, nothing is written. Then the standard THP
// chart, the file's own accounts, and every entry in date order. ledger-service gives each entry
// an id from its date, source, reference and lines, so running the same file again posts nothing
// twice; an entry already in the books is counted, not refused.

import { revalidatePath } from 'next/cache'
import { requireCtx } from '@/lib/server'
import { parseBeancount } from '@/lib/beancount'

export interface ImportState {
  error?: string
  problems?: string[]
  result?: {
    title: string
    file: string
    accounts: { inFile: number; opened: number; renamed: number }
    entries: number
    posted: number
    existing: number
    flagged: number
    from: string
    to: string
    failed: { date: string; ref: string; why: string }[]
  }
}

export async function importBooks(_: ImportState, f: FormData): Promise<ImportState> {
  const file = f.get('file')
  if (!(file instanceof File) || file.size === 0) return { error: 'Bir dosya seçin.' }
  const { ledger } = await requireCtx('/app/ledger/import')

  const parsed = parseBeancount(await file.text())
  if (parsed.problems.length) return { error: 'Dosyada okunamayan yerler var; hiçbir şey yazılmadı.', problems: parsed.problems.slice(0, 50) }
  if (!parsed.entries.length) return { error: 'Dosyada fiş yok.' }

  await ledger.loadStandardChart()
  const chart = await ledger.importChart(parsed.accounts)

  const before = new Set((await ledger.entries({ limit: 10000 })).map((e) => e.id))
  let posted = 0
  let existing = 0
  const failed: NonNullable<ImportState['result']>['failed'] = []
  for (const e of parsed.entries) {
    try {
      const got = await ledger.post(e)
      if (before.has(got.id)) existing += 1
      else posted += 1
    } catch (err) {
      const x = err as { code?: string; message?: string }
      failed.push({ date: e.date, ref: e.source_ref ?? '', why: `${x.code ?? 'error'}: ${x.message ?? ''}`.slice(0, 200) })
    }
  }
  revalidatePath('/', 'layout')
  return {
    result: {
      title: parsed.title,
      file: file.name,
      accounts: { inFile: parsed.accounts.length, opened: chart.opened, renamed: chart.renamed },
      entries: parsed.entries.length,
      posted,
      existing,
      flagged: parsed.entries.filter((e) => e.flagged).length,
      from: parsed.entries[0]!.date,
      to: parsed.entries.at(-1)!.date,
      failed,
    },
  }
}
