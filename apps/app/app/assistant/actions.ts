'use server'

// The Asistan panel's server actions: thin wrappers over lib/assistant/resolve.ts with the
// person's token (`requireCtx`, `flowClients`). The conversation state comes from the browser, so
// it is checked (`readState`) on every call and every id in it is read again from its service by
// the core; nothing is kept on the server between calls. Writes go only through @tallyroll/flows'
// record functions (and, on the person's "Yeni cari aç" click, customers-service's create).

import { revalidatePath } from 'next/cache'
import { requireCtx, type Ctx } from '@/lib/server'
import { flowClients } from '@/lib/flows'
import { booksAreOpen } from '@/lib/books'
import {
  coreAnswer, coreAsk, coreConfirm, greeting, newState, readState,
  type AssistantClients, type ConvState, type Message, type Reply,
} from '@/lib/assistant/resolve'

export interface AssistantReply {
  state: ConvState
  messages: Message[]
}

function clients(ctx: Ctx): AssistantClients {
  return { ...flowClients(ctx), ledger: ctx.ledger, customers: ctx.customers, catalog: ctx.catalog, billing: ctx.billing }
}

/** A service refused or did not answer: one plain line, nothing claimed as written. */
function failed(e: unknown, state: ConvState): AssistantReply {
  const err = e as { status?: number; code?: string; message?: string }
  const why =
    err.code === 'period_closed'
      ? 'Bu tarih kapalı bir döneme düşüyor; tarihi değiştirin ya da muhasebeciniz dönemi açsın.'
      : err.status === 401
        ? 'Oturumun süresi dolmuş; sayfayı yenileyin.'
        : err.status === 403
          ? 'Bu işlem için yetkiniz yok.'
          : `Servis yanıt vermedi${err.message ? ` (${err.message.slice(0, 120)})` : ''}.`
  return {
    state: { ...state, ready: false, pending: null },
    messages: [{ id: globalThis.crypto.randomUUID(), who: 'agent', paras: [`Bir sorun çıktı: ${why}`, 'Yarım kalan bir kayıt olduysa aynı cümleyi tekrar yazıp kaydedin; iki kez yazılmaz.'] }],
  }
}

const out = (r: Reply): AssistantReply => {
  if (r.wrote) revalidatePath('/', 'layout')
  return { state: r.state, messages: r.messages }
}

/** The first message of a conversation, which depends on whether the books are open. */
export async function start(): Promise<AssistantReply & { books: boolean }> {
  const ctx = await requireCtx()
  const books = await booksAreOpen(ctx)
  return { books, state: newState(), messages: [greeting(books)] }
}

/** The person wrote what happened (or asked one of the canned questions). Always a new turn. */
export async function ask(_state: unknown, text: string): Promise<AssistantReply> {
  const ctx = await requireCtx()
  if (typeof text !== 'string' || !text.trim()) return { state: newState(), messages: [] }
  try {
    return out(await coreAsk(clients(ctx), text))
  } catch (e) {
    return failed(e, newState())
  }
}

/** The person answered the pending question with one of its buttons, or typed into its field. */
export async function answer(state: unknown, questionId: string, choice: string): Promise<AssistantReply> {
  const ctx = await requireCtx()
  const s = readState(state)
  if (!s || typeof questionId !== 'string' || typeof choice !== 'string') {
    return { state: newState(), messages: [{ id: globalThis.crypto.randomUUID(), who: 'agent', paras: ['Konuşmayı okuyamadım; ne olduğunu yeniden yazın.'] }] }
  }
  try {
    return out(await coreAnswer(clients(ctx), s, questionId, choice))
  } catch (e) {
    return failed(e, s)
  }
}

/** "Kaydet": records the ready plan. Keyed by the turn, so pressing it twice records once. */
export async function confirm(state: unknown): Promise<AssistantReply> {
  const ctx = await requireCtx()
  const s = readState(state)
  if (!s) return { state: newState(), messages: [{ id: globalThis.crypto.randomUUID(), who: 'agent', paras: ['Konuşmayı okuyamadım; hiçbir şey yazılmadı.'] }] }
  try {
    return out(await coreConfirm(clients(ctx), s))
  } catch (e) {
    revalidatePath('/', 'layout')
    return failed(e, s)
  }
}
