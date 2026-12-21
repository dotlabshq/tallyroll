'use client'

// The Asistan panel's client state, kept at module level so it outlives a navigation inside the
// app (the layout stays mounted, but a page's own components do not): whether the panel is open and
// wide, the conversation (its messages and the small state the server reads back), and the
// "Sizi bekleyen N soru" items a page hands the panel. Read with `useSyncExternalStore`.
//
// The shell (components/green-shell.tsx, through green-assistant.tsx) needs only
// `useAssistant(): { open, toggle }`; the rest is the panel's own.

import { useSyncExternalStore } from 'react'
import type { ConvState, Message } from './resolve'

/** At this width the panel is docked beside the page, and open by default. */
export const DOCK_QUERY = '(min-width: 1200px)'

/** One answer to a waiting question: a link, a server action, or a sentence said in the panel. */
export interface QueueAnswer {
  label: string
  href?: string
  action?: () => Promise<unknown>
  /** Put this sentence to the Asistan as if the person typed it. */
  say?: string
}

export interface QueueItem {
  id: string
  title: string
  /** One line. */
  text: string
  /** Up to three. */
  answers: QueueAnswer[]
}

export interface Conversation {
  messages: Message[]
  state: ConvState | null
  busy: boolean
  /** The greeting was asked for. */
  started: boolean
  books: boolean | null
  /** Message id → the answer the person gave to its question (or to its plan: "Kaydet" / "Vazgeç"). */
  answered: Record<string, string>
}

interface Store {
  open: boolean | null
  wide: boolean
  conv: Conversation
  queue: QueueItem[]
  /** A sentence waiting to be sent by the panel (a queue answer's `say`). */
  outbox: string | null
}

const empty = (): Conversation => ({ messages: [], state: null, busy: false, started: false, books: null, answered: {} })

let store: Store = { open: null, wide: false, conv: empty(), queue: [], outbox: null }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}

/** The default: open where it docks. */
const isOpen = () => {
  if (store.open === null) store = { ...store, open: typeof window !== 'undefined' && window.matchMedia(DOCK_QUERY).matches }
  return store.open!
}

export function setOpen(open: boolean): void {
  if (isOpen() === open) return
  store = { ...store, open }
  emit()
}

export const toggle = () => setOpen(!isOpen())

export function setWide(wide: boolean): void {
  store = { ...store, wide }
  emit()
}

export function useAssistant(): { open: boolean; toggle: () => void; setOpen: (open: boolean) => void } {
  const open = useSyncExternalStore(subscribe, isOpen, () => false)
  return { open, toggle, setOpen }
}

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => store.wide, () => false)
}

// ── the conversation ────────────────────────────────────────────────────────────────────────────

export function useConversation(): Conversation {
  return useSyncExternalStore(subscribe, () => store.conv, () => store.conv)
}

export const getConversation = (): Conversation => store.conv

export function updateConversation(f: (c: Conversation) => Conversation): void {
  store = { ...store, conv: f(store.conv) }
  emit()
}

export function resetConversation(keepBooks = true): void {
  store = { ...store, conv: { ...empty(), books: keepBooks ? store.conv.books : null } }
  emit()
}

// ── the waiting questions ───────────────────────────────────────────────────────────────────────

export function useQueue(): QueueItem[] {
  return useSyncExternalStore(subscribe, () => store.queue, () => store.queue)
}

export function setQueue(items: QueueItem[]): void {
  store = { ...store, queue: items.slice(0, 20).map((i) => ({ ...i, answers: i.answers.slice(0, 3) })) }
  emit()
}

/** Ask the panel to send a sentence (it opens itself and sends it). */
export function sayInPanel(text: string): void {
  store = { ...store, outbox: text, open: true }
  emit()
}

export function useOutbox(): string | null {
  return useSyncExternalStore(subscribe, () => store.outbox, () => null)
}

export function takeOutbox(): string | null {
  const t = store.outbox
  if (t !== null) {
    store = { ...store, outbox: null }
    emit()
  }
  return t
}
