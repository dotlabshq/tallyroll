// Old books in, as Beancount text: books rebuilt elsewhere (from bank, e-invoice and Luca
// sources) come in this format. Only what such files use is read:
//
//   2026-01-01 open Assets:102-…:001-ZiraatBankasi TRY      an account; its THP code and name
//     thp-kod: "102.01.01.001"                              come from the metadata
//     thp-ad: "ZİRAAT BANKASI VADESİZ TL HS."
//     luca-durum: "acilacak"                                optional: not yet opened in Luca
//
//   2026-01-02 ! "Payee" "Narration"                        "!" → a flagged entry
//     kaynak: "bank"                                        ledger-service's source
//     kaynak-ref: "L474"                                    the source's own reference
//     todo: "…"                                             what to look at, for a flagged entry
//     Assets:…  1663.80 TRY                                 positive → debit, negative → credit
//
// Every amount must be written out and in TRY: no elided amounts, no prices, no other commodity.
// Anything else is reported as a problem and nothing is imported.

import type { LedgerClient } from '@baseworks/ledger/client'

export type PostInput = Parameters<LedgerClient['post']>[0]
export type ChartInput = Parameters<LedgerClient['importChart']>[0][number]
type Source = PostInput['source']

const SOURCES: readonly string[] = ['bank', 'invoice_out', 'invoice_in', 'manual', 'opening']

export interface Parsed {
  title: string
  accounts: ChartInput[]
  entries: PostInput[]
  problems: string[]
}

const DATE = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/
const META = /^\s+([a-z][a-z0-9-]*):\s*"(.*)"\s*$/
const POSTING = /^\s+([A-Z][^\s]*)\s+(-?\d+(?:\.\d+)?)\s+([A-Z]{3})\s*$/
const STR = /"((?:[^"\\]|\\.)*)"/g

/** "1663.80" → 166380, exactly (no float). */
function kurus(s: string): number {
  const neg = s.startsWith('-')
  const [i, f = ''] = s.replace('-', '').split('.')
  if (f.length > 2) throw new Error(`more than two decimals: ${s}`)
  const n = Number(i) * 100 + Number(f.padEnd(2, '0'))
  return neg ? -n : n
}

export function parseBeancount(text: string): Parsed {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const problems: string[] = []
  const codeOf = new Map<string, string>()
  const accounts: ChartInput[] = []
  const entries: (PostInput & { _at: number })[] = []
  let title = ''

  let i = 0
  const block = () => {
    const out: string[] = []
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) out.push(lines[++i]!)
    return out
  }

  // Accounts first: a transaction may name an account opened further down.
  const opens: { at: number; name: string; meta: Map<string, string> }[] = []
  const txns: { at: number; date: string; head: string; body: string[] }[] = []
  for (; i < lines.length; i++) {
    const l = lines[i]!
    const t = /^option\s+"title"\s+"(.*)"/.exec(l)
    if (t) title = t[1]!
    const m = DATE.exec(l)
    if (!m) continue
    const at = i + 1
    const [, date, rest] = m as unknown as [string, string, string]
    const body = block()
    if (rest.startsWith('open ')) {
      const meta = new Map<string, string>()
      for (const b of body) {
        const mm = META.exec(b)
        if (mm) meta.set(mm[1]!, mm[2]!)
      }
      opens.push({ at, name: rest.split(/\s+/)[1]!, meta })
    } else if (/^[*!]\s/.test(rest) || rest.startsWith('txn ')) {
      txns.push({ at, date: date!, head: rest, body })
    } else if (/^(balance|pad|close|price|note|document|event|commodity)\s/.test(rest)) {
      problems.push(`satır ${at}: "${rest.split(/\s/)[0]}" yönergesi okunmuyor`)
    }
  }

  for (const o of opens) {
    const code = o.meta.get('thp-kod')
    const name = o.meta.get('thp-ad')
    if (!code || !name) {
      problems.push(`satır ${o.at}: ${o.name} hesabında thp-kod ya da thp-ad yok`)
      continue
    }
    codeOf.set(o.name, code)
    accounts.push({ code, name, ...(o.meta.get('luca-durum') === 'acilacak' ? { luca_status: 'to_create' } : {}) })
  }

  for (const t of txns) {
    const flag = t.head[0] === '!'
    const strs = [...t.head.matchAll(STR)].map((s) => s[1]!.replace(/\\"/g, '"'))
    const [payee, narration] = strs.length >= 2 ? [strs[0]!, strs[1]!] : ['', strs[0] ?? '']
    const meta = new Map<string, string>()
    const out: PostInput['lines'] = []
    let sum = 0
    for (const b of t.body) {
      const mm = META.exec(b)
      if (mm) {
        meta.set(mm[1]!, mm[2]!)
        continue
      }
      const p = POSTING.exec(b)
      if (!p) {
        if (b.trim() && !b.trim().startsWith(';')) problems.push(`satır ${t.at}: okunamayan satır "${b.trim()}"`)
        continue
      }
      const [, acc, amt, cur] = p as unknown as [string, string, string, string]
      if (cur !== 'TRY') problems.push(`satır ${t.at}: ${cur} tutar; yalnız TRY okunuyor`)
      const code = codeOf.get(acc)
      if (!code) problems.push(`satır ${t.at}: açılmamış hesap ${acc}`)
      let k = 0
      try {
        k = kurus(amt)
      } catch (e) {
        problems.push(`satır ${t.at}: ${(e as Error).message}`)
      }
      sum += k
      if (k !== 0) out.push({ account: code ?? acc, debit: k > 0 ? k : 0, credit: k < 0 ? -k : 0 })
    }
    const source = meta.get('kaynak') ?? 'manual'
    if (!SOURCES.includes(source)) problems.push(`satır ${t.at}: bilinmeyen kaynak "${source}"`)
    if (sum !== 0) problems.push(`satır ${t.at}: fiş dengede değil (fark ${sum / 100})`)
    if (out.length < 2) problems.push(`satır ${t.at}: tutarlı en az iki satır gerekir`)
    const todo = meta.get('todo')
    entries.push({
      _at: t.at,
      date: t.date,
      source: source as Source,
      ...(meta.get('kaynak-ref') ? { source_ref: meta.get('kaynak-ref')! } : {}),
      ...(payee ? { payee } : {}),
      ...(narration ? { description: narration } : {}),
      lines: out,
      ...(flag ? { flagged: true } : {}),
      ...(todo ? { todo } : {}),
    })
  }

  // Date order, then file order: entry numbers follow the books' own order.
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._at - b._at))
  return { title, accounts, entries: entries.map(({ _at, ...e }) => e), problems }
}
