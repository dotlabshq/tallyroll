import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineExtension } from '@baseworks/extensions'
import type { McpTool, ToolContext } from '@baseworks/mcp'
import { guardTools, loadTallyrollExtensions, writeOperations, type TallyrollExtensionServices } from './extensions.ts'

const ran: string[] = []
const tool = (name: string, access: 'read' | 'write'): McpTool => ({
  name,
  title: name,
  description: name,
  input: {} as McpTool['input'],
  access,
  run: async () => {
    ran.push(name)
    return { ok: name }
  },
})
const TOOLS = [tool('ledger_post_entry', 'write'), tool('ledger_trial_balance', 'read'), tool('tallyroll_record_sale', 'write')]

const ctx = (org_id: string | undefined): ToolContext =>
  ({
    realm_token: 't',
    principal: { kind: 'agent', id: 'a1', actor: 'agent:claude@p', via: 'oauth' },
    access: ['read', 'write'],
    org_id,
    client_id: 'c',
    credential_id: 'g',
    session_id: undefined,
    as: async () => {
      throw new Error('no')
    },
    request_id: 'r1',
    clients: {},
  }) as unknown as ToolContext

const limit = defineExtension<TallyrollExtensionServices>({
  name: 'billing',
  version: '0.0.1',
  description: 'test limit',
  api_version: 1,
  setup(host) {
    host.before('ledger_post_entry', async (c) => {
      if (c.org.id === 'org_full') throw host.refuse('limit_reached', 'Free plan: 100 entries a month', { status: 402 })
    })
  },
})

test('the operations are the write tools', () => {
  assert.deepEqual(writeOperations(TOOLS), ['ledger_post_entry', 'tallyroll_record_sale'])
})

test('no extension: the tools are returned unchanged', async () => {
  const ext = await loadTallyrollExtensions(TOOLS)
  assert.equal(guardTools(TOOLS, ext), TOOLS)
})

test('an extension can refuse a write tool with its code and status', async () => {
  const ext = await loadTallyrollExtensions(TOOLS, { extensions: [limit] })
  const [post, read, sale] = guardTools(TOOLS, ext)
  ran.length = 0
  await assert.rejects(post!.run(ctx('org_full'), {}), (e: { code: string; status: number; message: string }) =>
    e.code === 'limit_reached' && e.status === 402 && /100 entries/.test(e.message))
  assert.deepEqual(ran, [], 'nothing ran after the refusal')
  assert.deepEqual(await post!.run(ctx('org_ok'), {}), { ok: 'ledger_post_entry' })
  assert.deepEqual(await read!.run(ctx('org_full'), {}), { ok: 'ledger_trial_balance' }, 'reads are never guarded')
  assert.deepEqual(await sale!.run(ctx('org_full'), {}), { ok: 'tallyroll_record_sale' }, 'an unguarded write runs')
})

test('with an extension loaded, a write naming no organization is refused', async () => {
  const ext = await loadTallyrollExtensions(TOOLS, { extensions: [limit] })
  const [post] = guardTools(TOOLS, ext)
  await assert.rejects(post!.run(ctx(undefined), {}), (e: { code: string; status: number }) => e.code === 'organization_required' && e.status === 403)
})

test('an extension guarding an unknown tool stops the start', async () => {
  const wrong = defineExtension<TallyrollExtensionServices>({
    name: 'billing',
    version: '0.0.1',
    description: 'guards a renamed tool',
    api_version: 1,
    setup(host) {
      host.before('ledger_post', async () => {})
    },
  })
  await assert.rejects(loadTallyrollExtensions(TOOLS, { extensions: [wrong] }))
})

test('a required extension that is missing stops the start', async () => {
  await assert.rejects(loadTallyrollExtensions(TOOLS, { required: 'billing' }))
})
