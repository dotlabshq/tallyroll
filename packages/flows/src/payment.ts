// A payment received: which open invoices it settles, and its entry.

import { customerAccount, firstPostableUnder, invoiceNo, isDate, under } from './chart.ts'
import { BOOKS_OFF, Problems, checkAccount, currencyOnly, exchangeLine, line, partyAccount, plainAmount, resolveRate } from './common.ts'
import { convert, convertBack, fitFunctional, isMinor, isRate } from './money.ts'
import type { RulePack } from './pack.ts'
import type { AccountToOpen, Allocation, ChartAccount, CustomerLike, InvoiceLike, JournalLine, PaymentPlan } from './types.ts'

/**
 * What an invoice is carried at in the books: the receivable line of its sale entry. `functional`
 * is the debit of that line (the invoice's whole gross, functional minor units), `rate` its rate.
 */
export interface BookedValue {
  rate: string
  functional: number
}

export interface PaymentInput {
  customer: CustomerLike
  /** Minor units of `currency`, above zero. */
  amount: number
  currency: string
  /** Functional units per one unit of `currency`; required when it is not the functional currency. */
  rate?: string
  date: string
  /**
   * The cash or bank account the money came into; postable, under one of the pack's cash roots.
   * Required with the books open (a blocking problem without it); ignored when they are not.
   */
  cash_account?: string
  /** The customer's invoices that may be settled (others are ignored unless named). */
  open_invoices: InvoiceLike[]
  /**
   * Settle these, in this order (ids). Default: the open invoices in the payment's currency, oldest
   * first. A payment in the functional currency may name invoices in another currency (see `settle_rate`).
   */
  invoice_ids?: string[]
  /**
   * For a payment in the functional currency that names a foreign invoice: functional units per one
   * unit of the invoice's currency, at which the payment is taken off the invoice (the rate the
   * parties settled at, usually the day's). Default: the rate the invoice was booked at, so that
   * paying its booked value closes it with no difference.
   */
  settle_rate?: string
  chart: ChartAccount[]
  functional_currency: string
  /** By invoice id: what a foreign invoice is carried at. See `planPayment` for what happens without it. */
  booked?: Record<string, BookedValue>
  /** Whether the organization's books are open (`booksOpen`). Default true. See `planPayment`. */
  books?: boolean
}

const balanceOf = (i: InvoiceLike) => i.total_cents - i.amount_paid_cents
const isOpen = (i: InvoiceLike) => i.status === 'finalized' && balanceOf(i) > 0
const label = (i: InvoiceLike) => invoiceNo(i) ?? i.id

function oldestFirst(a: InvoiceLike, b: InvoiceLike): number {
  return (a.issued_at ?? 0) - (b.issued_at ?? 0) || (a.number ?? 0) - (b.number ?? 0) || (a.created_at ?? 0) - (b.created_at ?? 0)
}

/**
 * Plan a payment received. Pure.
 *
 * It settles open invoices of the same customer and currency (the ones named, in that order, else
 * oldest first), each up to its balance. The entry debits the cash or bank account and credits
 * the customer's receivable for what settles invoices; anything left over is credited to the
 * customer's advances account, and the entry is then flagged with a to-do: money that matches no
 * invoice is not guessed onto one.
 *
 * Foreign currency. The cash line is the payment at its own rate. A receivable line must take off
 * what the invoice put on: for an invoice whose booked value is known (`booked`, read from its sale
 * entry), the receivable is credited at that booked rate (and, when this payment settles the whole
 * invoice in one go, at exactly the booked functional amount, so the receivable is left at zero to
 * the kuruş). The difference between the cash at today's rate and the receivable at the booked rate
 * is a realized exchange difference and goes to the pack's FX gain or loss account. When the booked
 * value is not known, the receivable is credited at the payment's rate, no FX line is made, and a
 * non-blocking `booked_rate_unknown` says that the receivable may keep a residue in the functional
 * currency to be cleared by hand; that is better than inventing a booked rate.
 *
 * A foreign invoice paid in the functional currency (a USD invoice paid in TL, common in Turkey).
 * Only when the invoice is named in `invoice_ids`: money is not guessed onto another currency. The
 * payment is converted into the invoice's currency at `settle_rate` (default: the invoice's booked
 * rate) and takes off up to its balance; a payment within half a cent of the balance settles it.
 * The receivable is credited at the booked value, the cash line is what came in, and the
 * difference is a realized exchange difference (pack's FX accounts) with a non-blocking
 * `fx_difference`: a Turkish seller then owes a kur farkı invoice, which is not raised here.
 * Without a booked rate and without `settle_rate` it is a blocking `settle_rate_required`.
 *
 * With the books not open (`books: false`) the allocations are planned the same way and nothing
 * else: no entry (its lines are empty), no cash, receivable or advances account, no rate needed;
 * one non-blocking `books_off` says so. With no advances account to hold it, an amount that settles
 * no invoice is a blocking `payment_unallocated`.
 */
export function planPayment(pack: RulePack, input: PaymentInput): PaymentPlan {
  const p = new Problems()
  const open: AccountToOpen[] = []
  const { customer, chart, currency, amount } = input
  const kept = input.books !== false
  if (!kept) p.warn('books_off', `${BOOKS_OFF}: the payment is recorded on its invoices, no entry is posted`)
  if (!isDate(input.date)) p.block('bad_date', `"${input.date}" is not a date (YYYY-MM-DD)`)
  if (!isMinor(amount) || amount === 0) p.block('bad_amount', 'the amount must be a whole number of minor units above zero')
  const rate = kept ? resolveRate(p, currency, input.functional_currency, input.rate) : currencyOnly(p, currency)
  // May this payment settle invoices in another currency (it is in the functional currency).
  const crossOk = !!input.functional_currency && currency === input.functional_currency
  if (input.settle_rate !== undefined && !isRate(input.settle_rate)) p.block('bad_rate', `settle_rate "${input.settle_rate}" is not a rate (digits, a point, at most eight decimals)`)
  const settleRate = (inv: InvoiceLike): string | null =>
    (input.settle_rate !== undefined && isRate(input.settle_rate) ? input.settle_rate : null) ?? input.booked?.[inv.id]?.rate ?? null

  const cashAccount = input.cash_account?.trim() ?? ''
  if (kept && !cashAccount) p.block('account_unknown', 'a payment needs the cash or bank account the money came into')
  else if (kept) {
    checkAccount(p, chart, cashAccount, {
      role: 'cash account',
      kind: (c) => pack.cashRoots.some((r) => under(c, r)),
      kindCode: 'cash_account_not_cash',
      currency,
    })
  }

  // ── which invoices ──
  let targets: InvoiceLike[]
  if (input.invoice_ids?.length) {
    targets = []
    for (const id of input.invoice_ids) {
      const inv = input.open_invoices.find((i) => i.id === id)
      const ex = { invoice_id: id }
      if (!inv) p.block('invoice_not_found', `invoice ${id} was not found`, ex)
      else if (inv.customer_id !== customer.id) p.block('invoice_other_customer', `invoice ${label(inv)} belongs to another customer`, ex)
      else if (inv.currency !== currency && !crossOk) p.block('invoice_currency_mismatch', `invoice ${label(inv)} is in ${inv.currency}, the payment in ${currency}; only a payment in ${input.functional_currency || 'the functional currency'} may settle an invoice in another currency`, ex)
      else if (inv.currency !== currency && !settleRate(inv)) p.block('settle_rate_required', `invoice ${label(inv)} is in ${inv.currency} and its booked rate is not known; give settle_rate (${currency} per ${inv.currency})`, ex)
      else if (!isOpen(inv)) p.block('invoice_not_open', `invoice ${label(inv)} is ${inv.status === 'finalized' ? 'already paid' : inv.status}`, ex)
      else if (!targets.includes(inv)) targets.push(inv)
    }
  } else {
    targets = input.open_invoices.filter((i) => i.customer_id === customer.id && i.currency === currency && isOpen(i)).sort(oldestFirst)
  }

  const allocations: Allocation[] = []
  let left = isMinor(amount) ? amount : 0
  for (const inv of targets) {
    if (left === 0) break
    if (inv.currency === currency) {
      const take = Math.min(left, balanceOf(inv))
      allocations.push({ invoice_id: inv.id, invoice_number: inv.number, amount: take, settles: take === balanceOf(inv) })
      left -= take
      continue
    }
    // A foreign invoice paid in the functional currency: what the payment is worth in its currency.
    const r = settleRate(inv)
    if (!r) continue
    const balance = balanceOf(inv)
    const foreign = Math.min(balance, convertBack(left, r))
    if (foreign === 0) continue
    const settles = foreign === balance
    // A whole settlement takes at most what the balance is worth; a partial one takes all that is
    // left (its sub-cent rounding goes to the exchange difference, not to advances).
    const used = settles ? Math.min(left, convert(foreign, r)) : left
    allocations.push({ invoice_id: inv.id, invoice_number: inv.number, amount: used, settles, invoice_amount: foreign, invoice_currency: inv.currency })
    left -= used
  }
  const remainder = left

  if (!kept) {
    if (remainder > 0) p.block('payment_unallocated', `${plainAmount(remainder, currency)} settles no invoice; with the books not open there is no advances account to hold it`)
    return { allocations, remainder, entry: { date: input.date, source: 'bank', payee: customer.name, description: pack.text.payment(customer.name), lines: [] }, open, problems: p.list }
  }

  // ── accounts ──
  let receivable = ''
  if (allocations.length) {
    const linked = customerAccount(customer, pack.receivablesRoot)
    if (!linked) {
      p.block('customer_no_receivable', `${customer.name} has open invoices but no receivable account under ${pack.receivablesRoot}; link the account the invoices were booked to`)
    } else {
      receivable = linked
      checkAccount(p, chart, linked, { role: `${customer.name}'s receivable account`, currency })
      for (const c of new Set(allocations.flatMap((a) => (a.invoice_currency ? [a.invoice_currency] : []))))
        checkAccount(p, chart, linked, { role: `${customer.name}'s receivable account`, currency: c })
    }
  }
  let advances = ''
  if (remainder > 0) {
    advances = partyAccount(p, chart, customer, pack.advancesRoot, 'advances', currency, open)
    p.warn('advance_remainder', `${plainAmount(remainder, currency)} settles no invoice and goes to advances (${advances})`, { account: advances })
  }

  // ── lines ──
  const lines: JournalLine[] = []
  /** The realized exchange difference: functional minor units, a gain above zero. */
  const fxLine = (diff: number) => {
    const l = exchangeLine(p, pack, chart, input.functional_currency, diff)
    if (l) lines.push(l)
  }
  const byId = new Map(input.open_invoices.map((i) => [i.id, i]))
  const memo = memoOf(input.open_invoices)
  const usable = isMinor(amount) && amount > 0
  if (rate === null && usable) {
    lines.push(line(cashAccount, 'debit', amount, null))
    let diff = 0
    for (const a of allocations) {
      if (!a.invoice_currency) {
        lines.push(line(receivable, 'credit', a.amount, null, memo(a)))
        continue
      }
      // A foreign invoice: the receivable comes off at what the invoice put on.
      const inv = byId.get(a.invoice_id)!
      const b = input.booked?.[a.invoice_id]
      const foreign = a.invoice_amount!
      let credit = a.amount
      if (b) credit = inv.amount_paid_cents === 0 && foreign === inv.total_cents ? b.functional : convert(foreign, b.rate)
      else p.warn('booked_rate_unknown', `invoice ${label(inv)}: its booked rate is not known, the receivable is credited at the settle rate`, { invoice_id: a.invoice_id })
      lines.push(line(receivable, 'credit', credit, { currency: a.invoice_currency, amount: foreign, rate: b?.rate ?? settleRate(inv)! }, memo(a)))
      diff += a.amount - credit
    }
    if (remainder > 0) lines.push(line(advances, 'credit', remainder, null))
    fxLine(diff)
  } else if (rate && usable) {
    const fx = (amt: number, r: string) => ({ currency, amount: amt, rate: r })
    const atBooked: Array<{ a: Allocation; functional: number; rate: string }> = []
    const atPayment: Array<{ a: Allocation | null; amount: number }> = []
    for (const a of allocations) {
      const b = input.booked?.[a.invoice_id]
      const inv = byId.get(a.invoice_id)!
      if (b) {
        const whole = inv.amount_paid_cents === 0 && a.amount === inv.total_cents
        atBooked.push({ a, rate: b.rate, functional: whole ? b.functional : convert(a.amount, b.rate) })
      } else {
        p.warn('booked_rate_unknown', `invoice ${label(inv)}: its booked rate is not known, the receivable is credited at today's rate ${rate}`, { invoice_id: a.invoice_id })
        atPayment.push({ a, amount: a.amount })
      }
    }
    if (remainder > 0) atPayment.push({ a: null, amount: remainder })
    const credit = (x: { a: Allocation | null; amount: number }, functional: number) =>
      x.a ? line(receivable, 'credit', functional, fx(x.amount, rate), memo(x.a)) : line(advances, 'credit', functional, fx(x.amount, rate))

    if (!atBooked.length) {
      // Everything at one rate: the cash line is the sum of the credits (see fitFunctional).
      const fitted = fitFunctional(atPayment.map((x) => x.amount), rate)
      lines.push(line(cashAccount, 'debit', fitted.total, fx(amount, rate)))
      atPayment.forEach((x, i) => lines.push(credit(x, fitted.parts[i]!)))
    } else {
      const cash = convert(amount, rate)
      lines.push(line(cashAccount, 'debit', cash, fx(amount, rate)))
      let credited = 0
      for (const b of atBooked) {
        lines.push(line(receivable, 'credit', b.functional, fx(b.a.amount, b.rate), memo(b.a)))
        credited += b.functional
      }
      for (const x of atPayment) {
        const f = convert(x.amount, rate)
        lines.push(credit(x, f))
        credited += f
      }
      // What is left is the realized exchange difference (and, folded into it, the sub-kuruş
      // rounding of the lines at today's rate).
      fxLine(cash - credited)
    }
  }

  return {
    allocations,
    remainder,
    entry: {
      date: input.date,
      source: 'bank',
      payee: customer.name,
      description: pack.text.payment(customer.name),
      lines,
      ...(remainder > 0 ? { flagged: true, todo: pack.text.advance(customer.name, plainAmount(remainder, currency)) } : {}),
    },
    open,
    problems: p.list,
  }
}

/** The receivable line's memo: the invoice's printed number. */
const memoOf = (open: InvoiceLike[]) => (a: Allocation) => {
  const inv = open.find((i) => i.id === a.invoice_id)
  return `#${(inv && invoiceNo(inv)) ?? a.invoice_number ?? a.invoice_id}`
}

/** The id of a payment's entry: one payment, one entry. */
export const paymentEntryId = (paymentId: string) => `pay:${paymentId}`
