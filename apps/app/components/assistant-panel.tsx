'use client'

// The Asistan panel (docs/mock/yesil-serit-4.html's right panel, approved), working against the
// real services with no language model: what the person types is read by rules
// (lib/assistant/parse.ts), resolved and planned on the server through @tallyroll/flows
// (lib/assistant/resolve.ts behind app/assistant/actions.ts), and recorded only on "Kaydet". A real
// agent can later speak through the same panel.
//
// The shell renders it inside its dock (`.gs-dock`, components/green-shell.tsx): the panel fills
// the dock and does not position itself there; `data-wide` on its root asks for the wide dock. On
// its own (no dock around it) app/assistant.css makes it a fixed right column. Open / wide and the
// whole conversation live in lib/assistant/store.ts, so they survive navigating inside the app.

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { answer, ask, confirm, start, type AssistantReply } from '@/app/assistant/actions'
import type { Choice, Message, Question } from '@/lib/assistant/resolve'
import {
  getConversation, resetConversation, setWide, takeOutbox, updateConversation, useAssistant, useConversation, useOutbox, useQueue, useWide,
} from '@/lib/assistant/store'
import { AssistantMessage, type MessageHandlers } from './assistant-message'
import { QueueView } from './assistant-queue'
import { AgentScope, AgentView, useAgentPresence } from './assistant-agent'
import '@/app/assistant.css'

export { AssistantQueue } from './assistant-queue'

const hhmm = () => new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' })
const lid = () => `l-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
const stamp = (ms: Message[]) => ms.map((m) => ({ ...m, at: m.at ?? hhmm() }))
const mine = (text: string): Message => ({ id: lid(), who: 'me', paras: [text], at: hhmm() })
const said = (text: string): Message => ({ id: lid(), who: 'agent', paras: [text], at: hhmm() })

/** Run one server action, with the panel marked busy and its answer appended. */
async function exchange(before: Message[], call: () => Promise<AssistantReply>): Promise<void> {
  updateConversation((c) => ({ ...c, busy: true, messages: [...c.messages, ...before] }))
  try {
    const r = await call()
    updateConversation((c) => ({ ...c, busy: false, state: r.state, messages: [...c.messages, ...stamp(r.messages)] }))
  } catch {
    updateConversation((c) => ({
      ...c,
      busy: false,
      messages: [...c.messages, said('Sunucuya ulaşamadım; hiçbir şey yazılmadı. Biraz sonra tekrar deneyin.')],
    }))
  }
}

/**
 * The panel, inside the real agent's scope when this deployment has one (assistant-agent.tsx):
 * the rule-based Asistan below is always there, and "Ajan" beside it once agent-service answers.
 */
export function AssistantPanel(props: { books?: boolean } = {}) {
  const { open } = useAssistant()
  return (
    <AgentScope open={open}>
      <PanelBody {...props} />
    </AgentScope>
  )
}

function PanelBody({ books }: { books?: boolean }) {
  const { open, toggle } = useAssistant()
  const agent = useAgentPresence()
  // Where this deployment has an agent-service, the panel is the agent (its own setup steps
  // cover "not turned on" and "no account yet"). The rule-based Asistan is only for a deployment
  // without one.
  const showAgent = agent.present
  const wide = useWide()
  const conv = useConversation()
  const queue = useQueue()
  const outbox = useOutbox()
  const [text, setText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const begin = useCallback(async () => {
    updateConversation((c) => ({ ...c, started: true, busy: true, ...(books !== undefined ? { books } : {}) }))
    try {
      const r = await start()
      updateConversation((c) => ({ ...c, busy: false, books: r.books, state: r.state, messages: [...c.messages, ...stamp(r.messages)] }))
    } catch {
      updateConversation((c) => ({ ...c, busy: false, messages: [...c.messages, said('Asistan şu an sunucuya ulaşamıyor. Sayfayı yenileyip tekrar deneyin.')] }))
    }
  }, [books])

  // The greeting, the first time the panel is open.
  useEffect(() => {
    if (open && !agent.present && !getConversation().started) void begin()
  }, [open, agent.present, begin])

  // Keep the newest line in view.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conv.messages.length, conv.busy])

  // When a question arrives, its first answer takes the focus (as in the mock).
  const last = conv.messages.at(-1)
  useEffect(() => {
    if (!open || !last || last.who !== 'agent' || !last.question) return
    const b = scroller.current?.querySelector<HTMLElement>('.as-log > li:last-child .as-opt, .as-log > li:last-child .as-free input')
    b?.focus({ preventScroll: true })
  }, [open, last])

  const send = useCallback(async (raw: string) => {
    const t = raw.trim()
    const c = getConversation()
    if (!t || c.busy) return
    const tail = c.messages.at(-1)
    // A question that only takes text (the rate, a price, a name) is answered by the field too.
    if (tail?.who === 'agent' && tail.question?.free && !tail.question.options.length && !c.answered[tail.id] && t.length <= 60) {
      const q = tail.question
      updateConversation((x) => ({ ...x, answered: { ...x.answered, [tail.id]: t } }))
      return exchange([mine(t)], () => answer(c.state, q.id, t))
    }
    return exchange([mine(t)], () => ask(c.state, t))
  }, [])

  // A sentence handed over by a page (a waiting question's answer).
  useEffect(() => {
    if (!outbox || conv.busy) return
    const t = takeOutbox()
    if (t) void send(t)
  }, [outbox, conv.busy, send])

  const h: MessageHandlers = {
    onChoose(m: Message, q: Question, c: Choice) {
      const s = getConversation().state
      updateConversation((x) => ({ ...x, answered: { ...x.answered, [m.id]: c.label } }))
      void exchange([mine(c.label)], () => answer(s, q.id, c.value))
    },
    onFree(m: Message, q: Question, t: string) {
      const s = getConversation().state
      updateConversation((x) => ({ ...x, answered: { ...x.answered, [m.id]: t } }))
      void exchange([mine(t)], () => answer(s, q.id, t))
    },
    onConfirm(m: Message) {
      const s = getConversation().state
      updateConversation((x) => ({ ...x, answered: { ...x.answered, [m.id]: 'Kaydet' } }))
      void exchange([], () => confirm(s))
    },
    onCancel(m: Message) {
      updateConversation((x) => ({
        ...x,
        state: null,
        answered: { ...x.answered, [m.id]: 'Vazgeç' },
        messages: [...x.messages, said('Tamam, vazgeçtim; hiçbir şey yazılmadı.')],
      }))
      input.current?.focus()
    },
    onSay(t: string) {
      void send(t)
    },
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || conv.busy) return
    const t = text
    setText('')
    void send(t)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit(e)
    }
  }

  const fresh = () => {
    resetConversation()
    setText('')
    void begin()
    input.current?.focus()
  }

  const rows = Math.min(5, Math.max(1, text.split('\n').length))
  const pending = last?.who === 'agent' && last.question?.free && !last.question.options.length && !conv.answered[last.id] ? last.question.free.placeholder : null

  return (
    <div className="as-panel" data-wide={wide ? 'true' : 'false'} data-open={open ? 'true' : 'false'} aria-busy={conv.busy}>
      <div className="as-head">
        <span className="as-mark" aria-hidden="true" />
        <div className="as-ht">
          <h2 tabIndex={-1}>Asistan</h2>
          <p>{showAgent ? 'kendi Claude ya da Codex hesabınızla çalışır · kayıttan önce sorar' : 'yazdıklarınızı plana çevirir · siz onaylayınca kaydeder'}</p>
        </div>
        <button type="button" className="as-iconbtn" aria-pressed={wide} aria-label={wide ? 'Paneli daralt' : 'Paneli genişlet'} title="Genişlet / daralt" onClick={() => setWide(!wide)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
          </svg>
        </button>
        <button type="button" className="as-iconbtn" aria-label="Asistanı kapat" title="Kapat" onClick={toggle}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      {showAgent ? (
        <AgentView />
      ) : (
        <>
      <div className="as-tool">
        <span className="as-conv" role="status">
          <span>
            bugün · <b>{conv.busy ? 'çalışıyor' : 'boşta'}</b>
          </span>
        </span>
        <span className="as-sp" />
        <button type="button" className="as-sqbtn" aria-label="Yeni konuşma" title="Yeni konuşma" onClick={fresh} disabled={conv.busy}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      <div className="as-scroll" ref={scroller}>
        <QueueView items={queue} />
        <ol className="as-log" aria-label="Konuşma" aria-live="polite" aria-relevant="additions">
          {conv.messages.map((m, i) => (
            <AssistantMessage key={m.id} m={m} live={i === conv.messages.length - 1} busy={conv.busy} answered={conv.answered[m.id]} h={h} />
          ))}
          {conv.busy && (
            <li className="as-typing" aria-label="Asistan yazıyor">
              yazıyor…
            </li>
          )}
        </ol>
      </div>

      <form className="as-say" onSubmit={submit} autoComplete="off">
        <label htmlFor="as-say-in" className="as-sr">
          Ne oldu?
        </label>
        <div className="as-field">
          <textarea
            id="as-say-in"
            ref={input}
            rows={rows}
            value={text}
            placeholder={pending ?? "Ne oldu? Örn: ABC Yazılım'dan 100 USD geldi"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            maxLength={500}
          />
          <button type="submit" className="as-send" aria-label="Gönder" disabled={conv.busy || !text.trim()}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        </div>
        <p className="as-hint">Enter gönderir · Shift+Enter yeni satır · ⌘. paneli açar/kapatır</p>
      </form>
        </>
      )}
    </div>
  )
}
