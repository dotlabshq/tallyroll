// tallyroll's profile at agent-service (decision 20; baseworks ADR 0008): what a session of the
// Asistan's real agent opens with. Registered at boot with this api's own service token
// (`PUT /api/profiles/tallyroll`; agent-service lists tallyroll-api in AGENT_PROFILE_REGISTRARS).
//
// The read tools are taken from the MCP server's own tool list (`access: 'read'`), so the list
// agent-service lets run without asking can never drift from what the server serves: every other
// tool call waits for the person's approval at agent-service's gate.

import type { McpTool } from '@baseworks/mcp'

export const AGENT_APP = 'tallyroll'
/** The Crux bundle (infra/agent/crux): bump when a role or skill there changes, so runtimes reinstall it. */
export const CRUX_BUNDLE_VERSION = '2026-12-01.2'

export interface AgentProfile {
  capabilities: string[]
  mcp_servers: Array<{ name: string; url: string }>
  crux_bundle_version: string
  roles: Array<{ id: string; name: string; description?: string }>
  default_role: string
  auto_allow: Record<string, string[]>
  default_permission_mode: 'default' | 'accept_edits' | 'plan'
}

export function agentProfile(o: { server: string; mcp_url: string; tools: ReadonlyArray<Pick<McpTool, 'name' | 'access'>> }): AgentProfile {
  return {
    // No hub and no board: tallyroll's sessions run on their own. `files` is the workspace the
    // person and the agent share (statements in, lists out).
    capabilities: ['sessions', 'terminal', 'crux', 'files'],
    mcp_servers: [{ name: o.server, url: o.mcp_url }],
    crux_bundle_version: CRUX_BUNDLE_VERSION,
    roles: [{ id: 'bookkeeper', name: 'Muhasebe asistanı', description: 'Para kayıtlarını tutar: satış, tahsilat, gider, ödeme.' }],
    default_role: 'bookkeeper',
    auto_allow: { [o.server]: o.tools.filter((t) => t.access === 'read').map((t) => t.name).sort() },
    default_permission_mode: 'default',
  }
}

/**
 * Register the profile, and keep trying while agent-service is not there yet (it starts after
 * this api on a laptop, and may not be deployed at all). Never throws: the MCP server does not
 * depend on it.
 */
export function registerAgentProfile(o: {
  /** agent-service's API mount, e.g. http://127.0.0.1:3915/api. */
  agent_url: string
  token: () => Promise<string>
  profile: AgentProfile
  log?: (line: string) => void
}): void {
  const log = o.log ?? console.log
  const url = `${o.agent_url.replace(/\/+$/, '')}/profiles/${AGENT_APP}`
  let tries = 0
  const attempt = async (): Promise<void> => {
    tries += 1
    let why: string
    try {
      const r = await fetch(url, {
        method: 'PUT',
        headers: { authorization: `Bearer ${await o.token()}`, 'content-type': 'application/json' },
        body: JSON.stringify(o.profile),
        signal: AbortSignal.timeout(5000),
      })
      if (r.ok) {
        log(`tallyroll-api: agent profile registered (${o.profile.auto_allow[o.profile.mcp_servers[0]!.name]!.length} read tools run without asking)`)
        return
      }
      why = `HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`
      // A newer api already registered a newer bundle (agent-service 0.1.2, 409 profile_older): this
      // is an api on its way out during a rollout. Final, like a refusal; never overwrite the newer one.
      if (r.status === 409 && why.includes('profile_older')) {
        log(`tallyroll-api: agent profile not registered, a newer one is (${why})`)
        return
      }
      // Refused for what it is, not for when: asking again will not help.
      if (r.status === 400 || r.status === 403) {
        log(`tallyroll-api: agent profile refused: ${why}`)
        return
      }
    } catch (e) {
      why = (e as Error).message
    }
    if (tries === 1) log(`tallyroll-api: agent-service not ready (${why}); will keep trying`)
    setTimeout(() => void attempt(), Math.min(60_000, 2000 * 2 ** Math.min(tries, 5))).unref()
  }
  void attempt()
}
