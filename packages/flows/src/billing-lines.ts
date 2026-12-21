// billing-service's invoice-line wording, read back. billing-service raises a subscription's
// invoice with no product on its lines and no tax line: `"<plan code> base fee"` for the plan's
// base amount and `"<metric code> (<quantity> <aggregation>)"` per usage charge (see `closeOne` in
// billing-service's store.ts). tallyroll's convention is that the catalog product whose SKU is that
// code is the line's product. This is billing-service's wording, not a country rule, so it is not
// in the pack. Delete this file (and its one caller in `planInvoiceEntry`) when billing-service
// puts a `product_id` on its lines.

/** `"server-pro base fee"`. */
const BASE_FEE = /^(.+) base fee$/
/** `"api-calls (1250 sum)"`; the quantity as JavaScript prints a number. */
const USAGE = /^(.+) \((\d+(?:\.\d+)?(?:e[+-]?\d+)?) (count|sum|max)\)$/

export interface BillingLine {
  /** The plan's or the metric's code: the SKU of the line's catalog product. */
  sku: string
  kind: 'base_fee' | 'usage'
}

/** The code a billing-service line names, or null when the line is not one of billing-service's (or names a product). */
export function readBillingLine(line: { description: string; product_id: string | null }): BillingLine | null {
  if (line.product_id) return null
  const d = line.description.trim()
  const base = BASE_FEE.exec(d)
  if (base) return { sku: base[1]!.trim(), kind: 'base_fee' }
  const usage = USAGE.exec(d)
  if (usage) return { sku: usage[1]!.trim(), kind: 'usage' }
  return null
}
