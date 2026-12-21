'use client'

// The palette (⌘K / Ctrl+K), as the mock's `.pal`: a centered box over a dark blurred scrim, the
// input "Ne yapmak istiyorsunuz?", a filtered list with each item's kind at the right in small
// monospace (ekran, komut, cari, fatura, fiş). ↑ ↓ choose, Enter runs, Esc closes, the mouse
// works; focus stays inside and goes back where it was. Screens and commands are filtered here at
// once (green-commands.tsx); caris, invoices and entries come from GET /app/api/search after a
// short pause in typing. Choosing a cari opens the cari card; a document goes to its screen; a
// command navigates. The shell owns the shortcut and mounts this once.

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { commandItems, filterItems, screenItems, type ModuleLike, type PaletteItem } from './green-commands'
import { openCari } from './cari-card'
import { Overlay, useOverlay } from './green-overlay'

interface Remote {
  caris: Array<{ id: string; name: string }>
  invoices: Array<{ id: string; number: string; name: string | null; amount: string; href: string }>
  entries: Array<{ id: string; ref: string; amount: string; href: string }>
}

const DEBOUNCE_MS = 180

function remoteItems(r: Remote): PaletteItem[] {
  return [
    ...r.caris.map((c): PaletteItem => ({ key: `r:c:${c.id}`, kind: 'cari', label: c.name, cari: c.id })),
    ...r.invoices.map((i): PaletteItem => ({ key: `r:i:${i.id}`, kind: 'fatura', label: `Fatura ${i.number}`, sub: [i.name, i.amount].filter(Boolean).join(' · '), href: i.href })),
    ...r.entries.map((e): PaletteItem => ({ key: `r:e:${e.id}`, kind: 'fiş', label: e.ref, sub: e.amount, href: e.href })),
  ]
}

export function Palette({
  open,
  onClose,
  modules,
  books,
  onAssistant,
}: {
  open: boolean
  onClose: () => void
  modules: ModuleLike[]
  books: boolean
  /** Runs the "Asistanı aç / kapat" command. */
  onAssistant: () => void
}) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [remote, setRemote] = useState<{ q: string; items: PaletteItem[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const opener = useRef<HTMLElement | null>(null)

  const local = useMemo(() => {
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    return [...commandItems(books, new Date().getFullYear(), isMac), ...screenItems(modules)]
  }, [books, modules])

  const close = (restore: boolean) => {
    onClose()
    restoreFocus(restore)
  }
  const restoreFocus = useOverlay(open, box, close, input)

  // A fresh palette every time it opens; remember who opened it, for the cari card to go back to.
  useEffect(() => {
    if (!open) return
    opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    setQ('')
    setActive(0)
    setRemote(null)
  }, [open])

  // The network's part, after a pause in typing. Old answers are dropped.
  useEffect(() => {
    if (!open) return
    const term = q.trim()
    if (!term) {
      setRemote(null)
      setBusy(false)
      return
    }
    const ctl = new AbortController()
    setBusy(true)
    const t = setTimeout(() => {
      fetch(`/app/api/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal, headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? (r.json() as Promise<Remote>) : { caris: [], invoices: [], entries: [] }))
        .then((r) => {
          setRemote({ q: term, items: remoteItems(r) })
          setBusy(false)
        })
        .catch(() => {
          if (!ctl.signal.aborted) setBusy(false)
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [q, open])

  const list = useMemo(() => {
    const mine = filterItems(local, q)
    if (!remote || remote.q !== q.trim()) return mine
    const seen = new Set(mine.map((x) => x.key))
    return [...mine, ...remote.items.filter((x) => !seen.has(x.key))]
  }, [local, q, remote])

  const at = Math.min(active, Math.max(0, list.length - 1))

  useEffect(() => {
    document.getElementById(`gs-po-${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [at, list])

  const run = (i: number) => {
    const x = list[i]
    if (!x) return
    if (x.cari) {
      const back = opener.current
      onClose()
      restoreFocus(false)
      openCari(x.cari, back)
      return
    }
    if (x.href === '#assistant') {
      close(true)
      onAssistant()
      return
    }
    close(false)
    if (x.href) router.push(x.href)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = list.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (n) setActive((at + 1) % n)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (n) setActive((at - 1 + n) % n)
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault()
      setActive(Math.max(0, n - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(at)
    } else if (e.key === 'Tab') {
      // The input is the palette's one stop; the list is chosen with the arrows.
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return (
    <Overlay open={open} onScrim={() => close(true)}>
      <div className="gs-pal" ref={box} role="dialog" aria-modal="true" aria-label="Ara ya da komut çalıştır">
        <div className="gs-pal-in">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="gs-pal-list"
            aria-autocomplete="list"
            aria-label="Ne yapmak istiyorsunuz?"
            {...(list.length ? { 'aria-activedescendant': `gs-po-${at}` } : {})}
            autoComplete="off"
            spellCheck={false}
            placeholder="Ne yapmak istiyorsunuz?"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKey}
          />
          <kbd>Esc</kbd>
        </div>
        <ul id="gs-pal-list" ref={listRef} role="listbox" aria-label="Sonuçlar" aria-busy={busy}>
          {list.length ? (
            list.map((x, i) => (
              <li
                key={x.key}
                id={`gs-po-${i}`}
                className="gs-po"
                role="option"
                aria-selected={i === at}
                onMouseMove={() => i !== at && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(i)}
              >
                <span className="pl">{x.label}</span>
                {x.sub ? <span className="ps">{x.sub}</span> : <span className="ps" />}
                <span className="pk">{x.kind}</span>
              </li>
            ))
          ) : (
            <li className="gs-pal-empty" role="option" aria-disabled="true" aria-selected="false">
              {busy ? 'Aranıyor…' : `“${q}” için bir şey yok. Cari adı, fatura numarası ya da bir komut deneyin.`}
            </li>
          )}
        </ul>
        <p className="gs-pal-foot">
          <span>↑ ↓ seç</span>
          <span>Enter çalıştır</span>
          <span>Esc kapat</span>
          {busy ? <span aria-live="polite">aranıyor…</span> : null}
        </p>
      </div>
    </Overlay>
  )
}
