// Server-only: tallyroll's calls to agent-service (baseworks ADR 0008) for the Asistan's real
// agent, with the person's token for the open organization. The token never goes to the browser:
// the panel (@baseworks/agent-ui) is given an `api` and a `connect` that are server actions
// (app/agent/actions.ts) over these calls. agent-service checks every permission itself.
//
//   AGENT_SERVICE_URL   agent-service's API mount, e.g. http://127.0.0.1:3915/api
//                       (unset: this deployment has no agent; the rule-based Asistan stays alone)

import type { Ctx } from '@/lib/server'
import { apiMount } from '@/lib/api-mount'

export const AGENT_APP = 'tallyroll'

/** What a call answered: the body, or why not. Plain data, so it crosses a server action. */
export type AgentResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string; message: string }

export interface AgentLifeView {
  state: string
  reason: string | null
  runtime_available: boolean
}

const base = () => (process.env.AGENT_SERVICE_URL ? apiMount(process.env.AGENT_SERVICE_URL) : null)
export const agentConfigured = () => base() !== null

async function call<T>(ctx: Ctx, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<AgentResult<T>> {
  const url = base()
  if (!url) return { ok: false, status: 0, code: 'not_configured', message: 'Bu kurulumda ajan yok.' }
  let res: Response
  try {
    res = await fetch(`${url}/agents/${AGENT_APP}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${ctx.token}`,
        'x-org-id': ctx.org.id,
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    return { ok: false, status: 0, code: 'unreachable', message: 'Ajan servisine ulaşılamadı.' }
  }
  const text = await res.text().catch(() => '')
  let data: Record<string, unknown> = {}
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    /* not JSON: an error page from something in between */
  }
  if (!res.ok) return { ok: false, status: res.status, code: String(data['error'] ?? 'error'), message: String(data['message'] ?? data['error'] ?? `HTTP ${res.status}`).slice(0, 300) }
  return { ok: true, data: data as T }
}

const life = (a: Record<string, unknown> | undefined): AgentLifeView => ({
  state: String(a?.['state'] ?? 'off'),
  reason: typeof a?.['reason'] === 'string' ? (a['reason'] as string) : null,
  runtime_available: a?.['runtime_available'] !== false,
})

const agentOf = (r: AgentResult<{ agent?: Record<string, unknown> }>): AgentResult<AgentLifeView> => (r.ok ? { ok: true, data: life(r.data.agent) } : r)

export const agentGet = async (ctx: Ctx) => agentOf(await call<{ agent?: Record<string, unknown> }>(ctx, 'GET', ''))
export const agentEnable = async (ctx: Ctx) => agentOf(await call<{ agent?: Record<string, unknown> }>(ctx, 'POST', '/enable', {}))
export const agentDisable = async (ctx: Ctx) => agentOf(await call<{ agent?: Record<string, unknown> }>(ctx, 'POST', '/disable', {}))

/** A ticket for the panel's socket: 60 seconds, single use. */
export async function agentTicket(ctx: Ctx): Promise<AgentResult<{ url: string; ticket: string }>> {
  const r = await call<{ ticket?: string; ws_url?: string | null }>(ctx, 'POST', '/ticket', {})
  if (!r.ok) return r
  if (!r.data.ticket || !r.data.ws_url) return { ok: false, status: 502, code: 'bad_ticket', message: 'Ajan servisi soket adresi vermedi.' }
  return { ok: true, data: { url: r.data.ws_url, ticket: r.data.ticket } }
}

export interface ConnectCookie {
  name: string
  value: string
  maxAge: number
}

/**
 * Start the person's connect to tallyroll's MCP server (their consent at auth-service). agent-service
 * binds it to the browser with a cookie; this call comes from our server, so agent-service gives
 * the binding as data (`browser_binding`) and the action sets it on the person's browser.
 */
export async function agentConnect(ctx: Ctx, return_to?: string): Promise<AgentResult<{ authorize_url: string }> & { cookie?: ConnectCookie }> {
  const r = await call<{ authorize_url?: string; browser_binding?: { cookie_name?: string; value?: string; max_age?: number } | null }>(
    ctx, 'POST', '/connect', return_to ? { return_to } : {},
  )
  if (!r.ok) return r
  if (!r.data.authorize_url) return { ok: false, status: 502, code: 'bad_connect', message: 'Ajan servisi bağlantı adresi vermedi.' }
  const b = r.data.browser_binding
  const cookie: ConnectCookie | undefined = b?.cookie_name && b.value ? { name: b.cookie_name, value: b.value, maxAge: Number(b.max_age) || 600 } : undefined
  return { ok: true, data: { authorize_url: r.data.authorize_url }, ...(cookie ? { cookie } : {}) }
}

export const agentDisconnect = async (ctx: Ctx): Promise<AgentResult<true>> => {
  const r = await call<unknown>(ctx, 'DELETE', '/connection')
  return r.ok ? { ok: true, data: true } : r
}
