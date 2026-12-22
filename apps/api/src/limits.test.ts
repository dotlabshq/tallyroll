// Every tool the server offers, shared ones included, behind @baseworks/mcp's input limits: an
// oversized call is refused before a tool's schema reads it, and a full-size real call is not.

import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { describe, it } from 'node:test'
import { jwks, loadSigningKey, mint } from '@baseworks/auth/identity'
import { mcpServer } from '@baseworks/mcp'
import { abc, chart, fakes } from '@tallyroll/flows/testing'
import { Hono } from 'hono'
import { tallyrollToolList } from './mcp.ts'

const RESOURCE = 'https://tallyroll.test/v1/mcp'
const ISSUER = 'https://auth.test/v1/auth'

async function server() {
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  const key = await loadSigningKey(pem)
  const f = fakes({ chart, customers: [abc], products: [] })
  const imported: number[] = []
  const importStatement = async (i: { movements: unknown[] }) => {
    imported.push(i.movements.length)
    return { imported: i.movements.length }
  }
  const clients = { ...f.clients, ledger: new Proxy(f.clients.ledger, { get: (t, k) => (k === 'importStatement' ? importStatement : Reflect.get(t, k)) }) }
  const mcp = mcpServer({
    resource: RESOURCE, issuer: ISSUER, auth_url: 'http://auth.internal/api', service_token: async () => 'svc', jwks: jwks(key),
    tools: tallyrollToolList(),
    clients: () => clients as never,
    fetch: (async (_url: unknown, init?: RequestInit) => {
      const subject = new URLSearchParams(String(init?.body ?? '')).get('subject_token') ?? ''
      return new Response(JSON.stringify({ access_token: subject, token_type: 'Bearer', expires_in: 300 }), { status: 200 })
    }) as typeof fetch,
  })
  const app = new Hono()
  mcp.mount(app, { path: '/v1/mcp' })
  const token = await mint(key, {
    sub: 'agent-1', type: 'assistant', kind: 'agent', via: 'oauth', actor: 'agent:test@ada', on_behalf_of: 'user:u1',
    credential_id: 'grant-1', access: ['read', 'write'], client_id: 'https://client.test', client: 'mcp',
  } as never, { issuer: ISSUER, audience: RESOURCE, expires_in_seconds: 300 })
  const call = async (name: string, args: unknown) => {
    const res = await app.fetch(new Request(RESOURCE, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }))
    return { status: res.status, text: await res.text() }
  }
  return { call, imported, f }
}

const many = (n: number) => Array.from({ length: n }, () => 1)

describe('input limits', () => {
  it('an oversized array is refused with a short answer, on our own tools and the shared ones', async () => {
    const { call, f } = await server()
    for (const [name, args] of [
      ['tallyroll_plan_sale', { customer: abc.id, lines: many(20_000), price_includes_vat: false, currency: 'TRY', date: '2026-11-20' }],
      ['ledger_post_entry', { description: 'x', lines: many(20_000) }],
      ['invoice_list', { status: many(20_000) }],
    ] as const) {
      const r = await call(name, args)
      assert.ok(r.text.length < 5_000, `${name}: ${r.text.length} bytes answered`)
      assert.match(r.text, /too|limit|at most/i, name)
    }
    assert.deepEqual(f.writes, [])
  })

  it('a body past the limit is refused with 413', async () => {
    const { call } = await server()
    assert.equal((await call('tallyroll_plan_sale', { lines: many(480_000) })).status, 413)
  })

  it('a statement of 1000 movements goes through', async () => {
    const { call, imported } = await server()
    const movements = Array.from({ length: 1000 }, (_, i) => ({ date: '2026-11-20', description: `EFT GELEN 000${i} LODOS MEDYA REKLAM HIZMETLERI LTD STI FATURA ODEMESI`, amount: 125_000 + i, ref: `2026112000${i}` }))
    const r = await call('ledger_import_statement', { account: '102.01.001', statement_ref: '2026-11', movements })
    assert.equal(r.status, 200, r.text.slice(0, 300))
    assert.deepEqual(imported, [1000], r.text.slice(0, 500))
  })
})
