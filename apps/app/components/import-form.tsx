'use client'

// The file picker for Defter → İçe aktar, and what came of it.

import Link from 'next/link'
import { useActionState } from 'react'
import { FormError } from '@baseworks/ui'
import type { ImportState } from '@/app/ledger/import/actions'

const n = new Intl.NumberFormat('tr-TR')

export function ImportForm({ action }: { action: (s: ImportState, f: FormData) => Promise<ImportState> }) {
  const [state, run, pending] = useActionState(action, {})
  const r = state.result
  return (
    <div className="gb-form">
      <form action={run} className="gb-inline-form">
        <input type="file" name="file" accept=".bean,.beancount,.txt" required aria-label="Defter dosyası" />
        <button className="btn" type="submit" disabled={pending}>
          {pending ? 'Aktarılıyor…' : 'Aktar'}
        </button>
      </form>
      {pending && <p className="cell-sub">Bin fişlik bir yıl bir iki dakika sürer; sayfayı kapatmayın.</p>}
      <FormError>{state.error}</FormError>
      {state.problems && (
        <ul className="gb-import-problems">
          {state.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {r && (
        <div className="gb-import-result">
          <p>
            <b>{r.title || r.file}</b> · {r.from} – {r.to}
          </p>
          <ul>
            <li>
              Hesaplar: dosyada {n.format(r.accounts.inFile)}, yeni açılan {n.format(r.accounts.opened)}
              {r.accounts.renamed ? `, adı değişen ${n.format(r.accounts.renamed)}` : ''}
            </li>
            <li>
              Fişler: dosyada {n.format(r.entries)}, yazılan {n.format(r.posted)}, zaten defterde {n.format(r.existing)}
              {r.failed.length ? `, reddedilen ${n.format(r.failed.length)}` : ''}
            </li>
            <li>İşaretli (sonra bakılacak): {n.format(r.flagged)}</li>
          </ul>
          {r.failed.length > 0 && (
            <ul className="gb-import-problems">
              {r.failed.slice(0, 50).map((x, i) => (
                <li key={i}>
                  {x.date} {x.ref}: {x.why}
                </li>
              ))}
            </ul>
          )}
          <p className="gb-push">
            <Link className="btn ghost sm" href="/">
              Özet ve mizan
            </Link>
            <Link className="btn ghost sm" href="/ledger/entries?flagged=1">
              İşaretli fişler
            </Link>
            <Link className="btn ghost sm" href="/ledger/reports?r=bs">
              Bilanço
            </Link>
          </p>
        </div>
      )}
    </div>
  )
}
