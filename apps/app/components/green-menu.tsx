'use client'

// A menu button for the green shell (organization, account, a module's sub-items), as the mock's
// `.mw` / `.menu`: a real button with aria-haspopup and aria-expanded; the menu is a list of real
// buttons. Opening focuses the checked item (or the first); ↑ ↓ move, Home / End jump, Esc closes
// and gives focus back to the button, Tab closes and lets focus move on, a click outside closes.
// Esc is taken here so it closes the menu only, never a panel or overlay underneath.

import { useEffect, useId, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react'

export type MenuEntry =
  | { kind: 'head'; label: string }
  | { kind: 'sep' }
  | {
      kind?: 'item'
      label: ReactNode
      /** Right-aligned quiet text (a role, "↗" for a page outside the app). */
      sub?: ReactNode
      /** For a choice among several (the open organization, the screen you are on). */
      checked?: boolean
      onSelect: () => void
    }

export function GreenMenu({
  label,
  button,
  buttonClass,
  entries,
  align = 'left',
  current,
}: {
  /** The accessible name of the button and the menu. */
  label: string
  button: ReactNode
  buttonClass: string
  entries: MenuEntry[]
  align?: 'left' | 'right'
  /** Marks the button as the current page's (a nav item whose sub-item is open). */
  current?: boolean
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const items = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])

  useEffect(() => {
    if (!open) return
    const first = list.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? items()[0]
    first?.focus()
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Capture phase, stopped: Esc closes this menu and nothing underneath it.
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      btn.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const onListKey = (e: RKeyboardEvent) => {
    const all = items()
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      all[(i + 1) % all.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      all[(i - 1 + all.length) % all.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      all[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      all[all.length - 1]?.focus()
    } else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div
      className="gs-mw"
      ref={wrap}
      onBlur={(e) => {
        // Focus went somewhere else (Tab, the palette opening): the menu closes behind it.
        if (open && e.relatedTarget && !wrap.current?.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={btn}
        type="button"
        className={buttonClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-label={typeof button === 'string' ? undefined : label}
        {...(current ? { 'aria-current': 'page' as const } : {})}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {button}
      </button>
      <ul id={id} ref={list} className={`gs-menu${align === 'right' ? ' right' : ''}`} role="menu" aria-label={label} hidden={!open} onKeyDown={onListKey} onMouseDown={(e) => e.preventDefault()}>
        {entries.map((e, i) => {
          if (e.kind === 'head')
            return (
              <li key={i} role="presentation" className="gs-mh">
                {e.label}
              </li>
            )
          if (e.kind === 'sep') return <li key={i} role="separator" className="gs-msep" />
          const radio = e.checked !== undefined
          return (
            <li key={i} role="none">
              <button
                type="button"
                role={radio ? 'menuitemradio' : 'menuitem'}
                {...(radio ? { 'aria-checked': !!e.checked } : {})}
                onClick={() => {
                  setOpen(false)
                  e.onSelect()
                }}
              >
                <span className="gs-mk" aria-hidden="true">
                  {e.checked ? '✓' : ''}
                </span>
                <span className="gs-ml">{e.label}</span>
                {e.sub ? <small>{e.sub}</small> : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
