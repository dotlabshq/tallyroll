// GET /app/api/search?q=: what the palette (components/palette.tsx) finds beyond its screens and
// commands: caris by customers-service's own text search, invoices by number, entries by their
// document number (source_ref). At most 8 of each, and nothing but names, ids, numbers, amounts and
// the address each one opens. With the books not open (decision 18) there are no entries to find.
//
// Without a session it answers 401 JSON, never the sign-in redirect the pages use: the palette
// calls it with fetch, and a redirect to an HTML page would be read as a broken answer.

import { invoiceNo } from '@tallyroll/flows'
import { NextResponse, type NextRequest } from 'next/server'
import { requireCtx, SESSION_COOKIE, type Ctx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { entryHref } from '@/lib/flows'
import { moneyText } from '@/lib/cari-standing'
import { fold } from '@/components/green-commands'

export const dynamic = 'force-dynamic'

const MAX = 8

/** requireCtx's redirects (no session, no organization) are thrown as NEXT_REDIRECT errors. */
const isRedirect = (e: unknown) =>
  typeof e === 'object' && e !== null && typeof (e as { digest?: unknown }).digest === 'string' && (e as { digest: string }).digest.startsWith('NEXT_REDIRECT')

async function ctxOrNull(req: NextRequest): Promise<Ctx | null> {
  if (!req.cookies.get(SESSION_COOKIE)?.value) return null
  try {
    return await requireCtx()
  } catch (e) {
    if (isRedirect(e)) return null
    throw e
  }
}

const unauthorized = () => NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'cache-control': 'no-store' } })

export interface SearchResult {
  caris: Array<{ id: string; name: string }>
  invoices: Array<{ id: string; number: string; name: string | null; amount: string; href: string }>
  entries: Array<{ id: string; ref: string; amount: string; href: string }>
}

export async function GET(req: NextRequest) {
  const ctx = await ctxOrNull(req)
  if (!ctx) return unauthorized()

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80)
  const out: SearchResult = { caris: [], invoices: [], entries: [] }
  if (!q) return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } })

  // "Fatura 12", "#12", "12": an invoice number.
  const digits = q.replace(/^(fatura|fat\.?|no\.?|#)\s*/i, '')
  const wantInvoices = /^\d{1,9}$/.test(digits)
  const wantEntries = q.length >= 2

  const [caris, invoices, entries] = await Promise.all([
    ctx.customers.list({ q, limit: MAX }).catch(() => []),
    wantInvoices ? ctx.invoice.list({ limit: 500 }).catch(() => []) : Promise.resolve([]),
    wantEntries
      ? booksAreOpen(ctx).then((open) => (open ? ctx.ledger.entriesPage({ limit: 10000 }).then((r) => r.entries) : [])).catch(() => [])
      : Promise.resolve([]),
  ])

  out.caris = caris.slice(0, MAX).map((c) => ({ id: c.id, name: c.name }))

  out.invoices = invoices
    // By the printed number (a series' `BSF2026000000148` too): its start, or its counter's digits.
    .flatMap((i) => {
      const n = invoiceNo(i)
      return n && (n.startsWith(digits) || (i.number != null && String(i.number).startsWith(digits))) ? [{ i, n }] : []
    })
    .sort((a, b) => (a.n === digits ? -1 : b.n === digits ? 1 : (b.i.issued_at ?? 0) - (a.i.issued_at ?? 0)))
    .slice(0, MAX)
    .map(({ i, n }) => ({
      id: i.id,
      number: n,
      name: i.customer_name ?? null,
      amount: moneyText(i.total_cents, i.currency),
      href: `/invoices?status=${encodeURIComponent(i.status)}`,
    }))

  const fq = fold(q)
  out.entries = entries
    .filter((e) => e.source_ref && fold(e.source_ref).includes(fq))
    .reverse()
    .slice(0, MAX)
    .map((e) => ({ id: e.id, ref: e.source_ref, amount: moneyText(e.total, 'TRY'), href: entryHref(e.id) }))

  return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } })
}
