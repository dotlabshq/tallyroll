'use client'

// Yeni fiş: the right-hand panel on Fişler. Lines are typed as in a paper yevmiye: account, debit
// or credit, a note. A line on a USD account takes its amount in USD and the rate; the TL side is
// worked out here and shown before posting. The totals must agree before the button wakes up;
// ledger-service checks again and has the last word.
//
// Düzelt opens the same panel filled from a posted entry. Saving it reverses the original (on
// its own date, so its period comes out right) and posts the corrected entry in its place.

import { useActionState, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FormError, SlideOver } from '@baseworks/ui'
import type { LedgerClient } from '@baseworks/ledger/client'

type JournalLine = Parameters<LedgerClient['post']>[0]['lines'][number]
import type { EntryDraft, EntryFormState } from '@/app/ledger/entries/actions'

export interface PanelAccount {
  code: string
  name: string
  currency: string | null
}

/** A posted entry as the panel's starting point, when it is being corrected. */
export interface EntryInitial {
  replaces: string
  label: string
  source: string
  date: string
  description: string
  payee: string
  ref: string
  flagged: boolean
  todo: string
  rows: { account: string; debit: string; credit: string; rate: string; memo: string }[]
}

interface Row {
  key: number
  account: string
  debit: string
  credit: string
  rate: string
  memo: string
}

const tl = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const show = (minor: number) => tl.format(minor / 100)

/**
 * "1.234,56", "1234.56" or "1234" → 123456 minor units; empty or bad → 0. A dot is a thousands
 * separator when a comma follows or when it sits before groups of three ("2.000" is two thousand,
 * as a Turkish keyboard writes it); otherwise it is the decimal point ("12.50").
 */
function minor(s: string): number {
  const t = s.replace(/\s/g, '')
  if (!t) return 0
  const n = Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}
/** "34,25" → "34.25", the decimal string ledger-service takes. */
const rateOf = (s: string) => s.replace(/\s/g, '').replace(',', '.')

let seq = 0
const blank = (): Row => ({ key: ++seq, account: '', debit: '', credit: '', rate: '', memo: '' })
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' })

export function EntryPanel({
  open,
  closeHref,
  accounts,
  action,
  initial,
}: {
  open: boolean
  closeHref: string
  accounts: PanelAccount[]
  action: (s: EntryFormState, f: FormData) => Promise<EntryFormState>
  initial?: EntryInitial | null
}) {
  const router = useRouter()
  const close = () => router.push(closeHref, { scroll: false })
  return (
    <SlideOver open={open} onClose={close} title={initial ? 'Fişi düzelt' : 'Yeni fiş'}>
      {open ? <EntryForm key={initial?.replaces ?? 'new'} accounts={accounts} action={action} onCancel={close} initial={initial ?? null} /> : null}
    </SlideOver>
  )
}

function EntryForm({
  accounts,
  action,
  onCancel,
  initial,
}: {
  accounts: PanelAccount[]
  action: (s: EntryFormState, f: FormData) => Promise<EntryFormState>
  onCancel: () => void
  initial: EntryInitial | null
}) {
  const [state, run, pending] = useActionState(action, {})
  // One id per draft: a second click on "Kaydet" posts the same entry, not a copy.
  const [id] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(() => initial?.date ?? today())
  const [description, setDescription] = useState(initial?.description ?? '')
  const [payee, setPayee] = useState(initial?.payee ?? '')
  const [ref, setRef] = useState(initial?.ref ?? '')
  const [flagged, setFlagged] = useState(initial?.flagged ?? false)
  const [todo, setTodo] = useState(initial?.todo ?? '')
  const [rows, setRows] = useState<Row[]>(() =>
    initial && initial.rows.length >= 2 ? initial.rows.map((r) => ({ ...blank(), ...r })) : [blank(), blank()],
  )

  const byCode = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts])
  const codeOf = (s: string) => s.trim().split(/\s/)[0] ?? ''
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  // Each row as the ledger line it will be, or why it is not one yet.
  const lines = rows.map((r) => {
    const code = codeOf(r.account)
    const acc = byCode.get(code)
    const cur = acc?.currency && acc.currency !== 'TRY' ? acc.currency : null
    const d = minor(r.debit)
    const c = minor(r.credit)
    let line: JournalLine | null = null
    let note = ''
    if (r.account && !acc) note = 'Hesap planında yok ya da alt hesabı var'
    else if (acc && cur) {
      const rate = Number(rateOf(r.rate))
      if (!(rate > 0)) note = `${cur} hesabı: kur girin`
      else if (d || c) {
        const fx = d || c
        const tryMinor = Math.round(fx * rate)
        line = {
          account: code,
          debit: d ? tryMinor : 0,
          credit: c ? tryMinor : 0,
          currency: cur,
          amount: fx,
          rate: rateOf(r.rate),
          ...(r.memo ? { memo: r.memo } : {}),
        }
        note = `= ${show(tryMinor)} TL`
      }
    } else if (acc && (d || c)) line = { account: code, debit: d, credit: c, ...(r.memo ? { memo: r.memo } : {}) }
    if (d && c) {
      line = null
      note = 'Ya borç ya alacak'
    }
    return { r, acc, cur, line, note }
  })
  const posted = lines.flatMap((l) => (l.line ? [l.line] : []))
  const debit = posted.reduce((s, l) => s + l.debit, 0)
  const credit = posted.reduce((s, l) => s + l.credit, 0)
  const diff = debit - credit
  const ready = posted.length >= 2 && diff === 0 && debit > 0 && lines.every((l) => !l.r.account || l.line || (!l.r.debit && !l.r.credit))

  const draft: EntryDraft = {
    id,
    date,
    description,
    payee,
    source_ref: ref,
    flagged,
    todo,
    lines: posted,
    ...(initial ? { replaces: initial.replaces, source: initial.source } : {}),
  }

  return (
    <form action={run} className="gb-form gb-entry">
      <input type="hidden" name="entry" value={JSON.stringify(draft)} />
      <datalist id="gb-accounts">
        {accounts.map((a) => (
          <option key={a.code} value={`${a.code} ${a.name}`}>
            {a.currency && a.currency !== 'TRY' ? a.currency : ''}
          </option>
        ))}
      </datalist>
      {initial && (
        <p className="gb-entry-fixing">
          Düzeltilen fiş: <strong>{initial.label}</strong>. Kaydedince asıl fiş kendi tarihiyle ters kaydedilir, bu fiş onun
          yerine girer; ikisi de defterde görünür.
        </p>
      )}
      <FormError>{state.error}</FormError>

      <div className="gb-form-grid">
        <div className="field">
          <label htmlFor="e-date">Tarih</label>
          <input id="e-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="e-ref">Belge no</label>
          <input id="e-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Fatura, dekont no" />
        </div>
        <div className="field">
          <label htmlFor="e-desc">Açıklama</label>
          <input id="e-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="e-payee">Karşı taraf</label>
          <input id="e-payee" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Cari, banka, kişi" />
        </div>
      </div>

      <div className="gb-entry-lines">
        <div className="gb-entry-row head">
          <span>Hesap</span>
          <span className="num">Borç</span>
          <span className="num">Alacak</span>
          <span />
        </div>
        {lines.map(({ r, acc, cur, note }) => (
          <div key={r.key} className="gb-entry-block">
            <div className="gb-entry-row">
              <input
                list="gb-accounts"
                value={r.account}
                onChange={(e) => set(r.key, { account: e.target.value })}
                placeholder="Kod ya da ad: 102.01, 600…"
                aria-label="Hesap"
              />
              <input className="num" inputMode="decimal" value={r.debit} onChange={(e) => set(r.key, { debit: e.target.value })} aria-label="Borç" placeholder={cur ?? ''} />
              <input className="num" inputMode="decimal" value={r.credit} onChange={(e) => set(r.key, { credit: e.target.value })} aria-label="Alacak" placeholder={cur ?? ''} />
              <button
                type="button"
                className="icon-btn"
                aria-label="Satırı sil"
                disabled={rows.length <= 2}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              >
                ✕
              </button>
            </div>
            <div className="gb-entry-sub">
              {cur && (
                <input inputMode="decimal" value={r.rate} onChange={(e) => set(r.key, { rate: e.target.value })} placeholder={`Kur (TL / ${cur})`} aria-label="Kur" />
              )}
              <input value={r.memo} onChange={(e) => set(r.key, { memo: e.target.value })} placeholder="Satır notu" aria-label="Satır notu" />
              <span className={note && !note.startsWith('=') ? 'gb-entry-warn' : 'cell-sub'}>
                {acc && !note ? acc.name : note}
              </span>
            </div>
          </div>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => setRows((rs) => [...rs, blank()])}>
          + Satır
        </button>
        <div className="gb-entry-row totals">
          <span>Toplam (TL)</span>
          <span className="num">{show(debit)}</span>
          <span className="num">{show(credit)}</span>
          <span />
        </div>
        <div className={diff === 0 && debit > 0 ? 'gb-entry-ok' : 'gb-entry-warn'}>
          {debit === 0 ? 'Tutar girin.' : diff === 0 ? 'Fiş dengede.' : `Fark ${show(Math.abs(diff))} TL (${diff > 0 ? 'alacak' : 'borç'} eksik).`}
        </div>
      </div>

      <label className="gb-entry-flag">
        <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> İşaretle (sonra bakılacak)
      </label>
      {flagged && <input value={todo} onChange={(e) => setTodo(e.target.value)} placeholder="Neye bakılacak?" aria-label="Not" />}

      <div className="gb-form-actions">
        <button className="btn" type="submit" disabled={!ready || pending}>
          {pending ? 'Kaydediliyor…' : initial ? 'Düzeltmeyi kaydet' : 'Fişi kaydet'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
      {!initial && <p className="cell-sub">Kaydedilen fiş değiştirilmez; yanlışsa listede “Düzelt” ile düzeltilir.</p>}
    </form>
  )
}

/** Reverse a posted entry, after a confirm: a mirror entry is posted, the original stays. */
export function ReverseButton({ action }: { action: (f: FormData) => Promise<void> }) {
  return (
    <form
      action={action}
      className="gb-reverse"
      onSubmit={(e) => {
        const reason = window.prompt('Ters kayıt nedeni (isteğe bağlı):', '')
        if (reason === null) return e.preventDefault()
        const input = e.currentTarget.elements.namedItem('reason') as HTMLInputElement
        input.value = reason
      }}
    >
      <input type="hidden" name="reason" />
      <button className="btn ghost sm" type="submit">
        Ters kayıt
      </button>
    </form>
  )
}
