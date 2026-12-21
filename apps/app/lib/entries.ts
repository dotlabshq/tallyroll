// Server-only: posting an entry, and correcting a posted one, the only way ledger-service allows.
// A posted entry is never changed: a correction reverses the original on its own date, then posts
// the corrected entry. Reversal first: if the new one is then refused, nothing is lost (the caller
// shows the person's lines again, and posting again does not reverse the original twice).
//
// Used by Fişler's panel (app/ledger/entries/actions.ts, Düzelt) and by Yeşil şerit's "Kayıt doğru"
// (app/sheet/actions.ts: the same lines posted again without the flag).

import type { LedgerClient } from '@baseworks/ledger/client'

export type JournalLine = Parameters<LedgerClient['post']>[0]['lines'][number]
export const SOURCES = ['bank', 'invoice_out', 'invoice_in', 'manual', 'opening'] as const
export type Source = (typeof SOURCES)[number]

/** What is posted. `replaces` is the entry it corrects (reversed first, on its own date). */
export interface EntryWrite {
  id: string
  date: string
  source: Source
  description?: string
  payee?: string
  source_ref?: string
  flagged?: boolean
  todo?: string
  lines: JournalLine[]
  replaces?: string
  /** The reversal's reason; default "Düzeltme (<date>, <description>)". */
  reason?: string
}

/** Either the posted entry's id, or why not: `stage` says whether the original was already reversed. */
export type EntryWriteResult = { ok: true; id: string } | { ok: false; stage: 'reverse' | 'post'; reversed: boolean; cause: unknown }

/** ledger-service's refusal in Turkish. */
export function explainLedger(e: unknown): string {
  const err = e as { status?: number; code?: string; message?: string }
  switch (err.code) {
    case 'unbalanced':
      return 'Fiş dengede değil: borç ve alacak toplamı eşit olmalı.'
    case 'period_closed':
      return 'Bu tarih kapalı bir döneme düşüyor. Tarihi değiştirin ya da Dönemler ekranından dönemi açın.'
    case 'currency_mismatch':
      return `Döviz uyuşmuyor: ${err.message ?? 'dövizli hesaba kendi dövizinde satır girilmeli'}.`
    case 'unknown_account':
      return `Hesap planında olmayan hesap: ${err.message ?? ''}`
    case 'not_postable':
      return `Bu hesaba kayıt yapılamaz (alt hesabı seçin): ${err.message ?? ''}`
  }
  if (err.status === 403) return 'Bu işlem için yetkiniz yok (ledger-service reddetti).'
  return `ledger-service kabul etmedi${err.message ? `: ${err.message}` : ''}.`
}

/** Post an entry; with `replaces`, reverse that one first (unless it already is). */
export async function writeEntry(ledger: Pick<LedgerClient, 'entry' | 'reverse' | 'post'>, d: EntryWrite): Promise<EntryWriteResult> {
  let reversed = false
  if (d.replaces) {
    try {
      const orig = await ledger.entry(d.replaces)
      if (!orig.reversed_by) {
        await ledger.reverse(orig.id, { date: orig.date, reason: d.reason ?? `Düzeltme (${d.date}${d.description ? `, ${d.description}` : ''})` })
        reversed = true
      }
    } catch (cause) {
      return { ok: false, stage: 'reverse', reversed: false, cause }
    }
  }
  try {
    const e = await ledger.post({
      id: d.id,
      date: d.date,
      source: d.source,
      lines: d.lines,
      ...(d.description ? { description: d.description } : {}),
      ...(d.payee ? { payee: d.payee } : {}),
      ...(d.source_ref ? { source_ref: d.source_ref } : {}),
      ...(d.flagged ? { flagged: true, ...(d.todo ? { todo: d.todo } : {}) } : {}),
    })
    return { ok: true, id: e.id }
  } catch (cause) {
    return { ok: false, stage: 'post', reversed, cause }
  }
}
