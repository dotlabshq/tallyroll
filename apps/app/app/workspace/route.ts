// /app/workspace?org=<id|slug>: opens that organization's books (a cookie, a preference only:
// ledger-service checks membership on every call) and goes to the books. org-service's pages
// come back here after creating or choosing an organization.

import { NextResponse, type NextRequest } from 'next/server'
import { ORG_COOKIE } from '@/lib/server'

export function GET(req: NextRequest) {
  const org = req.nextUrl.searchParams.get('org') ?? req.nextUrl.searchParams.get('ref')
  const origin = process.env['PUBLIC_ORIGIN']?.replace(/\/+$/, '') ?? req.nextUrl.origin
  const res = NextResponse.redirect(`${origin}/app`)
  if (org && /^[A-Za-z0-9_-]{1,64}$/.test(org)) {
    res.cookies.set(ORG_COOKIE, org, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 })
  }
  return res
}
