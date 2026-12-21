'use client'

// What the palette and the cari card share as centered overlays (the mock's `.ov`): the focus is
// remembered when one opens and given back when it closes, Tab stays inside, and Esc closes the
// top overlay only. Esc is taken on window in the capture phase and stopped there, so a SlideOver
// or a menu underneath (which listen on document) does not close with it. Only one green overlay
// is open at a time: opening the card from the palette closes the palette first.

import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * `returnTo`, when set at the moment the overlay opens, is where focus goes back to instead of the
 * element focused then (the card opened from the palette goes back to what opened the palette).
 */
export function useOverlay(
  open: boolean,
  box: RefObject<HTMLElement | null>,
  onClose: (restore: boolean) => void,
  initial?: RefObject<HTMLElement | null>,
  returnTo?: RefObject<HTMLElement | null>,
) {
  const ret = useRef<HTMLElement | null>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    if (!open) return
    ret.current = returnTo?.current ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null)
    const t = setTimeout(() => (initial?.current ?? box.current)?.focus(), 0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close.current(true)
        return
      }
      if (e.key !== 'Tab' || !box.current) return
      const f = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      if (!f.length) {
        e.preventDefault()
        return
      }
      const a = document.activeElement
      const first = f[0]!
      const last = f[f.length - 1]!
      if (!box.current.contains(a)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && (a === first || a === box.current.querySelector('[tabindex="-1"]'))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && a === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, box, initial, returnTo])

  /** Gives focus back to where it was before the overlay opened (when it is still on the page). */
  return (restore: boolean) => {
    const r = ret.current
    ret.current = null
    if (restore && r && document.contains(r)) r.focus({ preventScroll: true })
  }
}

/** The scrim and the centering box. A click on the scrim itself (not inside the box) closes. */
export function Overlay({ open, onScrim, children }: { open: boolean; onScrim: () => void; children: ReactNode }) {
  if (!open) return null
  return (
    <div
      className="gs-ov"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onScrim()
      }}
    >
      {children}
    </div>
  )
}
