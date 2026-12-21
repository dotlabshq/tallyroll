// An expense or purchase as its entry. There is no payables service: the entry is the whole
// record, so its identity (and a retry's safety) lives in the ledger, in the entry id.

import { isDate, under } from './chart.ts'
import { BOOKS_OFF, Problems, add, checkAccount, checkSupplierRole, line, partyAccount, resolveRate, sorted } from './common.ts'
import { convert, fitFunctional, isMinor, lineAmount, vatSplit } from './money.ts'
import type { RulePack } from './pack.ts'
import type { AccountToOpen, ChartAccount, CustomerLike, ExpenseDefaults, ExpensePlan, JournalLine } from './types.ts'

/**
 * One line of a supplier's invoice (or a receipt). Give `unit_price` (times `quantity`, default 1)
 * or `amount`, the line's total, not both; either is VAT-inclusive when the expense says so.
 * `vat_account` (input VAT) may be left out at rate 0.
 */
export interface ExpenseLine {
  description: string
  /** The account debited for the net: stock, a fixed asset, a prepaid or an expense account (`pack.isExpenseAccount`). */
  account: string
  vat_rate: number
  vat_account?: string | null
  quantity?: number
  /** Minor units of the expense currency, per unit. */
  unit_price?: number
  /** Minor units of the expense currency, the line's total. */
  amount?: number
}

export interface ExpenseInput {
  /** The supplier (a customers-service record, role `supplier`). Optional only when `paid_from` is given. */
  supplier?: CustomerLike
  lines: ExpenseLine[]
  /** Whether the amounts already include VAT. Never with `reverse_charge`. */
  price_includes_vat: boolean
  currency: string
  /** Functional units per one unit of `currency`; required when it is not the functional currency. */
  rate?: string
  /** `YYYY-MM-DD`: the entry date (the supplier invoice's date). */
  date: string
  /** The supplier's invoice number: the entry's source_ref and, with the supplier, its identity. */
  document_no?: string
  /** A cash or bank account the expense was paid from on the spot; it is credited instead of the supplier. */
  paid_from?: string
  /**
   * A service bought from abroad, VAT paid by the buyer as the responsible party (Turkey: KDV-2).
   * The supplier (or `paid_from`) gets only the net; the VAT is debited to input VAT and credited
   * to the reverse-charge account.
   */
  reverse_charge?: boolean
  /** The reverse-charge account; default `pack.suggestReverseChargeAccount(chart)`. */
  reverse_charge_account?: string
  /** The entry's identity when there is no supplier invoice number. See `expenseEntryId`. */
  idempotency_key?: string
  chart: ChartAccount[]
  functional_currency: string
  /** Whether the organization's books are open (`booksOpen`). Default true; false is a blocking `books_off`. */
  books?: boolean
}

/**
 * The id of an expense's entry. A supplier invoice is one entry: `purchase:<supplier id>:<document
 * no>`, so the same invoice entered twice is found, not posted twice. Without both, the caller's
 * key: `purchase:<idempotency_key>`. With neither there is no identity (null) and every post is a
 * new expense.
 */
export function expenseEntryId(o: { supplier_id?: string | null; document_no?: string | null; idempotency_key?: string | null }): string | null {
  const doc = o.document_no?.trim()
  if (o.supplier_id && doc) return `purchase:${o.supplier_id}:${doc}`
  const key = o.idempotency_key?.trim()
  return key ? `purchase:${key}` : null
}

interface Planned {
  line: number
  account: string
  rate: number
  vatAccount: string | null
  net: number
  vat: number
}

/**
 * Plan an expense. Pure.
 *
 * On credit: each expense account is debited for its net (grouped per account), each input-VAT
 * account for its VAT, and the supplier's payable is credited for the gross (opened and linked
 * like a receivable when the supplier has none). Paid on the spot (`paid_from`): that cash or bank
 * account is credited instead, and no supplier is needed.
 *
 * Reverse charge: the supplier is credited the net only; the VAT is debited to input VAT and
 * credited to the reverse-charge account. That VAT is a tax owed in the functional currency on the
 * functional value of the net, so its two lines are functional lines even on a foreign invoice
 * (and the reverse-charge account may be kept in the functional currency).
 *
 * Foreign currency: as on the sale side, every other line carries currency, amount and rate, the
 * debits are converted one by one and the credit is their sum, so the functional side balances to
 * the minor unit (`fitFunctional`).
 *
 * The entry's `id` is `expenseEntryId` (absent when there is none). When `problems` has a blocking
 * one the entry is partial; never post it.
 *
 * With the books not open (`books: false`) there is nothing to plan: an expense is nothing but an
 * entry. The plan is a blocking `books_off` and an entry with no lines.
 */
export function planExpense(pack: RulePack, input: ExpenseInput): ExpensePlan {
  const p = new Problems()
  const open: AccountToOpen[] = []
  const { supplier, chart, currency } = input
  if (input.books === false) {
    p.block('books_off', `${BOOKS_OFF}: an expense is an entry only and cannot be recorded`)
    return {
      entry: { date: input.date, source: 'invoice_in', ...(supplier ? { payee: supplier.name } : {}), description: pack.text.expense(supplier?.name ?? (input.lines[0]?.description ?? '').trim()), lines: [] },
      open,
      problems: p.list,
      totals: { net: 0, vat: 0, gross: 0, functional_gross: 0, reverse_charge_vat: 0 },
      defaults: null,
    }
  }
  const functional = input.functional_currency
  const rc = input.reverse_charge === true
  if (!isDate(input.date)) p.block('bad_date', `"${input.date}" is not a date (YYYY-MM-DD)`)
  const rate = resolveRate(p, currency, functional, input.rate)
  if (!input.lines.length) p.block('no_lines', 'an expense needs at least one line')
  if (rc && input.price_includes_vat) {
    p.block('reverse_charge_inclusive', 'under reverse charge the supplier\'s amounts carry no VAT; they cannot include it')
  }
  if (!supplier && !input.paid_from) p.block('supplier_required', 'an expense on credit needs the supplier; give it, or the account it was paid from')
  if (supplier) checkSupplierRole(p, supplier)

  const planned: Planned[] = []
  input.lines.forEach((l, i) => {
    const description = (l.description ?? '').trim()
    let amount: number | null
    if ((l.unit_price === undefined) === (l.amount === undefined)) {
      p.block('bad_amount', `line ${i + 1}: give the unit price or the amount, not both`, { line: i })
      return
    }
    if (l.amount !== undefined) {
      amount = isMinor(l.amount) ? l.amount : null
      if (amount === null) {
        p.block('bad_amount', `line ${i + 1}: the amount must be a whole number of minor units, not negative`, { line: i })
        return
      }
    } else {
      if (!isMinor(l.unit_price)) {
        p.block('bad_amount', `line ${i + 1}: the unit price must be a whole number of minor units, not negative`, { line: i })
        return
      }
      amount = lineAmount(l.quantity ?? 1, l.unit_price)
      if (amount === null) {
        p.block('bad_quantity', `line ${i + 1}: ${l.quantity} is not a quantity (above zero, at most 6 decimals)`, { line: i })
        return
      }
    }
    if (!description) {
      p.block('line_no_description', `line ${i + 1} has no description`, { line: i })
      return
    }
    let ok = true
    const account = l.account?.trim() || null
    if (!account) {
      p.block('line_no_account', `line ${i + 1} has no expense account`, { line: i })
      ok = false
    } else {
      ok = checkAccount(p, chart, account, { role: `expense account of line ${i + 1}`, kind: pack.isExpenseAccount, currency, line: i }) && ok
    }
    const vr = typeof l.vat_rate === 'number' ? l.vat_rate : null
    if (vr === null) {
      p.block('bad_vat_rate', `line ${i + 1} has no VAT rate`, { line: i })
      return
    }
    if (!pack.isVatRate(vr)) {
      p.block('bad_vat_rate', `line ${i + 1}: ${vr} % is not a VAT rate here (${pack.vatRates.join(', ')})`, { line: i })
      return
    }
    let vatAccount: string | null = null
    if (vr > 0) {
      vatAccount = l.vat_account?.trim() || null
      if (!vatAccount) {
        const hint = pack.suggestInputVatAccount(chart, vr, { reverseCharge: rc })
        p.block('line_no_vat_account', `line ${i + 1} has no input-VAT account for ${vr} %${hint ? ` (the chart has ${hint})` : ''}`, { line: i })
        ok = false
      } else {
        // Reverse-charge VAT is a functional-currency line (see above).
        ok = checkAccount(p, chart, vatAccount, { role: `input-VAT account of line ${i + 1}`, kind: pack.isInputVatAccount, currency: rc ? functional : currency, line: i }) && ok
      }
    }
    if (!ok || !account) return
    if (rc) {
      // The supplier's amount is the net; the VAT is on its functional value.
      const base = rate ? convert(amount, rate) : amount
      planned.push({ line: i, account, rate: vr, vatAccount, net: amount, vat: vatSplit(base, vr, false).vat })
    } else {
      const s = vatSplit(amount, vr, input.price_includes_vat)
      planned.push({ line: i, account, rate: vr, vatAccount, net: s.net, vat: s.vat })
    }
  })

  // ── who is credited ──
  let credit = ''
  if (input.paid_from) {
    credit = input.paid_from.trim()
    checkAccount(p, chart, credit, {
      role: 'cash account',
      kind: (c) => pack.cashRoots.some((r) => under(c, r)),
      kindCode: 'cash_account_not_cash',
      currency,
    })
  } else if (supplier) {
    credit = partyAccount(p, chart, supplier, pack.payablesRoot, 'payable', currency, open)
  }

  const expense = new Map<string, number>()
  const vat = new Map<string, number>()
  for (const x of planned) {
    add(expense, x.account, x.net)
    if (x.vat > 0 && x.vatAccount) add(vat, x.vatAccount, x.vat)
  }
  const net = planned.reduce((s, x) => s + x.net, 0)
  const vatTotal = planned.reduce((s, x) => s + x.vat, 0)

  let rcAccount = ''
  if (rc && vatTotal > 0) {
    const given = input.reverse_charge_account?.trim()
    const found = given || pack.suggestReverseChargeAccount(chart)
    if (!found) {
      p.block('reverse_charge_account_missing', `reverse-charge VAT needs an account under ${pack.reverseChargeRoot} for VAT owed as the responsible party; give reverse_charge_account`, { account: pack.reverseChargeRoot })
    } else {
      rcAccount = found
      checkAccount(p, chart, found, {
        role: 'reverse-charge VAT account',
        kind: (c) => under(c, pack.reverseChargeRoot) && c !== pack.reverseChargeRoot,
        currency: functional,
      })
    }
  }
  if (!p.blocked && net + vatTotal === 0) p.block('zero_total', 'the expense comes to nothing')

  // ── lines ──
  const lines: JournalLine[] = []
  let functionalGross = 0
  if (rate !== undefined && net + vatTotal > 0) {
    // Debits in the document currency: the nets, and the VAT unless it is reverse charge.
    const debits = [...sorted(expense), ...(rc ? [] : sorted(vat))].filter(([, a]) => a > 0)
    const docTotal = debits.reduce((s, [, a]) => s + a, 0)
    if (docTotal > 0) {
      if (rate === null) {
        for (const [acc, a] of debits) lines.push(line(acc, 'debit', a, null))
        lines.push(line(credit, 'credit', docTotal, null))
        functionalGross = docTotal
      } else {
        const fx = (amount: number) => ({ currency, amount, rate })
        const fitted = fitFunctional(debits.map(([, a]) => a), rate)
        debits.forEach(([acc, a], i) => lines.push(line(acc, 'debit', fitted.parts[i]!, fx(a))))
        lines.push(line(credit, 'credit', fitted.total, fx(docTotal)))
        functionalGross = fitted.total
      }
    }
    if (rc && vatTotal > 0) {
      for (const [acc, a] of sorted(vat)) lines.push(line(acc, 'debit', a, null))
      lines.push(line(rcAccount || pack.reverseChargeRoot, 'credit', vatTotal, null))
    }
  }

  const id = expenseEntryId({ supplier_id: supplier?.id ?? null, document_no: input.document_no ?? null, idempotency_key: input.idempotency_key ?? null })
  const doc = input.document_no?.trim()
  const party = supplier?.name ?? (input.lines[0]?.description ?? '').trim()
  return {
    entry: {
      ...(id ? { id } : {}),
      date: input.date,
      source: 'invoice_in',
      ...(doc ? { source_ref: doc } : {}),
      ...(supplier ? { payee: supplier.name } : {}),
      description: pack.text.expense(party),
      lines,
    },
    open,
    problems: p.list,
    totals: {
      net,
      vat: rc ? 0 : vatTotal,
      gross: rc ? net : net + vatTotal,
      functional_gross: functionalGross,
      reverse_charge_vat: rc ? vatTotal : 0,
    },
    defaults: supplier && !p.blocked ? defaultsOf(planned, rc) : null,
  }
}

/** The one account, rate and VAT account every line took, or null when they differ (nothing to remember then). */
function defaultsOf(planned: Planned[], rc: boolean): ExpenseDefaults | null {
  const first = planned[0]
  if (!first) return null
  const same = planned.every((x) => x.account === first.account && x.rate === first.rate && x.vatAccount === first.vatAccount)
  return same ? { account: first.account, vatRate: first.rate, vatAccount: first.vatAccount, reverseCharge: rc } : null
}
