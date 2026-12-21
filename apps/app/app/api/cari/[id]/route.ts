// GET /app/api/cari/<id>: what the cari card (components/cari-card.tsx) draws, computed from what
// exists today. The cari is customers-service's record. With the books open (decision 18): its
// accounts (`accountsOf`, under `metadata.books`) give its balance from the trial balance and its
// movements from the entries on those accounts, as Cariler and the statement do; with them not
// open, its open invoices and the invoices' own history are all there is. The sentence is
// lib/cari-standing.ts's; no accounting word reaches it, only the small "muhasebe" line.
//
// Without a session it answers 401 JSON (the card calls it with fetch), never a redirect.

import { invoiceNo } from '@tallyroll/flows'
import { NextResponse, type NextRequest } from 'next/server'
import { requireCtx, SESSION_COOKIE, type Ctx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'
import { accountsOf, under } from '@/lib/cari'
import { allEntries, type Entry } from '@/lib/paging'
import {
  accountingLine,
  barWidths,
  invoiceNote,
  isoDay,
  moneyText,
  standing,
  trDay,
  type CariCardData,
  type OpenInvoice,
} from '@/lib/cari-standing'

export const dynamic = 'force-dynamic'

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

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })

const ROLE: Record<string, string> = { customer: 'Müşteri', supplier: 'Tedarikçi', employee: 'Çalışan', partner: 'İş ortağı' }
const signed = (v: number, currency: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${moneyText(Math.abs(v), currency)}`

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await ctxOrNull(req)
  if (!ctx) return json({ error: 'unauthorized' }, 401)
  const { id } = await params
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return json({ error: 'not_found' }, 404)

  const [c, books] = await Promise.all([ctx.customers.get(id).catch(() => null), booksAreOpen(ctx)])
  if (!c) return json({ error: 'not_found' }, 404)

  const supplier = c.roles.includes('supplier') && !c.roles.includes('customer')
  const today = isoDay(Date.now())!
  const codes = books ? accountsOf(c) : []

  const [invoices, tb, entryLists] = await Promise.all([
    ctx.invoice.list({ limit: 500 }).catch(() => []),
    codes.length ? ctx.ledger.trialBalance().catch(() => null) : Promise.resolve(null),
    codes.length ? Promise.all(codes.map((code) => allEntries(ctx.ledger, { account: code }).catch(() => [] as Entry[]))) : Promise.resolve([] as Entry[][]),
  ])

  const mine = invoices.filter((i) => i.customer_id === c.id)
  const open: OpenInvoice[] = mine
    .filter((i) => i.status === 'finalized' && i.balance_cents > 0)
    .map((i) => ({ id: i.id, number: invoiceNo(i), balance: i.balance_cents, currency: i.currency, issued: isoDay(i.issued_at), due: isoDay(i.due_at) }))
    .sort((a, b) => (a.issued ?? '').localeCompare(b.issued ?? ''))

  // The balance over the cari's accounts, and per foreign currency where an account holds one.
  let balance: number | null = null
  const fx: Record<string, number> = {}
  if (codes.length && tb) {
    balance = 0
    for (const r of tb.rows) {
      if (!codes.some((l) => under(r.code, l))) continue
      balance += r.debit_balance - r.credit_balance
      for (const [cur, v] of Object.entries(r.currency_balances ?? {})) fx[cur] = (fx[cur] ?? 0) + v
    }
  }

  const st = standing({ supplier, books: books && codes.length > 0 && tb !== null, balance, currencyBalances: fx, open, today })

  // The last three movements: entries on the cari's accounts, or (no books) the invoices' history.
  let moves: CariCardData['moves'] = []
  if (codes.length) {
    const byId = new Map<string, Entry>()
    for (const e of entryLists.flat()) byId.set(e.id, e)
    const owedSign = supplier ? -1 : 1
    moves = [...byId.values()]
      .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.created_at - a.created_at))
      .slice(0, 3)
      .map((e) => {
        let v = 0
        for (const l of e.lines) if (codes.some((code) => under(l.account, code))) v += (l.debit ?? 0) - (l.credit ?? 0)
        return { date: trDay(e.date), text: e.description || e.payee || e.source_ref || 'Fiş', amount: signed(v * owedSign, 'TRY') }
      })
  } else {
    const events: Array<{ at: string; text: string; amount: string }> = []
    for (const i of mine) {
      if (i.status === 'draft' || i.status === 'void') continue
      const no = invoiceNo(i) ? `Fatura ${invoiceNo(i)}` : 'Fatura'
      const issued = isoDay(i.issued_at)
      if (issued) events.push({ at: issued, text: `${no} kesildi`, amount: signed(i.total_cents, i.currency) })
      // The invoice says how much was paid, not when; a paid invoice's last change is the payment.
      if (i.amount_paid_cents > 0) {
        const at = (i.status === 'paid' ? isoDay(i.updated_at) : null) ?? issued
        if (at) events.push({ at, text: `${no} için ödeme`, amount: signed(-i.amount_paid_cents, i.currency) })
      }
    }
    moves = events
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 3)
      .map((e) => ({ date: trDay(e.at), text: e.text, amount: e.amount }))
  }

  const body: CariCardData = {
    id: c.id,
    name: c.name,
    kind: c.roles.map((r) => ROLE[r] ?? r).join(' · ') || 'Cari',
    supplier,
    books,
    parts: st.parts,
    text: st.text,
    bar: barWidths(st),
    open: open.map((i) => ({
      id: i.id,
      label: i.number ? `Fatura ${i.number}` : 'Fatura',
      date: i.issued ? trDay(i.issued) : '',
      amount: moneyText(i.balance, i.currency),
      note: invoiceNote(i, today),
    })),
    moves,
    acc: books ? accountingLine(codes, balance, fx) : null,
    hasAccounts: codes.length > 0,
  }
  return json(body)
}
