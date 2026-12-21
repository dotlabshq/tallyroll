'use client'

// The green shell (docs/mock/yesil-serit-4.html, approved): a top bar instead of the rail, as in
// the sister product clave. Left to right: the tallyroll mark and word; the organization switcher
// (the open organization, the person's role in small type, a menu of the person's organizations
// and org-service's "Yeni organizasyon"); the search field-button that opens the palette (⌘K /
// Ctrl+K); then the page's own controls (`#gs-bar-slot`, see green-bar-slot.tsx), the filled
// "Asistan" button (⌘. / Ctrl+.), the light/dark toggle, the narrow screens' "Menü" and the account
// menu. Under the bar: the screens row (green-nav.tsx) and the page, and beside them the dock for
// the Asistan panel (green-assistant.tsx): docked at ≥1200px, the page narrowing beside it; a
// sheet from the right below that. The palette and the cari card are mounted here once.
//
// Pages are server components and render exactly as before inside `.content`; this only
// navigates. Switching organization is the old shell's: /app/workspace?org=<id> sets the gb_org
// cookie and goes to the books. Members, organization settings and the account are the realm's
// own pages, linked out with returnTo (shell.tsx's `q`).

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ThemeToggle } from '@baseworks/ui'
import { modulesFor, initial, q, ROLE, type ShellOrg } from './shell'
import { GreenMenu, type MenuEntry } from './green-menu'
import { GreenMenuSheet, GreenNav } from './green-nav'
import { BAR_SLOT_ID } from './green-bar-slot'
import { AssistantPanel, useAssistant } from './green-assistant'
import { Palette } from './palette'
import { CariCard } from './cari-card'

export interface GreenShellProps {
  org: ShellOrg
  orgs: ShellOrg[]
  /** Whether the organization's books are open (decision 18). */
  books: boolean
  person: { name: string; email: string }
  children: ReactNode
}

const DOCK_QUERY = '(min-width: 1200px)'
const go = (href: string) => window.location.assign(href)
const roleOf = (r: string) => (ROLE[r] ?? r).toLocaleLowerCase('tr-TR')
const OUT = <span aria-label="başka sayfa">↗</span>

/** Two letters for the avatar: "Deniz A" → "DA". */
const initials = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => initial(w))
    .join('') || '?'

export function GreenShell({ org, orgs, books, person, children }: GreenShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const modules = modulesFor(books)
  const asst = useAssistant()
  const [pal, setPal] = useState(false)
  const [mac, setMac] = useState(true)
  const [docked, setDocked] = useState(true)
  const [today, setToday] = useState('')
  const asstBtn = useRef<HTMLButtonElement>(null)
  const dock = useRef<HTMLElement>(null)
  const here = `/app${pathname === '/' ? '' : pathname}`

  // What only the browser knows: the platform's modifier key, whether the dock fits, today.
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent))
    setToday(new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'Europe/Istanbul' }))
    const mq = window.matchMedia(DOCK_QUERY)
    const on = () => setDocked(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  // The shortcuts: ⌘K / Ctrl+K the palette, ⌘. / Ctrl+. the assistant. Esc and Tab for the
  // assistant only when it is a sheet (an overlay above it takes Esc first and stops it).
  const toggleRef = useRef(asst.toggle)
  toggleRef.current = asst.toggle
  const openRef = useRef(asst.open)
  openRef.current = asst.open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setPal((v) => !v)
        return
      }
      if (mod && !e.altKey && e.key === '.') {
        e.preventDefault()
        toggleRef.current()
        return
      }
      if (docked || !openRef.current || !dock.current) return
      if (e.key === 'Escape' && dock.current.contains(document.activeElement)) {
        toggleRef.current()
        asstBtn.current?.focus()
      } else if (e.key === 'Tab') {
        const f = Array.from(dock.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(
          (el) => el.offsetParent !== null,
        )
        if (!f.length) return
        const a = document.activeElement
        if (!dock.current.contains(a)) {
          e.preventDefault()
          f[0]!.focus()
        } else if (e.shiftKey && a === f[0]) {
          e.preventDefault()
          f[f.length - 1]!.focus()
        } else if (!e.shiftKey && a === f[f.length - 1]) {
          e.preventDefault()
          f[0]!.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [docked])

  // As a sheet, opening moves focus into it and closing gives it back to the button.
  const wasOpen = useRef(asst.open)
  useEffect(() => {
    if (wasOpen.current === asst.open) return
    wasOpen.current = asst.open
    if (docked) return
    if (asst.open) {
      const t = setTimeout(() => dock.current?.querySelector<HTMLElement>('input,textarea,button')?.focus(), 30)
      return () => clearTimeout(t)
    }
    if (dock.current?.contains(document.activeElement) || document.activeElement === document.body) asstBtn.current?.focus()
  }, [asst.open, docked])

  const orgEntries: MenuEntry[] = [
    { kind: 'head', label: 'Organizasyonlar' },
    ...orgs.map(
      (o): MenuEntry => ({
        label: o.name,
        sub: roleOf(o.role),
        checked: o.id === org.id,
        onSelect: () => {
          if (o.id !== org.id) go(`/app/workspace?org=${encodeURIComponent(o.id)}`)
        },
      }),
    ),
    { kind: 'sep' },
    { label: 'Yeni organizasyon', sub: OUT, onSelect: () => go(`/org/new?${q('/app/workspace')}`) },
  ]

  const orgPage = (page: string) => go(`/org/${encodeURIComponent(org.slug)}/${page}?${q(here)}`)
  const accountPage = (page: string) => go(`/account${page ? `/${page}` : ''}?${q(here)}`)
  const who = person.name || person.email
  const userEntries: MenuEntry[] = [
    { kind: 'head', label: `${who} · ${roleOf(org.role)}` },
    { label: 'Profil', sub: OUT, onSelect: () => accountPage('') },
    { label: 'Erişim anahtarları', sub: OUT, onSelect: () => accountPage('tokens') },
    { kind: 'sep' },
    { kind: 'head', label: 'Organizasyon' },
    { label: 'Üyeler', sub: OUT, onSelect: () => orgPage('members') },
    { label: 'Organizasyon ayarları', sub: OUT, onSelect: () => orgPage('settings') },
    { label: 'Ajan bağla', onSelect: () => router.push('/connect') },
    { kind: 'sep' },
    { label: 'Çıkış', onSelect: () => go(`/auth/logout?returnTo=${encodeURIComponent('/')}`) },
  ]

  return (
    <div className="gs">
      <a className="gs-skip" href="#gs-content">
        İçeriğe geç
      </a>
      <header className="gs-bar">
        <Link href="/" className="gs-brand" aria-label="tallyroll: Özet">
          <span className="gs-logo" aria-hidden="true" />
          <b>tallyroll</b>
        </Link>
        <GreenMenu
          label="Organizasyon seç"
          buttonClass="gs-orgb"
          entries={orgEntries}
          button={
            <>
              <span className="gs-org-n">{org.name}</span>
              <span className="gs-org-r">{roleOf(org.role)}</span>
              <svg className="gs-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </>
          }
        />
        {today && <span className="gs-date">{today}</span>}
        <button type="button" className="gs-search" aria-haspopup="dialog" aria-expanded={pal} onClick={() => setPal(true)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <span className="gs-search-t">Ara ya da komut çalıştır…</span>
          <kbd aria-hidden="true">{mac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        <div className="gs-bar-r">
          <div id={BAR_SLOT_ID} className="gs-bar-slot" />
          <button
            ref={asstBtn}
            type="button"
            className="gs-asst"
            aria-pressed={asst.open}
            aria-controls="gs-dock"
            aria-keyshortcuts={mac ? 'Meta+.' : 'Control+.'}
            onClick={asst.toggle}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 5h16v11H9l-5 4z" />
            </svg>
            <span>Asistan</span>
            <kbd aria-hidden="true">{mac ? '⌘.' : 'Ctrl .'}</kbd>
          </button>
          <ThemeToggle prefix="gb" />
          <GreenMenuSheet modules={modules} />
          <GreenMenu
            label="Hesap"
            buttonClass="gs-userb"
            align="right"
            entries={userEntries}
            button={
              <>
                <span className="gs-ini" aria-hidden="true">
                  {initials(who)}
                </span>
                <span className="gs-un">{who}</span>
              </>
            }
          />
        </div>
      </header>

      <div className={`gs-body${asst.open ? ' gs-open' : ''}`}>
        <div className="gs-main">
          <GreenNav modules={modules} />
          <main id="gs-content" className="content" tabIndex={-1}>
            {children}
          </main>
        </div>
        <div className="gs-dock-back" aria-hidden="true" onClick={asst.toggle} />
        <aside
          id="gs-dock"
          ref={dock}
          className="gs-dock"
          aria-label="Asistan"
          {...(!docked && asst.open ? { role: 'dialog', 'aria-modal': true } : {})}
        >
          <AssistantPanel />
        </aside>
      </div>

      <Palette open={pal} onClose={() => setPal(false)} modules={modules} books={books} onAssistant={asst.toggle} />
      <CariCard />
    </div>
  )
}
