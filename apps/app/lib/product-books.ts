// A product and the books. What a sale of a product posts to (its revenue account, KDV rate, the
// 391 account that rate posts to, whether its price includes KDV, and that it stands for a billing
// plan) sits under the catalog-service record's `metadata.books`, read and written only through
// @tallyroll/flows (`booksOf`, `withProductBooks`; decision 18). This file keeps the forms' own
// helpers: the rates a form offers, the chart filters, and `productMetadata`, which turns what a
// form says into the whole metadata to send. Safe to import from client components.

import { booksOf, isSubscriptionProduct, withProductBooks, type ProductBooks } from '@tallyroll/flows'

export { booksOf, isSubscriptionProduct, withProductBooks, type ProductBooks }

/** The KDV rates a product can carry, in percent. */
export const VAT_RATES = [0, 1, 10, 20] as const
export type VatRate = (typeof VAT_RATES)[number]

export const isVatRate = (n: unknown): n is VatRate => typeof n === 'number' && (VAT_RATES as readonly number[]).includes(n)

/** What a product or plan form says about the books: the accounts only when the books are open. */
export interface BooksFields {
  account: string | null
  vatRate: number | null
  vatAccount: string | null
}

/**
 * The whole metadata to send for a product (catalog-service merges `metadata` shallowly, so
 * `books` is sent whole): the record's current metadata with the form's books over its own.
 * - `books: false` (the organization keeps no books): only the KDV rate comes from the form; the
 *   accounts the record already has, if any, are kept as they are.
 * - `plan: true`: the product stands for a billing plan, its price is KDV-inclusive (billing-service
 *   invoices the plan's price as it stands). Otherwise both are kept as the record says.
 */
export function productMetadata(
  current: Record<string, unknown> | null | undefined,
  form: BooksFields,
  opts: { books: boolean; plan?: boolean },
): Record<string, unknown> {
  const record = { metadata: current ?? {} }
  const was = booksOf(record)
  return withProductBooks(current ?? undefined, {
    account: opts.books ? form.account : was.account,
    vatRate: form.vatRate,
    vatAccount: opts.books ? form.vatAccount : was.vatAccount,
    priceIncludesVat: opts.plan ? true : (was.priceIncludesVat ?? null),
    subscription: opts.plan ? true : isSubscriptionProduct(record),
  })
}

/** A chart account as the forms need it. */
export interface ChartAccount {
  code: string
  name: string
  postable?: boolean
}

export const under = (c: string, group: string) => c === group || c.startsWith(`${group}.`)

/** Revenue accounts: postable accounts in class 6. */
export const isRevenueAccount = (a: ChartAccount) => a.postable !== false && a.code.startsWith('6')

/** KDV accounts: postable accounts under 391 Hesaplanan KDV. */
export const isVatAccount = (a: ChartAccount) => a.postable !== false && under(a.code, '391')

/**
 * The 391 account for a rate: the first postable account under 391 (by code) whose name carries
 * that percentage, "% 20" or "%20" (not "% 200" or "% 1" inside "% 10"). Null for 0 or no match.
 */
export function suggestVatAccount(chart: ChartAccount[], rate: number | null): string | null {
  if (!rate) return null
  const re = new RegExp(`%\\s*${rate}(?![\\d.,])`)
  const hit = chart
    .filter((a) => isVatAccount(a) && re.test(a.name))
    .sort((a, b) => a.code.localeCompare(b.code))[0]
  return hit?.code ?? null
}
