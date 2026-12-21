// Server-only: who is signed in, which organization's books are open, and a ledger client for
// them. The session is auth-service's (cookie `oidc_session`, HttpOnly, signed by auth); the app
// only forwards that cookie to auth's /api/session and /api/token (quillpath's pattern). The
// access token stays on the server and is sent to org-service and ledger-service only.
//
//   AUTH_SERVICE_URL     auth-service itself, e.g. http://127.0.0.1:3903
//   ORG_SERVICE_URL      org-service itself, e.g. http://127.0.0.1:3906
//   LEDGER_SERVICE_URL   ledger-service's API mount, e.g. http://127.0.0.1:3914/api
//   CUSTOMERS_SERVICE_URL, CATALOG_SERVICE_URL, INVOICE_SERVICE_URL, PAY_SERVICE_URL,
//   BILLING_SERVICE_URL  the shared services' API mounts (their /api). A bare service address
//                        (what Flect's `calls` gives: http://ledger…:3000) gets /api added.
//   PUBLIC_ORIGIN        the gateway's origin the browser uses, e.g. http://localhost:4931

import { cookies, headers } from 'next/headers'
import { apiMount } from './api-mount'
import { redirect } from 'next/navigation'
import { createLedgerClient, type LedgerClient } from '@baseworks/ledger/client'
import { createCustomersClient, type CustomersClient } from '@baseworks/customers'
import { createCatalogClient, type CatalogClient } from '@baseworks/catalog'
import { createInvoiceClient, type InvoiceClient } from '@baseworks/invoice'
import { createPayClient, type PayClient } from '@baseworks/pay'
import { createBillingClient, type BillingClient } from '@baseworks/billing'

export const SESSION_COOKIE = 'oidc_session'
/** The open organization: a preference, not a right. ledger-service checks membership every call. */
export const ORG_COOKIE = 'gb_org'

const trim = (u: string) => u.replace(/\/+$/, '')
function need(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is required`)
  return trim(v)
}

export interface Session {
  subject: string
  email: string
  name: string
  user_id?: string
}

export interface Org {
  id: string
  slug: string
  name: string
  role: string
}

export interface Ctx {
  session: Session
  token: string
  org: Org
  orgs: Org[]
  ledger: LedgerClient
  /** The shared services, each with the person's token for the open organization. */
  customers: CustomersClient
  catalog: CatalogClient
  invoice: InvoiceClient
  pay: PayClient
  billing: BillingClient
}

async function authGet<T>(path: string, cookie: string): Promise<T | null> {
  const r = await fetch(`${need('AUTH_SERVICE_URL')}/api${path}`, {
    headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    cache: 'no-store',
  })
  if (r.status === 401) return null
  if (!r.ok) throw new Error(`auth ${path}: HTTP ${r.status}`)
  return (await r.json()) as T
}

async function listOrgs(token: string): Promise<Org[] | null> {
  const r = await fetch(`${need('ORG_SERVICE_URL')}/api/orgs`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  if (r.status === 401) return null
  if (!r.ok) throw new Error(`org /orgs: HTTP ${r.status}`)
  const body = (await r.json()) as { orgs: Array<Partial<Org> & { id: string }> }
  return body.orgs.map((o) => ({
    id: o.id,
    slug: o.slug ?? o.id,
    name: o.name ?? o.slug ?? o.id,
    role: o.role ?? '',
  }))
}

/** An absolute URL on the gateway's origin, for redirects outside the app's basePath. */
export async function outside(path: string): Promise<string> {
  const pub = process.env['PUBLIC_ORIGIN']
  if (pub) return new URL(path, trim(pub)).toString()
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost'
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http'
  return new URL(path, `${proto}://${host}`).toString()
}

/**
 * The signed-in person, a fresh access token and the open organization, or a redirect: to
 * auth's sign-in page, or to org-service's page that creates an organization.
 */
export async function requireCtx(returnTo = '/app'): Promise<Ctx> {
  const jar = await cookies()
  const cookie = jar.get(SESSION_COOKIE)?.value
  const signin = async () =>
    redirect(await outside(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`))
  if (!cookie) return signin()

  const s = await authGet<{ is_authenticated: boolean } & Session>('/session', cookie)
  if (!s?.is_authenticated) return signin()
  const t = await authGet<{ token: string }>('/token', cookie)
  if (!t) return signin()

  const orgs = await listOrgs(t.token)
  if (!orgs) return signin()
  if (orgs.length === 0)
    redirect(await outside(`/org/choose?returnTo=${encodeURIComponent('/app/workspace')}`))

  const want = jar.get(ORG_COOKIE)?.value
  const org = orgs.find((o) => o.id === want || o.slug === want) ?? orgs[0]!
  const opts = (env: string) => ({ base_url: apiMount(need(env)), token: t.token, org_id: org.id })
  const ledger = createLedgerClient(opts('LEDGER_SERVICE_URL'))
  return {
    session: { subject: s.subject, email: s.email, name: s.name, ...(s.user_id ? { user_id: s.user_id } : {}) },
    token: t.token,
    org,
    orgs,
    ledger,
    customers: createCustomersClient(opts('CUSTOMERS_SERVICE_URL')),
    catalog: createCatalogClient(opts('CATALOG_SERVICE_URL')),
    invoice: createInvoiceClient(opts('INVOICE_SERVICE_URL')),
    pay: createPayClient(opts('PAY_SERVICE_URL')),
    billing: createBillingClient(opts('BILLING_SERVICE_URL')),
  }
}

/** The public MCP URL people give their agent. */
export function mcpUrl(): string {
  const pub = process.env['PUBLIC_ORIGIN'] ?? 'http://localhost:4931'
  return `${trim(pub)}/v1/mcp`
}
