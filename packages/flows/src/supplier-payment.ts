// Money paid to a supplier, and its entry. pay-service is for money received; a supplier payment
// is an entry only, keyed by the caller's idempotency key.

import { customerAccount, isDate, under } from './chart.ts'
import { BOOKS_OFF, Problems, checkAccount, checkSupplierRole, exchangeLine, line, partyAccount, plainAmount, resolveRate } from './common.ts'
import { convert, convertBack, fitFunctional, isMinor, isRate, rateOf } from './money.ts'
import type { RulePack } from './pack.ts'
import type { AccountToOpen, ChartAccount, CustomerLike, JournalLine, SupplierPaymentPlan } from './types.ts'

export interface SupplierPaymentInput {
  supplier: CustomerLike
  /** Minor units of `currency`, above zero. */
  amount: number
  currency: string
  /** Functional units per one unit of `currency`; required when it is not the functional currency. */
  rate?: string
  date: string
  /**
   * The account the money left: postable, under one of the pack's cash roots, or under its partner
   * payables root (331) when a partner paid the supplier out of their own pocket.
   */
  cash_account: string
  /**
   * What the supplier's payable account holds at `date`, minor units of `currency` (credit
   * balance; 0 when it has none). The runner reads it from the ledger; there are no open items.
   */
  owed: number
  /**
   * What the payable holds in one foreign currency, read from its lines (credit-positive): `amount`
   * in minor units of `currency`, `functional` what those lines are carried at. Given for the
   * payment's own currency when it is foreign, or for `settle_currency`; with it the exchange
   * difference is computed (no `fx_not_computed`).
   */
  held?: { currency: string; amount: number; functional: number }
  /**
   * A payment in the functional currency that settles a debt kept in this foreign currency (a EUR
   * invoice paid in TL). Needs `held` for that currency.
   */
  settle_currency?: string
  /**
   * With `settle_currency`: functional units per one unit of it at which the payment is taken off
   * the debt. Default: what the debt is carried at, so paying its booked value settles it with no
   * difference.
   */
  settle_rate?: string
  /** The entry's identity, `payout:<key>`; the runner requires it. Without it the entry has no id. */
  idempotency_key?: string
  /** The caller's reference (a bank reference): the entry's source_ref. Default the key. */
  reference?: string
  chart: ChartAccount[]
  functional_currency: string
  /** Whether the organization's books are open (`booksOpen`). Default true; false is a blocking `books_off`. */
  books?: boolean
}

/** The id of a supplier payment's entry: one key, one entry. */
export const supplierPaymentEntryId = (key: string) => `payout:${key}`

/**
 * Plan a payment to a supplier. Pure.
 *
 * The entry debits the supplier's payable for what it owes (`owed`, up to the amount) and credits
 * the cash or bank account. What exceeds the payable is debited to the supplier's advances account
 * (opened and linked when it has none), and the entry is then flagged with a to-do: money that
 * matches no debt is not guessed onto one.
 *
 * Foreign currency. With `held` (what the payable holds in that currency and what it is carried at)
 * the payable is debited at its carrying value, pro rata (exactly the carrying value when the debt
 * is paid off), the cash at what left the bank, and the difference is a realized exchange gain or
 * loss (`exchangeLine`). That covers a EUR payment of a EUR debt at another rate and, with
 * `settle_currency`, a TL payment of a EUR debt: converted at `settle_rate` (default the carrying
 * rate), within half a cent of the debt it pays it off, the rest goes to advances in TL. Without
 * `held` a foreign payment is debited at its own rate with a non-blocking `fx_not_computed`.
 *
 * With the books not open (`books: false`) there is nothing to plan: a supplier payment is nothing
 * but an entry. The plan is a blocking `books_off` and an entry with no lines.
 */
export function planSupplierPayment(pack: RulePack, input: SupplierPaymentInput): SupplierPaymentPlan {
  const p = new Problems()
  const open: AccountToOpen[] = []
  const { supplier, chart, currency, amount } = input
  if (input.books === false) {
    p.block('books_off', `${BOOKS_OFF}: a supplier payment is an entry only and cannot be recorded`)
    return {
      owed: 0, to_payable: 0, remainder: 0,
      entry: { date: input.date, source: 'bank', payee: supplier.name, description: pack.text.supplierPayment(supplier.name), lines: [] },
      open,
      problems: p.list,
    }
  }
  if (!isDate(input.date)) p.block('bad_date', `"${input.date}" is not a date (YYYY-MM-DD)`)
  if (!isMinor(amount) || amount === 0) p.block('bad_amount', 'the amount must be a whole number of minor units above zero')
  const rate = resolveRate(p, currency, input.functional_currency, input.rate)
  const key = input.idempotency_key?.trim()
  checkSupplierRole(p, supplier)

  checkAccount(p, chart, input.cash_account, {
    role: 'cash account',
    kind: (c) => pack.cashRoots.some((r) => under(c, r)) || under(c, pack.partnerPayablesRoot),
    kindCode: 'cash_account_not_cash',
    currency,
  })

  const usable = isMinor(amount) && amount > 0
  const fn = input.functional_currency
  // Which debt it settles: the payment's own currency, or another one a functional payment names.
  const settleCur = input.settle_currency?.trim() || (rate ? currency : '')
  const cross = !!input.settle_currency?.trim() && rate === null
  if (input.settle_currency?.trim() && currency !== fn) p.block('bad_currency', `settle_currency is for a payment in ${fn || 'the functional currency'}; this one is in ${currency}`)
  if (input.settle_rate !== undefined && !isRate(input.settle_rate)) p.block('bad_rate', `settle_rate "${input.settle_rate}" is not a rate (digits, a point, at most eight decimals)`)
  const held = input.held && input.held.currency === settleCur && isMinor(input.held.amount) && input.held.amount > 0 && isMinor(input.held.functional) && input.held.functional > 0 ? input.held : null
  if (cross && !held) p.block('supplier_not_owed_in_currency', `${supplier.name} is owed nothing in ${settleCur} on ${input.date}`)

  // What it takes off the debt (in the debt's currency) and what that part of the payment is.
  let owed = isMinor(input.owed) ? input.owed : 0
  let toPayable = 0 // minor units of the payment currency
  let foreignOff = 0 // minor units of the debt's currency (cross only)
  if (cross && held && usable) {
    const r = input.settle_rate !== undefined && isRate(input.settle_rate) ? input.settle_rate : null
    const worth = (tl: number) => (r ? convertBack(tl, r) : Number((BigInt(tl) * BigInt(held.amount) * 2n + BigInt(held.functional)) / (2n * BigInt(held.functional))))
    foreignOff = Math.min(held.amount, worth(amount))
    const settles = foreignOff === held.amount
    toPayable = settles ? Math.min(amount, r ? convert(held.amount, r) : held.functional) : amount
    owed = held.functional
  } else if (held && rate) {
    owed = held.amount
    toPayable = usable ? Math.min(amount, owed) : 0
  } else {
    toPayable = usable ? Math.min(amount, owed) : 0
  }
  const remainder = usable ? amount - toPayable : 0

  let payable = ''
  if (toPayable > 0) {
    const linked = customerAccount(supplier, pack.payablesRoot)
    if (!linked) {
      p.block('supplier_no_payable', `${supplier.name} is owed ${plainAmount(owed, cross ? fn : currency)} but has no payable account under ${pack.payablesRoot}; link the account its invoices were booked to`)
    } else {
      payable = linked
      checkAccount(p, chart, linked, { role: `${supplier.name}'s payable account`, currency: cross ? settleCur : currency })
    }
  }
  let advances = ''
  if (remainder > 0) {
    advances = partyAccount(p, chart, supplier, pack.supplierAdvancesRoot, 'advances paid', currency, open)
    p.warn('advance_paid', `${plainAmount(remainder, currency)} is more than ${supplier.name} is owed and goes to advances paid (${advances})`, { account: advances })
  }
  if (rate && toPayable > 0 && !held) {
    p.warn('fx_not_computed', `the payable is debited at today's rate ${rate}; no exchange difference against the invoices' rates is computed`, payable ? { account: payable } : {})
  }

  /** The payable's debit at its carrying value: the part `part` of `held.amount`. */
  const carried = (h: { amount: number; functional: number }, part: number) =>
    part === h.amount ? h.functional : Number((BigInt(part) * BigInt(h.functional) * 2n + BigInt(h.amount)) / (2n * BigInt(h.amount)))
  const debitAtCarrying = (part: number) => {
    const f = carried(held!, part)
    return { ...line(payable, 'debit', f, { currency: settleCur, amount: part, rate: rateOf(f, part) }) }
  }

  const lines: JournalLine[] = []
  const debits: Array<[string, number]> = []
  if (toPayable > 0) debits.push([payable, toPayable])
  if (remainder > 0) debits.push([advances, remainder])
  if (cross && held && usable && toPayable > 0) {
    const d = debitAtCarrying(foreignOff)
    lines.push(d)
    if (remainder > 0) lines.push(line(advances, 'debit', remainder, null))
    lines.push(line(input.cash_account, 'credit', amount, null))
    const x = exchangeLine(p, pack, chart, fn, d.debit - toPayable)
    if (x) lines.push(x)
  } else if (rate === null && usable && !cross) {
    for (const [acc, a] of debits) lines.push(line(acc, 'debit', a, null))
    lines.push(line(input.cash_account, 'credit', amount, null))
  } else if (rate && usable && held && toPayable > 0) {
    const fx = (amt: number) => ({ currency, amount: amt, rate })
    const d = debitAtCarrying(toPayable)
    lines.push(d)
    let debited = d.debit
    if (remainder > 0) {
      const f = convert(remainder, rate)
      lines.push(line(advances, 'debit', f, fx(remainder)))
      debited += f
    }
    const cash = convert(amount, rate)
    lines.push(line(input.cash_account, 'credit', cash, fx(amount)))
    const x = exchangeLine(p, pack, chart, fn, debited - cash)
    if (x) lines.push(x)
  } else if (rate && usable) {
    const fx = (amt: number) => ({ currency, amount: amt, rate })
    const fitted = fitFunctional(debits.map(([, a]) => a), rate)
    debits.forEach(([acc, a], i) => lines.push(line(acc, 'debit', fitted.parts[i]!, fx(a))))
    lines.push(line(input.cash_account, 'credit', fitted.total, fx(amount)))
  }

  return {
    owed,
    to_payable: toPayable,
    remainder,
    entry: {
      ...(key ? { id: supplierPaymentEntryId(key) } : {}),
      date: input.date,
      source: 'bank',
      ...(input.reference?.trim() || key ? { source_ref: input.reference?.trim() || key } : {}),
      payee: supplier.name,
      description: pack.text.supplierPayment(supplier.name),
      lines,
      ...(remainder > 0 ? { flagged: true, todo: pack.text.advancePaid(supplier.name, plainAmount(remainder, currency)) } : {}),
    },
    open,
    problems: p.list,
  }
}
