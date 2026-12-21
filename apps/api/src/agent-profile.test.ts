import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { agentProfile, registerAgentProfile } from './agent-profile.ts'

const profile = agentProfile({ server: 'tallyroll', mcp_url: '/v1/mcp', tools: [{ name: 'a', access: 'read' }, { name: 'b', access: 'write' }] })
const real = globalThis.fetch
afterEach(() => { globalThis.fetch = real })

async function run(answer: () => Response): Promise<{ calls: number; lines: string[] }> {
  let calls = 0
  const lines: string[] = []
  globalThis.fetch = (async () => { calls += 1; return answer() }) as typeof fetch
  registerAgentProfile({ agent_url: 'http://agent/api', token: async () => 't', profile, log: (l) => lines.push(l) })
  await new Promise((r) => setTimeout(r, 20))
  return { calls, lines }
}

describe('registerAgentProfile', () => {
  it('registers once', async () => {
    const r = await run(() => new Response('{}', { status: 200 }))
    assert.equal(r.calls, 1)
    assert.match(r.lines[0]!, /agent profile registered \(1 read tools/)
  })

  it('an older bundle than the one registered (409 profile_older) is final: logged, not retried', async () => {
    const r = await run(() => new Response(JSON.stringify({ error: 'profile_older', stored: '2026-11-30.3', given: '2026-11-21.5' }), { status: 409 }))
    assert.equal(r.calls, 1)
    assert.match(r.lines[0]!, /not registered, a newer one is/)
  })
})
