// Starts the person's connect of the Asistan to tallyroll (their consent at auth-service) and sends
// them there. The panel's setup does this as its third step; this address does the same from a
// plain link (the "Ajan bağla" page, a reminder when the grant needs renewing). It only begins the
// person's own consent screen: nothing is granted until they approve it there.

import { NextResponse, type NextRequest } from 'next/server'
import { requireCtx } from '@/lib/server'
import { agentConnect } from '@/lib/agent/service'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const ctx = await requireCtx('/app/agent/connect')
  const origin = (process.env.PUBLIC_ORIGIN ?? req.nextUrl.origin).replace(/\/+$/, '')
  const r = await agentConnect(ctx, `${origin}/app`)
  if (!r.ok) return NextResponse.redirect(`${origin}/app?agent_connect=error&reason=${encodeURIComponent(r.code)}`)
  const res = NextResponse.redirect(r.data.authorize_url)
  if (r.cookie) res.cookies.set(r.cookie.name, r.cookie.value, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: r.cookie.maxAge })
  return res
}
