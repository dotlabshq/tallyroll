'use client'

// The cari card (docs/mock/yesil-serit-4.html, `.ccard`): one cari's standing over the page, on an
// opaque raised sheet with a border and a dark blurred scrim, so it never melts into the paper
// behind it. Kind and name; one plain sentence of who owes whom; the two-sided bar; its open
// invoices and last three movements; the actions; and, at the bottom only, the small "muhasebe"
// line with the account codes and the debit / credit balance. The numbers come from
// GET /app/api/cari/<id> (app/api/cari/[id]/route.ts).
//
// Opening it from anywhere:
//   - client code: `openCari(id)` (a custom event the shell's one <CariCard /> listens to);
//   - server-rendered markup, no client code needed: any element with `data-open-cari="<id>"`
//     opens it on click (a real <button> is the right element for that).
// It is mounted once, by the green shell.

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CariCardData, Part } from '@/lib/cari-standing'
import { Overlay, useOverlay } from './green-overlay'

const EVENT = 'gb:open-cari'

/** Opens the cari card for this cari. `returnTo` is where focus goes back to when it closes. */
export function openCari(id: string, returnTo?: HTMLElement | null) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { id, returnTo: returnTo ?? null } }))
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; data: CariCardData }

const Sentence = ({ parts }: { parts: Part[] }) => (
  <>
    {parts.map((p, i) => (
      <span key={i}>
        {i > 0 ? ' · ' : ''}
        {p.late ? <span className="gs-late">{p.t}</span> : p.t}
      </span>
    ))}
  </>
)

export function CariCard() {
  const [id, setId] = useState<string | null>(null)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const box = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  const close = useCallback((restore: boolean) => {
    setId(null)
    restoreFocus(restore)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const restoreFocus = useOverlay(id !== null, box, close, title, returnTo)

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; returnTo: HTMLElement | null }>).detail
      if (!d?.id) return
      returnTo.current = d.returnTo
      setId(d.id)
    }
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-open-cari]')
      const cid = el?.getAttribute('data-open-cari')
      if (!el || !cid) return
      e.preventDefault()
      returnTo.current = el instanceof HTMLElement ? el : null
      setId(cid)
    }
    window.addEventListener(EVENT, onOpen)
    document.addEventListener('click', onClick)
    return () => {
      window.removeEventListener(EVENT, onOpen)
      document.removeEventListener('click', onClick)
    }
  }, [])

  useEffect(() => {
    if (!id) return
    const ctl = new AbortController()
    setLoad({ state: 'loading' })
    fetch(`/app/api/cari/${encodeURIComponent(id)}`, { signal: ctl.signal, headers: { accept: 'application/json' } })
      .then(async (r) => {
        if (r.status === 401) throw new Error('Oturum kapanmış; sayfayı yenileyin.')
        if (r.status === 404) throw new Error('Cari bulunamadı; arşivlenmiş ya da başka organizasyonda olabilir.')
        if (!r.ok) throw new Error('Cari okunamadı.')
        setLoad({ state: 'ok', data: (await r.json()) as CariCardData })
      })
      .catch((err: unknown) => {
        if (ctl.signal.aborted) return
        setLoad({ state: 'error', message: err instanceof Error ? err.message : 'Cari okunamadı.' })
      })
    return () => ctl.abort()
  }, [id])

  const go = () => close(false)
  const d = load.state === 'ok' ? load.data : null

  return (
    <Overlay open={id !== null} onScrim={() => close(true)}>
      <div className="gs-ccard" ref={box} role="dialog" aria-modal="true" aria-labelledby="gs-cc-title" aria-busy={load.state === 'loading'}>
        <div className="gs-cc-h">
          <div>
            <span className="gs-kind">Cari{d ? ` · ${d.kind}` : ''}</span>
            <h2 id="gs-cc-title" ref={title} tabIndex={-1}>
              {d ? d.name : load.state === 'error' ? 'Cari' : 'Yükleniyor…'}
            </h2>
          </div>
          <button type="button" className="gs-iconbtn" aria-label="Kartı kapat" onClick={() => close(true)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="gs-cc-b">
          {load.state === 'error' && <p className="gs-cc-err" role="alert">{load.message}</p>}
          {load.state === 'loading' && <p className="gs-cc-wait">Cari okunuyor…</p>}
          {d && (
            <>
              <p className="gs-sent">
                <Sentence parts={d.parts} />
              </p>
              <span className="gs-tb" aria-hidden="true">
                <span className="l">
                  <i style={{ width: `${d.bar.left}%` }} />
                </span>
                <span className="c" />
                <span className="r">
                  <i style={{ width: `${d.bar.right}%`, ...(d.bar.right ? {} : { border: 0 }) }} />
                </span>
              </span>
              <span className="gs-tbl" aria-hidden="true">
                <span>← size borçlu</span>
                <span>siz borçlusunuz →</span>
              </span>

              {d.open.length > 0 && (
                <>
                  <h3>Açık faturalar</h3>
                  <ul className="gs-list">
                    {d.open.map((o) => (
                      <li key={o.id}>
                        <span className="d">{o.date}</span>
                        <span>{o.label}</span>
                        <span className="num">{o.amount}</span>
                        <em className={o.note.late ? 'late' : undefined}>{o.note.t}</em>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {d.moves.length > 0 && (
                <>
                  <h3>Son üç hareket</h3>
                  <ul className="gs-list">
                    {d.moves.map((m, i) => (
                      <li key={i}>
                        <span className="d">{m.date}</span>
                        <span>{m.text}</span>
                        <span className="num">{m.amount}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <div className="gs-cc-acts">
                {d.supplier ? (
                  d.books && (
                    <Link className="gs-btn fill" href={`/expenses?panel=pay&cari=${encodeURIComponent(d.id)}`} onClick={go}>
                      Ödedim
                    </Link>
                  )
                ) : (
                  <Link className="gs-btn fill" href={`/payments?panel=new&cari=${encodeURIComponent(d.id)}`} onClick={go}>
                    Tahsilat geldi
                  </Link>
                )}
                {d.books && d.hasAccounts && (
                  <Link className="gs-btn" href={`/customers/statement?id=${encodeURIComponent(d.id)}`} onClick={go}>
                    Ekstre
                  </Link>
                )}
                <Link className="gs-btn" href={`/?cari=${encodeURIComponent(d.id)}`} onClick={go}>
                  Kâğıtta göster
                </Link>
                <Link className="gs-btn" href={`/customers?edit=${encodeURIComponent(d.id)}`} onClick={go}>
                  Detay
                </Link>
              </div>
              {d.acc && (
                <p className="gs-cc-acc">
                  <span className="gs-cc-acc-l">muhasebe</span> {d.acc}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Overlay>
  )
}
