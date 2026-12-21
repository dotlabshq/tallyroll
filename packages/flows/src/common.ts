// Checks and entry building shared by the planners.

import { findAccount, firstPostableUnder, nextSubAccount, customerAccount } from './chart.ts'
import type { RulePack } from './pack.ts'
import { fitFunctional, parseRate } from './money.ts'
import type { AccountToOpen, ChartAccount, CustomerLike, JournalLine, Problem, ProblemCode } from './types.ts'

export class Problems {
  readonly list: Problem[] = []
  block(code: ProblemCode, message: string, extra: Omit<Problem, 'code' | 'message' | 'blocking'> = {}): void {
    this.list.push({ code, message, blocking: true, ...extra })
  }
  warn(code: ProblemCode, message: string, extra: Omit<Problem, 'code' | 'message' | 'blocking'> = {}): void {
    this.list.push({ code, message, blocking: false, ...extra })
  }
  get blocked(): boolean {
    return this.list.some((p) => p.blocking)
  }
}

export const isCurrencyCode = (c: unknown): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c)

/**
 * The rate a document in `currency` is booked at: null for the functional currency, the parsed
 * rate otherwise. A missing or malformed rate is a blocking problem (`undefined` comes back).
 */
export function resolveRate(p: Problems, currency: string, functional: string, rate: string | undefined): string | null | undefined {
  if (!isCurrencyCode(currency)) {
    p.block('bad_currency', `"${currency}" is not a currency code (three capital letters)`)
    return undefined
  }
  if (!isCurrencyCode(functional)) {
    p.block('bad_currency', `"${functional}" is not a functional currency code`)
    return undefined
  }
  if (currency === functional) {
    if (rate !== undefined) p.warn('rate_ignored', `a ${currency} amount needs no rate; ${rate} is ignored`)
    return null
  }
  if (rate === undefined || rate === '') {
    p.block('rate_required', `an amount in ${currency} needs the ${functional} rate it is booked at`)
    return undefined
  }
  const r = parseRate(rate)
  if (!r) p.block('bad_rate', `"${rate}" is not a rate (a decimal with a point, at most 8 decimals, above zero)`)
  return r ?? undefined
}

/**
 * The rate when the books are not open: nothing is booked, so none is needed; only the currency
 * code is checked (null back, or `undefined` with a blocking problem).
 */
export function currencyOnly(p: Problems, currency: string): null | undefined {
  if (isCurrencyCode(currency)) return null
  p.block('bad_currency', `"${currency}" is not a currency code (three capital letters)`)
  return undefined
}

/** Why `books_off` is raised; the rest of the message says what it means for the document. */
export const BOOKS_OFF = 'the books are not open (the chart of accounts is empty)'

export interface AccountCheck {
  /** What the account is for, in the message ("revenue account", "cash account"). */
  role: string
  /** A kind test from the pack, and the code to report when it fails. */
  kind?: (code: string) => boolean
  kindCode?: ProblemCode
  /** The currency of the line that will be posted to it. */
  currency: string
  line?: number
}

/** Is the account in the chart, postable, of the right kind and able to take the currency. */
export function checkAccount(p: Problems, chart: ChartAccount[], code: string, c: AccountCheck): boolean {
  const extra = { account: code, ...(c.line !== undefined ? { line: c.line } : {}) }
  const a = findAccount(chart, code)
  if (!a) {
    p.block('account_unknown', `${c.role} ${code} is not in the chart`, extra)
    return false
  }
  if (a.postable === false) {
    p.block('account_not_postable', `${c.role} ${code} is a total, not an account that can be posted to`, extra)
    return false
  }
  if (c.kind && !c.kind(code)) {
    p.block(c.kindCode ?? 'account_wrong_kind', `${code} cannot be used as the ${c.role}`, extra)
    return false
  }
  if (a.currency && a.currency !== c.currency) {
    p.block('account_currency_mismatch', `${c.role} ${code} is kept in ${a.currency}, the amount is in ${c.currency}: use an account kept in ${c.currency} or in any currency (Hesap planı can open one under the same group; a currency cannot be removed from an account)`, extra)
    return false
  }
  return true
}

export type PartyRole = 'receivable' | 'advances' | 'payable' | 'advances paid'

const WILL_OPEN: Record<PartyRole, ProblemCode> = {
  receivable: 'receivable_will_open',
  advances: 'advances_will_open',
  payable: 'payable_will_open',
  'advances paid': 'supplier_advances_will_open',
}

/**
 * The customer's (or supplier's) account under a root: the linked one, checked; or, when none is
 * linked, the next free sub-account, to be opened and linked by the runner (a warning, not a
 * guess: the account is new and named after the party).
 */
export function partyAccount(
  p: Problems,
  chart: ChartAccount[],
  customer: CustomerLike,
  root: string,
  role: PartyRole,
  currency: string,
  open: AccountToOpen[],
): string {
  const linked = customerAccount(customer, root)
  if (linked) {
    checkAccount(p, chart, linked, { role: `${customer.name}'s ${role} account`, currency })
    return linked
  }
  const code = nextSubAccount(chart, root)
  open.push({ code, name: customer.name, link_to_customer: true })
  p.warn(WILL_OPEN[role], `${customer.name} has no ${role} account under ${root}; ${code} will be opened and linked`, { account: code })
  return code
}

/** A record used as a supplier should say so; a warning only, customers-service's roles are the person's. */
export function checkSupplierRole(p: Problems, supplier: CustomerLike): void {
  if (supplier.roles && !supplier.roles.includes('supplier')) {
    p.warn('not_a_supplier', `${supplier.name} is not marked as a supplier (roles: ${supplier.roles.join(', ') || 'none'})`)
  }
}

/** A line of a foreign document: the functional value in debit or credit, and the three ADR 0002 fields. */
export function line(account: string, side: 'debit' | 'credit', functional: number, foreign: { currency: string; amount: number; rate: string } | null, memo?: string): JournalLine {
  return {
    account,
    debit: side === 'debit' ? functional : 0,
    credit: side === 'credit' ? functional : 0,
    ...(memo ? { memo } : {}),
    ...(foreign ? { currency: foreign.currency, amount: foreign.amount, rate: foreign.rate } : {}),
  }
}

/**
 * A sale's lines: the receivable debited for the gross, each revenue account credited for its
 * net, each VAT account for its VAT. Zero amounts are left out (ledger-service refuses a foreign
 * line with no amount). In a foreign currency every line carries currency, amount and rate, the
 * credits are converted on their own and the receivable is their sum, so the functional side
 * balances to the minor unit; the rounding remainder (at most a unit or so) is on the receivable
 * line, see `fitFunctional`.
 */
export function saleLines(args: {
  receivable: string
  revenue: Map<string, number>
  vat: Map<string, number>
  currency: string
  rate: string | null
}): { lines: JournalLine[]; functionalGross: number } {
  const credits = [...sorted(args.revenue), ...sorted(args.vat)].filter(([, amount]) => amount > 0)
  const gross = credits.reduce((s, [, a]) => s + a, 0)
  if (gross === 0) return { lines: [], functionalGross: 0 }
  if (args.rate === null) {
    return {
      lines: [line(args.receivable, 'debit', gross, null), ...credits.map(([acc, a]) => line(acc, 'credit', a, null))],
      functionalGross: gross,
    }
  }
  const rate = args.rate
  const fx = (amount: number) => ({ currency: args.currency, amount, rate })
  const fitted = fitFunctional(credits.map(([, a]) => a), rate)
  return {
    lines: [
      line(args.receivable, 'debit', fitted.total, fx(gross)),
      ...credits.map(([acc, a], i) => line(acc, 'credit', fitted.parts[i]!, fx(a))),
    ],
    functionalGross: fitted.total,
  }
}

/**
 * The line of a realized exchange difference, or null when there is none. `gain` in functional
 * minor units: above zero a gain (credited to the pack's FX gain account), below zero a loss
 * (debited to its FX loss account). A missing account is a blocking `fx_account_missing` (the line
 * then sits on the root, so a blocked plan still shows a balanced entry); from one whole unit up a
 * non-blocking `fx_difference` says that a kur farkı invoice may be due.
 */
export function exchangeLine(p: Problems, pack: RulePack, chart: ChartAccount[], functional: string, gain: number): JournalLine | null {
  if (gain === 0) return null
  const isGain = gain > 0
  const root = isGain ? pack.fxGainRoot : pack.fxLossRoot
  const acc = firstPostableUnder(chart, root)
  if (!acc) p.block('fx_account_missing', `an exchange ${isGain ? 'gain' : 'loss'} of ${Math.abs(gain)} needs a postable account under ${root}`, { account: root })
  else checkAccount(p, chart, acc.code, { role: `exchange ${isGain ? 'gain' : 'loss'} account`, currency: functional })
  if (Math.abs(gain) >= 100)
    p.warn('fx_difference', `an exchange ${isGain ? 'gain' : 'loss'} of ${plainAmount(Math.abs(gain), functional)}; a kur farkı invoice may be due`, { account: acc?.code ?? root })
  return line(acc?.code ?? root, isGain ? 'credit' : 'debit', Math.abs(gain), null)
}

export const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

export const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v)

/** "1.250,00 USD" is the screen's business; the books' to-do text gets a plain "1250.00 USD". */
export const plainAmount = (minor: number, currency: string) => `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')} ${currency}`
