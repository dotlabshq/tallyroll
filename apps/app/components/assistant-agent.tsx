'use client'

// The real agent in the Asistan panel (decision 20; baseworks ADR 0008): the person's own Claude
// or Codex account working in the organization's runtime, with tallyroll's MCP tools and skill.
// The panel itself (setup, model accounts, the connect, sessions, feed, approvals, terminal,
// files) is @baseworks/agent-ui; this file gives it tallyroll's paper colours, a way to reach
// agent-service through our server (the person's token never comes to the browser), and decides
// when it is shown. Where the deployment has no agent-service, nothing here renders and the
// rule-based Asistan is the whole panel.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AgentPanel, AgentProvider, useAgent, usePendingApprovals, type AgentStoreOptions, type Tokens } from '@baseworks/agent-ui'
import '@baseworks/agent-ui/styles.css'
import { available, connect, disable, disconnect, enable, get, ticket } from '@/app/agent/actions'
import type { AgentResult } from '@/lib/agent/service'

const APP = 'tallyroll'

/** tallyroll's paper, by reference: the panel follows the app's own light and dark. */
const PAPER: Tokens = {
  bg: 'var(--paper)',
  surface: 'var(--slip)',
  surface2: 'var(--band)',
  ink: 'var(--ink)',
  muted: 'var(--ink-soft)',
  faint: 'var(--pencil)',
  line: 'var(--rule)',
  'line-strong': 'var(--rule)',
  accent: 'var(--green)',
  'accent-soft': 'var(--green-wash)',
  'accent-ink': 'var(--on-green)',
  ok: 'var(--green)',
  warn: 'var(--amber)',
  'warn-soft': 'var(--amber-wash)',
  crit: 'var(--stamp)',
  radius: 'var(--gs-radius)',
}

/** A refused call becomes the error the panel shows: its code and agent-service's own sentence. */
class AgentCallError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AgentError'
  }
}
const unwrap = <T,>(r: AgentResult<T>): T => {
  if (!r.ok) throw new AgentCallError(r.status, r.code, r.message)
  return r.data
}

const OPTIONS: AgentStoreOptions = {
  app: APP,
  connect: async () => unwrap(await ticket()),
  api: {
    get: async () => unwrap(await get()) as never,
    enable: async () => unwrap(await enable()) as never,
    disable: async () => unwrap(await disable()) as never,
    connect: async (_app, o) => unwrap(await connect(o?.return_to ?? window.location.href)),
    disconnect: async () => unwrap(await disconnect()),
  },
}

interface AgentPresence {
  /** This deployment has an agent-service and it answered. */
  present: boolean
  /** The organization's agent is on and its runtime is there. */
  ready: boolean
  /** Approvals waiting for the person, across sessions. */
  waiting: number
}
const Presence = createContext<AgentPresence>({ present: false, ready: false, waiting: 0 })
export const useAgentPresence = () => useContext(Presence)

function Inside({ children }: { children: ReactNode }) {
  const ready = useAgent((s) => s.agent?.state === 'ready')
  const waiting = usePendingApprovals()
  const v = useMemo(() => ({ present: true, ready, waiting }), [ready, waiting])
  return <Presence.Provider value={v}>{children}</Presence.Provider>
}

/**
 * Wraps the Asistan panel. Asks once whether there is an agent; if there is, the panel package's
 * store (one socket, kept while the app is open) lives here, so sessions keep reporting and
 * approvals are noticed whichever view the panel shows.
 */
export function AgentScope({ open, children }: { open: boolean; children: ReactNode }) {
  const [present, setPresent] = useState(false)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!open || asked) return
    setAsked(true)
    available()
      .then((r) => setPresent(r.configured && (r.agent?.ok === true || (r.agent !== null && r.agent.status !== 0))))
      .catch(() => setPresent(false))
  }, [open, asked])
  if (!present) return <>{children}</>
  return (
    <AgentProvider options={OPTIONS} locale="tr" tokens={PAPER} className="ag-scope">
      <Inside>{children}</Inside>
    </AgentProvider>
  )
}

/** The agent's own view: fills the panel under tallyroll's header. */
export function AgentView() {
  return (
    <div className="ag-view">
      <AgentPanel hideHeader />
    </div>
  )
}
