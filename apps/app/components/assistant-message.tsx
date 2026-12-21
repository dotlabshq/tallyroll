'use client'

// One line of the Asistan's conversation, as the mock draws it: the agent's plain running text with
// small monospace chips (a `backticked` span), the person's line set apart, the "✓ n sn'de
// tamamlandı" divider; a question as a slip with its answer buttons (and a text field when it
// needs free text); "Kaydet" / "Vazgeç" under a ready plan. Only the newest line is live: an older
// question shows the answer given, or that it has passed.

import Link from 'next/link'
import { useState, type FormEvent, type ReactNode } from 'react'
import type { Choice, Message, Question } from '@/lib/assistant/resolve'

/** Plain text with `chips`. */
export function Rich({ text }: { text: string }) {
  const parts = text.split('`')
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <code key={i} className="as-mc">
            {p}
          </code>
        ) : (
          p
        ),
      )}
    </>
  )
}

const CHECK = (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2.5 6.5l2.3 2.3 4.7-5.3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export interface MessageHandlers {
  onChoose(m: Message, q: Question, c: Choice): void
  onFree(m: Message, q: Question, text: string): void
  onConfirm(m: Message): void
  onCancel(m: Message): void
  onSay(text: string): void
}

function FreeField({ q, disabled, onSubmit }: { q: Question; disabled: boolean; onSubmit: (t: string) => void }) {
  const [v, setV] = useState('')
  const id = `as-free-${q.id}`
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (v.trim()) onSubmit(v.trim())
  }
  return (
    <form className="as-free" onSubmit={submit}>
      <label className="as-sr" htmlFor={id}>
        {q.free!.label}
      </label>
      <input id={id} type="text" autoComplete="off" placeholder={q.free!.placeholder} value={v} onChange={(e) => setV(e.target.value)} disabled={disabled} />
      <button type="submit" className="as-opt primary" disabled={disabled || !v.trim()}>
        Gönder
      </button>
    </form>
  )
}

export function AssistantMessage({ m, live, busy, answered, h }: { m: Message; live: boolean; busy: boolean; answered?: string; h: MessageHandlers }) {
  if (m.who === 'div') {
    return (
      <li className="as-div">
        <span>
          {CHECK} {m.paras[0]?.replace(/^✓\s*/, '')}
        </span>
      </li>
    )
  }
  const head = (
    <span className="as-who">
      {m.who === 'me' ? 'Siz' : 'Asistan'}
      {m.at ? ` · ${m.at}` : ''}
    </span>
  )
  if (m.who === 'me') {
    return (
      <li className="as-me">
        {head}
        <p>{m.paras.join('\n')}</p>
      </li>
    )
  }

  const open = live && !answered
  let tail: ReactNode = null
  if (m.question) {
    const q = m.question
    tail = open ? (
      <div className="as-q" role="group" aria-label={q.text.replace(/`/g, '')}>
        <p className="q">
          <Rich text={q.text} />
        </p>
        <div className="as-opts">
          {q.options.map((c, i) => (
            <button key={c.value} type="button" className={`as-opt${i === 0 ? ' primary' : ''}`} disabled={busy} onClick={() => h.onChoose(m, q, c)}>
              {c.label}
            </button>
          ))}
          <button type="button" className="as-opt ghost" disabled={busy} onClick={() => h.onCancel(m)}>
            Vazgeç
          </button>
        </div>
        {q.free && <FreeField q={q} disabled={busy} onSubmit={(t) => h.onFree(m, q, t)} />}
      </div>
    ) : (
      <>
        <p>
          <Rich text={q.text} />
        </p>
        <p className="as-ans">
          {answered ? (
            <>
              Cevabınız: <code className="as-mc">{answered}</code>
            </>
          ) : (
            'Bu soru geçti.'
          )}
        </p>
      </>
    )
  } else if (m.confirm) {
    tail = open ? (
      <div className="as-opts as-plan">
        <button type="button" className="as-opt primary" disabled={busy} onClick={() => h.onConfirm(m)}>
          Kaydet
        </button>
        <button type="button" className="as-opt ghost" disabled={busy} onClick={() => h.onCancel(m)}>
          Vazgeç
        </button>
      </div>
    ) : (
      <p className="as-ans">{answered ? <>Cevabınız: <code className="as-mc">{answered}</code></> : 'Bu plan geçti; kaydedilmedi.'}</p>
    )
  }

  return (
    <li className="as-ag">
      {head}
      {m.paras.map((p, i) => (
        <p key={i}>
          <Rich text={p} />
        </p>
      ))}
      {m.examples && m.examples.length > 0 && (
        <div className="as-ex">
          {m.examples.map((x) => (
            <button key={x} type="button" className="as-chip" disabled={busy} onClick={() => h.onSay(x)}>
              {x}
            </button>
          ))}
        </div>
      )}
      {tail}
      {m.links && m.links.length > 0 && (
        <p className="as-links">
          {m.links.map((l) => (
            <Link key={l.href + l.label} href={l.href} className="as-link">
              {l.label}
            </Link>
          ))}
        </p>
      )}
    </li>
  )
}
