'use client'

// Yeşil şerit's few client islands; everything else on the home is server-rendered.
//
//   LayerControl  the "− Lx +" control in the top bar (GreenBarSlot), links; `[` and `]` move a
//                 layer, Esc goes up when no overlay is open; on each view it scrolls the marked
//                 element (`[data-scroll]`: the event in L3, an answered stripe, today) into view.
//   FisMenu       "+ Fiş" on a day stripe: Satış, Tahsilat, Gider, Elle fiş (the existing panels).
//   SlipAnswers   a question slip's answers: links, server actions with a pending state and their
//                 refusal in Turkish, and answers that write nothing and only say so.
//   CariSelect    the filter row's cari select: choosing one follows its link.

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { GreenBarSlot } from '@/components/green-bar-slot'
import type { SlipResult } from './actions'

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

export function LayerControl({ layer, name, up, down, upLabel, downLabel, scrollKey }: {
  layer: number
  name: string
  up?: string
  down?: string
  upLabel: string
  downLabel: string
  scrollKey: string
}) {
  const router = useRouter()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      const overlay = document.querySelector('[aria-modal="true"]')
      if (e.key === '[' && up) router.push(up)
      else if (e.key === ']' && down) router.push(down)
      else if (e.key === 'Escape' && up && !overlay && !document.querySelector('.ys-fis-menu[data-open="true"]')) router.push(up)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router, up, down])

  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-scroll]')
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  }, [scrollKey])

  return (
    <GreenBarSlot>
      <div className="ys-lz" role="group" aria-label="Derinlik">
        {up ? (
          <Link href={up} aria-label={`Bir düzey yukarı: ${upLabel}`} title={`Yukarı: ${upLabel} · [ ya da Esc`} aria-keyshortcuts="[">
            −
          </Link>
        ) : (
          <span className="ys-lz-off" aria-hidden="true">−</span>
        )}
        <span className="ys-lz-v" title={`L${layer} · ${name}`}>
          L{layer}
        </span>
        {down ? (
          <Link href={down} aria-label={`Bir düzey derine: ${downLabel}`} title={`Derine: ${downLabel} · ]`} aria-keyshortcuts="]">
            +
          </Link>
        ) : (
          <span className="ys-lz-off" aria-hidden="true">+</span>
        )}
      </div>
    </GreenBarSlot>
  )
}

/** "+ Fiş" on a day: the existing panels on their own screens. */
export function FisMenu({ label, items }: { label: string; items: { label: string; href: string }[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
      btn.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <span className="ys-fis-menu" ref={box} data-open={open}>
      <button ref={btn} type="button" className="ys-addfis" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen((v) => !v)}>
        + Fiş
      </button>
      {open && (
        <ul id={id} className="ys-menu">
          {items.map((it) => (
            <li key={it.href}>
              <Link href={it.href} onClick={() => setOpen(false)}>
                {it.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}

export type SlipAnswer =
  | { label: string; href: string }
  | { label: string; action: () => Promise<SlipResult> }
  | { label: string; note: string }

/** A slip's answers. The first is the primary one. */
export function SlipAnswers({ answers }: { answers: SlipAnswer[] }) {
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  return (
    <>
      <div className="ys-opts">
        {answers.map((a, i) => {
          const cls = `ys-opt${i === 0 ? ' primary' : ''}${'note' in a ? ' ghost' : ''}`
          if ('href' in a)
            return (
              <Link key={a.label} className={cls} href={a.href}>
                {a.label}
              </Link>
            )
          if ('note' in a)
            return (
              <button key={a.label} type="button" className={cls} disabled={pending} onClick={() => (setError(null), setNote(a.note))}>
                {a.label}
              </button>
            )
          return (
            <button
              key={a.label}
              type="button"
              className={cls}
              disabled={pending}
              aria-busy={pending && busy === a.label}
              onClick={() => {
                setError(null)
                setNote(null)
                setBusy(a.label)
                start(async () => {
                  const r = await a.action()
                  if (r?.error) setError(r.error)
                })
              }}
            >
              {pending && busy === a.label ? 'Yazılıyor…' : a.label}
            </button>
          )
        })}
      </div>
      {error && (
        <p className="ys-slip-err" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="ys-slip-note" role="status">
          {note}
        </p>
      )}
    </>
  )
}

/** The filter row's cari select; each option carries its own link. */
export function CariSelect({ options, value, label }: { options: { id: string; name: string; href: string }[]; value: string; label: string }) {
  const router = useRouter()
  return (
    <select
      aria-label={label}
      className={value ? 'act' : undefined}
      value={value}
      onChange={(e) => {
        const o = options.find((x) => x.id === e.target.value)
        router.push(o ? o.href : (options[0]?.href ?? '/'))
      }}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  )
}
