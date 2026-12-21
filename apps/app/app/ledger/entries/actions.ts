'use server'

// Fişler's writes, from the right-hand panel: a new entry posted to ledger-service with the
// person's token, and the reversal of one. ledger-service checks the balance, the accounts, the
// currencies and closed periods; tallyroll only reads the form. The agent does the same through
// ledger_post_entry.
//
// A correction (Düzelt) is the panel filled from a posted entry, with `replaces` set: the original
// is reversed on its own date, then the corrected entry is posted. Reversal first: if the new one
// is then refused, the panel stays open with the person's lines and saving again posts it (the
// original is not reversed twice).

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCtx } from '@/lib/server'
import { explainLedger as explain, SOURCES, writeEntry, type JournalLine, type Source } from '@/lib/entries'

export interface EntryFormState {
  error?: string
}

/** What the panel sends in its hidden `entry` field. Amounts are already kuruş / cents. */
export interface EntryDraft {
  id: string
  date: string
  description: string
  payee: string
  source_ref: string
  flagged: boolean
  todo: string
  lines: JournalLine[]
  /** Düzelt: the entry this one corrects, and the source it keeps. */
  replaces?: string
  source?: string
}

export async function postEntry(_: EntryFormState, f: FormData): Promise<EntryFormState> {
  let d: EntryDraft
  try {
    d = JSON.parse(String(f.get('entry') ?? '')) as EntryDraft
  } catch {
    return { error: 'Form okunamadı.' }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return { error: 'Tarih gerekli.' }
  const lines = d.lines.filter((l) => l.account && (l.debit > 0 || l.credit > 0))
  if (lines.length < 2) return { error: 'En az iki satır gerekli: bir borç, bir alacak.' }
  if (lines.some((l) => l.debit > 0 && l.credit > 0)) return { error: 'Bir satır ya borç ya alacak olmalı, ikisi birden değil.' }
  const debit = lines.reduce((s, l) => s + l.debit, 0)
  const credit = lines.reduce((s, l) => s + l.credit, 0)
  if (debit !== credit) return { error: 'Fiş dengede değil: borç ve alacak toplamı eşit olmalı.' }

  const { ledger } = await requireCtx('/app/ledger/entries')
  const source: Source = SOURCES.includes(d.source as Source) ? (d.source as Source) : 'manual'

  const r = await writeEntry(ledger, {
    id: d.id,
    date: d.date,
    source,
    lines,
    ...(d.description ? { description: d.description } : {}),
    ...(d.payee ? { payee: d.payee } : {}),
    ...(d.source_ref ? { source_ref: d.source_ref } : {}),
    ...(d.flagged ? { flagged: true, ...(d.todo ? { todo: d.todo } : {}) } : {}),
    ...(d.replaces ? { replaces: d.replaces } : {}),
  })
  if (!r.ok && r.stage === 'reverse') return { error: `Asıl fiş ters kaydedilemedi, hiçbir şey değişmedi. ${explain(r.cause)}` }
  if (!r.ok) {
    if (d.replaces) revalidatePath('/', 'layout')
    return {
      error: d.replaces
        ? `Asıl fiş ters kaydedildi${r.reversed ? '' : ' (önceden)'}, düzeltilmiş fiş kaydedilemedi. Düzeltip yeniden kaydedin. ${explain(r.cause)}`
        : explain(r.cause),
    }
  }
  const id = r.id
  revalidatePath('/', 'layout')
  redirect(`/ledger/entries?saved=${d.replaces ? 'fixed' : 'posted'}&id=${encodeURIComponent(id)}`)
}

/** A posted entry is never changed: it is reversed with a mirror entry, dated today unless given. */
export async function reverseEntry(id: string, f: FormData): Promise<void> {
  const reason = String(f.get('reason') ?? '').trim()
  const { ledger } = await requireCtx('/app/ledger/entries')
  const r = await ledger.reverse(id, reason ? { reason } : {})
  revalidatePath('/', 'layout')
  redirect(`/ledger/entries?saved=reversed&id=${encodeURIComponent(r.reversal.id)}`)
}
