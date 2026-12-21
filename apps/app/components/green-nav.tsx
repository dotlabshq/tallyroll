'use client'

// Where the rail's modules went: a quiet second row under the top bar on wide screens (text links,
// the open one marked by weight, an underline and aria-current, never by colour alone; a module
// with sub-items has a small ▾ menu beside its name), and a "Menü" button with a sheet on narrow
// screens. The modules are the old shell's (shell.tsx), so decision 18 holds the same way: with
// the books not open Defter and Giderler are not listed. The sub-item marking is shell.tsx's
// `current()`, which understands query strings (Bilanço is /ledger/reports?r=bs).

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Module } from '@baseworks/ui'
import { current } from './shell'
import { GreenMenu } from './green-menu'
import { useOverlay } from './green-overlay'

/** The module the page belongs to: Özet only on the home itself, the others by path prefix. */
export function activeModule(modules: Module[], pathname: string): string | null {
  for (const m of modules) {
    if (m.href === '/' ? pathname === '/' : pathname === m.href || pathname.startsWith(`${m.href}/`)) return m.key
  }
  return null
}

function useNavState(modules: Module[]) {
  const pathname = usePathname()
  const search = useSearchParams()
  return { pathname, on: activeModule(modules, pathname), cur: current(modules, pathname, new URLSearchParams(search.toString())) }
}

/** The wide row. */
export function GreenNav({ modules }: { modules: Module[] }) {
  const router = useRouter()
  const { on, cur } = useNavState(modules)
  return (
    <nav className="gs-nav" aria-label="Ekranlar">
      <ul>
        {modules.map((m) => {
          const subs = m.items.filter((it) => it.href)
          const here = m.key === on
          return (
            <li key={m.key} className={here ? 'on' : undefined}>
              <Link href={m.href} {...(here ? { 'aria-current': cur === m.href ? ('page' as const) : ('true' as const) } : {})} title={m.desc}>
                {m.title}
              </Link>
              {subs.length > 0 && (
                <GreenMenu
                  label={`${m.title}: alt sayfalar`}
                  buttonClass="gs-nav-sub"
                  button={
                    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  }
                  entries={subs.map((it) => ({
                    label: it.label,
                    checked: here && it.href === cur,
                    onSelect: () => router.push(it.href!),
                  }))}
                />
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** The narrow screens' "Menü" button and its sheet: every module and sub-item as a link. */
export function GreenMenuSheet({ modules }: { modules: Module[] }) {
  const [open, setOpen] = useState(false)
  const { pathname, on, cur } = useNavState(modules)
  const box = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLAnchorElement>(null)
  const close = (restore: boolean) => {
    setOpen(false)
    restoreFocus(restore)
  }
  const restoreFocus = useOverlay(open, box, close, first)

  // Going somewhere closes it.
  const last = useRef(pathname)
  useEffect(() => {
    if (last.current !== pathname && open) close(false)
    last.current = pathname
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  return (
    <>
      <button type="button" className="gs-menu-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        <span>Menü</span>
      </button>
      {open && (
        <div className="gs-sheet-wrap">
          <div className="gs-sheet-back" onMouseDown={() => close(true)} aria-hidden="true" />
          <div className="gs-sheet" ref={box} role="dialog" aria-modal="true" aria-label="Ekranlar">
            <div className="gs-sheet-h">
              <b>Ekranlar</b>
              <button type="button" className="gs-iconbtn" aria-label="Menüyü kapat" onClick={() => close(true)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <ul className="gs-sheet-list">
              {modules.map((m, i) => {
                const here = m.key === on
                const subs = m.items.filter((it) => it.href && it.href !== m.href)
                return (
                  <li key={m.key} className={here ? 'on' : undefined}>
                    <Link
                      ref={i === 0 ? first : undefined}
                      href={m.href}
                      onClick={() => close(false)}
                      {...(here && cur === m.href ? { 'aria-current': 'page' as const } : {})}
                    >
                      {m.title}
                      {m.desc ? <small>{m.desc}</small> : null}
                    </Link>
                    {subs.length > 0 && (
                      <ul>
                        {subs.map((it) => (
                          <li key={it.href}>
                            <Link href={it.href!} onClick={() => close(false)} {...(here && cur === it.href ? { 'aria-current': 'page' as const } : {})}>
                              {it.label}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}
