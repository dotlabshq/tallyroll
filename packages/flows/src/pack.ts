// A country's posting rules behind one interface. The planners know double entry, currencies and
// invoices; which account is a receivable, which VAT rates exist and how a VAT line is written on
// an invoice is the pack's. Turkey (`tr`) is the only pack today; the choice belongs in
// ledger-service's settings once it has a country setting (decision 16), until then everyone is `tr`.

import type { ChartAccount, PlannedInvoiceLine } from './types.ts'
import { tr } from './packs/tr.ts'

/**
 * What money paid out was for, as the year sheet groups it. A small fixed set of stable codes (the
 * app translates them): infrastructure (hosting, software, domains, communication), people (wages,
 * social security for staff, staff benefits), tax (VAT, withholding, income and corporate tax,
 * payments to the social security institution), suppliers (trade payables not otherwise
 * classifiable), other.
 */
export type ExpenseKind = 'infrastructure' | 'people' | 'tax' | 'suppliers' | 'other'

export interface RulePack {
  /** The pack's id, `tr`. */
  readonly id: string
  /** ISO 3166-1 alpha-2, upper case. */
  readonly country: string
  /** The time zone a document's timestamp is read in when it becomes a journal date. */
  readonly timeZone: string

  /** Where each customer's receivable sub-account sits (Turkey: 120 Alıcılar). */
  readonly receivablesRoot: string
  /** Where each customer's advances-received sub-account sits (Turkey: 340 Alınan sipariş avansları). */
  readonly advancesRoot: string
  /** The roots a payment may be received into (Turkey: 100 Kasa, 102 Bankalar). */
  readonly cashRoots: readonly string[]
  /**
   * Where what the company owes its partners sits (Turkey: 331 Ortaklara borçlar). A supplier paid
   * by a partner out of their own pocket is paid "from" a sub-account here: the company then owes
   * the partner instead of the supplier.
   */
  readonly partnerPayablesRoot: string
  /** Realized exchange gains and losses (Turkey: 646 Kambiyo kârları, 656 Kambiyo zararları). */
  readonly fxGainRoot: string
  readonly fxLossRoot: string
  /** Where each supplier's payable sub-account sits (Turkey: 320 Satıcılar). */
  readonly payablesRoot: string
  /** Where each supplier's advances-paid sub-account sits (Turkey: 159 Verilen sipariş avansları). */
  readonly supplierAdvancesRoot: string
  /** Where the VAT a buyer owes on a service bought from abroad is credited (Turkey: 360 Ödenecek vergi ve fonlar, KDV-2). */
  readonly reverseChargeRoot: string

  /**
   * The roots of what customers owe on trade (Turkey: 120 Alıcılar, 121 Alacak senetleri, 127 Diğer
   * ticari alacaklar). The sheet's receivable is their debit balance; advances received are not in it.
   */
  readonly receivableRoots: readonly string[]
  /**
   * The roots of what is owed to suppliers on trade (Turkey: 320 Satıcılar, 321 Borç senetleri, 329
   * Diğer ticari borçlar). The sheet's payable is their credit balance; advances paid are not in it.
   */
  readonly payableRoots: readonly string[]
  /** Output VAT (Turkey: 391 Hesaplanan KDV) and input VAT (Turkey: 191 İndirilecek KDV). */
  readonly outputVatRoot: string
  readonly inputVatRoot: string

  /** The stable codes `expenseKind` returns, in the order a screen lists them. */
  readonly expenseKinds: readonly ExpenseKind[]
  /**
   * What kind of spending money paid out to this account is: the OTHER side of a cash-out entry
   * (the account debited when cash or bank is credited). By the ledger account (the root) first,
   * then by keywords in the account's name when the root alone does not say (an expense account).
   */
  expenseKind(code: string, name?: string): ExpenseKind

  /** The VAT rates a line may carry, integer percent. */
  readonly vatRates: readonly number[]
  isVatRate(n: unknown): n is number
  /**
   * How VAT is rounded. `line_half_up`: per invoice line, half up, the net and the VAT always
   * summing back to the line (see `vatSplit` in money.ts). The only mode so far.
   */
  readonly vatRounding: 'line_half_up'

  /** May a sale's net be credited to this account (an income account). */
  isRevenueAccount(code: string): boolean
  /** May a sale's VAT be credited to this account (output VAT). */
  isVatAccount(code: string): boolean
  /** The output-VAT account for a rate, found by name in the chart; null when there is none. */
  suggestVatAccount(chart: ChartAccount[], rate: number): string | null

  /** May a purchase's net be debited to this account (stock, a fixed asset, a prepaid or an expense account). */
  isExpenseAccount(code: string): boolean
  /** May a purchase's VAT be debited to this account (input VAT). */
  isInputVatAccount(code: string): boolean
  /**
   * The input-VAT account for a rate, found by name in the chart; null when there is none. With
   * `reverseCharge`, an account kept for VAT paid as the responsible party is preferred.
   */
  suggestInputVatAccount(chart: ChartAccount[], rate: number, o?: { reverseCharge?: boolean }): string | null
  /** The account reverse-charge VAT is credited to, found by name in the chart; null when there is none. */
  suggestReverseChargeAccount(chart: ChartAccount[]): string | null

  /**
   * The invoice VAT-line convention. invoice-service has no tax lines yet, so a sale's invoice
   * carries one extra line per VAT rate whose amount is that rate's VAT, which makes the invoice
   * total the gross. `vatLine` writes such a line; `readVatLine` recognizes one (and its rate) on
   * an existing invoice. Delete both when invoice-service carries tax.
   */
  vatLine(rate: number, vat: number): PlannedInvoiceLine
  readVatLine(line: { description: string; product_id: string | null }): number | null

  /** Text the pack writes into the books (entry descriptions, the advances to-do). */
  readonly text: {
    sale(customer: string): string
    payment(customer: string): string
    advance(customer: string, amount: string): string
    /** An expense's description: the supplier, or the first line's description when there is none. */
    expense(party: string): string
    supplierPayment(supplier: string): string
    /** The to-do of a supplier payment that exceeds what is owed. */
    advancePaid(supplier: string, amount: string): string
  }
}

const PACKS: Record<string, RulePack> = { TR: tr }

/** The pack for a country; Turkey when none is given. Throws on a country with no pack. */
export function packFor(country?: string): RulePack {
  if (country === undefined || country === '') return tr
  const pack = PACKS[country.trim().toUpperCase()]
  if (!pack) {
    throw new Error(`no posting rules for country "${country}": the packs are ${Object.keys(PACKS).join(', ')}`)
  }
  return pack
}
