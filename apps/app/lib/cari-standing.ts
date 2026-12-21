// A cari's standing in one plain Turkish sentence, for the cari card (components/cari-card.tsx,
// app/api/cari/[id]/route.ts). Pure: no clients, no React, so it runs in node as it is.
//
// The sentence says who owes whom, how many invoices are open and how late the oldest is, in
// the founder's words ("Size 24,00 USD borçlu · 2 açık fatura · en eskisi 12 gün gecikti"). No
// accounting words: the account codes and the debit / credit balance are a separate small
// "muhasebe" line (`accountingLine`), shown at the bottom of the card only.
//
// Where the numbers come from (the route decides): with the books open, the cari's accounts'
// balance from the trial balance (debit-positive kuruş, plus the per-currency balances of a
// foreign-currency account); with them not open (decision 18), its open invoices only.

/** Money is integer minor units; this is the one line that turns it into text here. */
const nf = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const moneyText = (minor: number, currency: string): string =>
  `${nf.format(minor / 100)} ${currency.toUpperCase() === 'TRY' ? 'TL' : currency.toUpperCase()}`

export interface OpenInvoice {
  id: string
  /** As printed (`invoiceNo`). */
  number: string | null
  /** What is still owed on it, minor units of `currency`. */
  balance: number
  currency: string
  /** ISO dates (YYYY-MM-DD). */
  issued: string | null
  due: string | null
}

export interface StandingInput {
  /** Whether the cari is first of all someone who sells to us. */
  supplier: boolean
  /** Whether the organization keeps books (decision 18). */
  books: boolean
  /** Debit-positive balance over the cari's accounts, kuruş; null when unknown (no books, no accounts). */
  balance: number | null
  /** Per foreign currency, debit-positive minor units, over the same accounts. */
  currencyBalances?: Record<string, number>
  open: OpenInvoice[]
  /** ISO date of today, Europe/Istanbul. */
  today: string
}

/** One piece of the sentence. `late` pieces are drawn in amber, and always say "gecikti" in words. */
export interface Part {
  t: string
  late?: boolean
}

export interface Standing {
  parts: Part[]
  /** The sentence as plain text, for screen readers and the palette's sub-line. */
  text: string
  /** Who owes: 'them' (the cari owes us), 'us' (we owe the cari), or null (nothing open). */
  owes: 'them' | 'us' | null
  /** The amount behind `owes`, in TL kuruş, for the bar's length; 0 when nothing is open. */
  amountTl: number
}

const DAY = 86_400_000
/** Whole days from `a` to `b` (ISO dates); positive when b is later. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY)
}

/** "2026-12-08" → "08.12.2026". */
export const trDay = (iso: string): string => {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

/** A service timestamp (epoch seconds or ms) as an ISO date in Istanbul; null for none. */
export function isoDay(t: number | null | undefined): string | null {
  if (!t) return null
  const ms = t < 1e12 ? t * 1000 : t
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' })
}

/** Amounts per currency as "24,00 USD ve 1.000,00 TL"; zero currencies dropped. */
function amounts(per: Record<string, number>): string {
  return Object.entries(per)
    .filter(([, v]) => v !== 0)
    .map(([c, v]) => moneyText(Math.abs(v), c))
    .join(' ve ')
}

/** What is open on the cari's invoices, per currency. */
function openPerCurrency(open: OpenInvoice[]): Record<string, number> {
  const per: Record<string, number> = {}
  for (const i of open) if (i.balance > 0) per[i.currency] = (per[i.currency] ?? 0) + i.balance
  return per
}

/** The invoices' part of the sentence: how many are open, and the oldest one's lateness or due day. */
function invoiceParts(open: OpenInvoice[], today: string): Part[] {
  const owed = open.filter((i) => i.balance > 0)
  if (!owed.length) return []
  const parts: Part[] = [{ t: `${owed.length} açık fatura` }]
  let maxLate = 0
  let nextDue: string | null = null
  for (const i of owed) {
    if (!i.due) continue
    const late = daysBetween(i.due, today)
    if (late > maxLate) maxLate = late
    if (late <= 0 && (!nextDue || i.due < nextDue)) nextDue = i.due
  }
  if (maxLate > 0) parts.push({ t: `${owed.length > 1 ? 'en eskisi ' : ''}${maxLate} gün gecikti`, late: true })
  else if (nextDue) parts.push({ t: nextDue === today ? 'vadesi bugün' : `vadesi ${trDay(nextDue)}` })
  return parts
}

/**
 * The sentence. With the books open the balance decides who owes whom; a foreign-currency
 * account says it in its own currency. With them not open only a customer's open invoices are
 * known; a supplier's debts are not kept anywhere then, and the sentence says so plainly.
 */
export function standing(s: StandingInput): Standing {
  const fx = Object.fromEntries(Object.entries(s.currencyBalances ?? {}).filter(([, v]) => v !== 0))
  const fxOnly = Object.keys(fx).length > 0
  const done = (parts: Part[], owes: Standing['owes'], amountTl: number): Standing => ({
    parts,
    text: parts.map((p) => p.t).join(' · '),
    owes,
    amountTl: Math.abs(amountTl),
  })

  if (s.books && s.balance !== null) {
    const b = s.balance
    if (Math.abs(b) < 1 && !fxOnly) return done([{ t: 'Hesap kapalı' }], null, 0)
    // The amount as the cari's own currency says it: USD for a USD account, else TL.
    const said = fxOnly ? amounts(fx) : moneyText(Math.abs(b), 'TRY')
    const sign = fxOnly ? Math.sign(Object.values(fx).reduce((x, y) => x + y, 0)) || Math.sign(b) : Math.sign(b)
    if (sign > 0) {
      // Debit: the cari owes us. For a supplier that is money paid ahead of its invoice.
      if (s.supplier) return done([{ t: `${said} fazla ödediniz` }], 'them', b)
      return done([{ t: `Size ${said} borçlu` }, ...invoiceParts(s.open, s.today)], 'them', b)
    }
    // Credit: we owe the cari. For a customer that is money that came before its invoice.
    if (!s.supplier) return done([{ t: `${said} ödemesi var, faturası yok` }], 'us', b)
    return done([{ t: `Siz ${said} borçlusunuz` }], 'us', b)
  }

  if (s.supplier) return done([{ t: 'Tedarikçi borçları ayrıca tutulmuyor' }], null, 0)
  const per = openPerCurrency(s.open)
  if (!Object.keys(per).length) return done([{ t: 'Hesap kapalı' }], null, 0)
  // No books: the bar's length is only a rough size, so the currencies are summed as they are.
  const rough = Object.values(per).reduce((x, y) => x + y, 0)
  return done([{ t: `Size ${amounts(per)} borçlu` }, ...invoiceParts(s.open, s.today)], 'them', rough)
}

/**
 * The two-sided bar's halves, 0..100 each: left is what the cari owes us, right what we owe it.
 * A square-root scale up to `cap` TL kuruş (default 100.000 TL), so 1.000 TL still shows and a
 * large balance does not flatten every other one.
 */
export function barWidths(st: Pick<Standing, 'owes' | 'amountTl'>, cap = 10_000_000): { left: number; right: number } {
  if (!st.owes || st.amountTl <= 0) return { left: 0, right: 0 }
  const w = Math.min(100, Math.max(4, Math.sqrt(st.amountTl / cap) * 100))
  const r = Math.round(w * 10) / 10
  return st.owes === 'them' ? { left: r, right: 0 } : { left: 0, right: r }
}

/**
 * The small "muhasebe" line: the cari's account codes and its balance as the accountant reads it
 * ("120.01.007 · Borç bakiye 1.234,56 TL"). Null with no accounts.
 */
export function accountingLine(codes: string[], balance: number | null, currencyBalances?: Record<string, number>): string | null {
  if (!codes.length) return null
  const fx = Object.entries(currencyBalances ?? {})
    .filter(([, v]) => v !== 0)
    .map(([c, v]) => moneyText(Math.abs(v), c))
  const side =
    balance === null
      ? 'bakiye okunamadı'
      : Math.abs(balance) < 1
        ? 'bakiye yok'
        : `${balance > 0 ? 'Borç' : 'Alacak'} bakiye ${moneyText(Math.abs(balance), 'TRY')}${fx.length ? ` (${fx.join(', ')})` : ''}`
  return `${codes.join(', ')} · ${side}`
}

/** How an open invoice reads in the card's list: "12 gün gecikti (vade 08.11.2026)" / "açık · vade …". */
export function invoiceNote(i: OpenInvoice, today: string): Part {
  if (i.due) {
    const late = daysBetween(i.due, today)
    if (late > 0) return { t: `${late} gün gecikti (vade ${trDay(i.due)})`, late: true }
    return { t: late === 0 ? 'vadesi bugün' : `açık · vade ${trDay(i.due)}` }
  }
  return { t: 'açık' }
}

/** What GET /app/api/cari/<id> answers, and the cari card draws. */
export interface CariCardData {
  id: string
  name: string
  /** "Müşteri", "Tedarikçi", "Müşteri · Tedarikçi", … */
  kind: string
  supplier: boolean
  books: boolean
  parts: Part[]
  text: string
  bar: { left: number; right: number }
  /** Open invoices, oldest first. */
  open: Array<{ id: string; label: string; date: string; amount: string; note: Part }>
  /** The last three movements, newest first. */
  moves: Array<{ date: string; text: string; amount: string }>
  /** The small accounting line, or null (no books, no accounts). */
  acc: string | null
  /** Whether the cari has accounts in the chart (the statement needs them). */
  hasAccounts: boolean
}
