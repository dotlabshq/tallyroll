// Starts tallyroll's api: the MCP endpoint at /v1/mcp (OAuth through the realm) and /healthz.
//
//   PORT                 default 4932
//   HOST                 default 127.0.0.1
//   MCP_PUBLIC_URL       required: https://<host>/v1/mcp, the token audience, exactly
//   AUTH_ISSUER          required: the realm's issuer (the browser's origin)
//   AUTH_URL             required: auth-service's API mount, e.g. http://127.0.0.1:3903/api
//   LEDGER_SERVICE_URL   required: ledger-service's API mount, e.g. http://127.0.0.1:3914/api
//   CUSTOMERS_SERVICE_URL, CATALOG_SERVICE_URL, INVOICE_SERVICE_URL, PAY_SERVICE_URL,
//   BILLING_SERVICE_URL  required: the shared services' API mounts (their /api)
//   TALLYROLL_API_CLIENT_ID      default tallyroll-api: this api's client at auth-service
//   TALLYROLL_API_CLIENT_SECRET  required: its secret (AUTH_SERVICE_CLIENTS on auth)
//   AGENT_SERVICE_URL    optional: agent-service's API mount, e.g. http://127.0.0.1:3915/api.
//                        Set: this api registers tallyroll's agent profile there at boot.
//   APP_EXTENSIONS       optional: extension modules to load (./extensions.ts). Default: none.
//   APP_EXTENSIONS_REQUIRED  optional: extension names the api does not start without.

import { serve } from '@hono/node-server'
import { serviceToken } from '@baseworks/auth/service-token'
import { Hono } from 'hono'
import { agentProfile, registerAgentProfile } from './agent-profile.ts'
import { guardTools, loadTallyrollExtensions } from './extensions.ts'
import { tallyrollMcp, tallyrollToolList, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './mcp.ts'

const env = process.env
const need = (name: string): string => {
  const v = env[name]
  if (!v) throw new Error(`${name} is required`)
  return v.replace(/\/+$/, '')
}

/** A service's API mount: Flect's `calls` gives the bare address, every baseworks service serves under /api. */
const mount = (name: string): string => {
  const u = need(name)
  try {
    const p = new URL(u).pathname
    return p === '' || p === '/' ? `${u}/api` : u
  } catch {
    return u
  }
}

const port = Number(env['PORT'] ?? 4932)
const host = env['HOST'] ?? '127.0.0.1'
const auth_url = need('AUTH_URL')

const service_token = serviceToken({
  auth_url,
  client_id: env['TALLYROLL_API_CLIENT_ID'] ?? 'tallyroll-api',
  client_secret: need('TALLYROLL_API_CLIENT_SECRET'),
})

const tools = tallyrollToolList()
const extensions = await loadTallyrollExtensions(tools, {
  modules: env['APP_EXTENSIONS'],
  required: env['APP_EXTENSIONS_REQUIRED'],
  log: console,
})

const mcp = tallyrollMcp({
  resource: need('MCP_PUBLIC_URL'),
  issuer: need('AUTH_ISSUER'),
  auth_url,
  ledger_url: mount('LEDGER_SERVICE_URL'),
  customers_url: mount('CUSTOMERS_SERVICE_URL'),
  catalog_url: mount('CATALOG_SERVICE_URL'),
  invoice_url: mount('INVOICE_SERVICE_URL'),
  pay_url: mount('PAY_SERVICE_URL'),
  billing_url: mount('BILLING_SERVICE_URL'),
  service_token,
}, guardTools(tools, extensions))

const app = new Hono()
app.get('/healthz', (c) => c.json({ ok: true, service: 'tallyroll-api', version: MCP_SERVER_VERSION }))
mcp.mount(app, { path: '/v1/mcp' })

serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log(`tallyroll-api on http://${host}:${port}  MCP ${mcp.resource}  (${mcp.tools.length} tools)`)
  for (const x of extensions.list()) console.log(`extension ${x.name} ${x.version}: guards ${x.before.map((b) => b.operation).join(', ') || 'nothing'}`)
  // The Asistan's real agent: tell agent-service what a tallyroll session opens with.
  if (env['AGENT_SERVICE_URL'])
    registerAgentProfile({
      agent_url: mount('AGENT_SERVICE_URL'),
      token: service_token,
      profile: agentProfile({ server: MCP_SERVER_NAME, mcp_url: mcp.resource, tools: mcp.tools }),
    })
})
