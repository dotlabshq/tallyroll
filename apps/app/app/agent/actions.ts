'use server'

// The Asistan panel's calls to agent-service, made here so the person's token stays on the server
// (lib/agent/service.ts). The panel package is given these as its `api` and `connect`.

import { cookies } from 'next/headers'
import { requireCtx } from '@/lib/server'
import {
  agentConfigured, agentConnect, agentDisable, agentDisconnect, agentEnable, agentGet, agentTicket,
  type AgentLifeView, type AgentResult,
} from '@/lib/agent/service'

/** Whether this deployment has an agent at all, and where the organization's stands. */
export async function available(): Promise<{ configured: boolean; agent: AgentResult<AgentLifeView> | null }> {
  if (!agentConfigured()) return { configured: false, agent: null }
  return { configured: true, agent: await agentGet(await requireCtx()) }
}

export async function get(): Promise<AgentResult<AgentLifeView>> {
  return agentGet(await requireCtx())
}

export async function enable(): Promise<AgentResult<AgentLifeView>> {
  return agentEnable(await requireCtx())
}

export async function disable(): Promise<AgentResult<AgentLifeView>> {
  return agentDisable(await requireCtx())
}

export async function ticket(): Promise<AgentResult<{ url: string; ticket: string }>> {
  return agentTicket(await requireCtx())
}

/** Starts the connect and gives the browser the cookie agent-service binds it with. */
export async function connect(return_to?: string): Promise<AgentResult<{ authorize_url: string }>> {
  const r = await agentConnect(await requireCtx(), typeof return_to === 'string' ? return_to.slice(0, 500) : undefined)
  if (r.ok && r.cookie)
    (await cookies()).set(r.cookie.name, r.cookie.value, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: r.cookie.maxAge })
  return r.ok ? { ok: true, data: r.data } : r
}

export async function disconnect(): Promise<AgentResult<true>> {
  return agentDisconnect(await requireCtx())
}
