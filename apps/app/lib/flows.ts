// Server-only: @tallyroll/flows over the open organization's clients, with the person's token.
// Every screen that records a sale or a payment goes through here, so the rules stay in the
// package (decision 16) and the screens only read forms and show what came back.

import type { SupplierPaymentClients } from '@tallyroll/flows'
import type { Ctx } from './server'

/** The real ledger client also answers balances, which paying a supplier needs. */
export function flowClients(ctx: Ctx): SupplierPaymentClients {
  return { ledger: ctx.ledger, customers: ctx.customers, catalog: ctx.catalog, invoice: ctx.invoice, pay: ctx.pay }
}

/** Where an entry is shown. Flow entries have ids like `sale:<invoice id>` and `pay:<payment id>`. */
export const entryHref = (id: string) => `/ledger/entries?id=${encodeURIComponent(id)}`
