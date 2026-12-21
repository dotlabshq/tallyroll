// Server-only: whether the open organization keeps books (decision 18). "Books are open" means its
// chart of accounts holds an account; there is no second switch. The answer is @tallyroll/flows'
// own `booksOpen`, asked once per request (React's `cache`): the layout's menu, the page and its
// server actions all read the same answer without asking ledger-service again.

import { cache } from 'react'
import { booksOpen } from '@tallyroll/flows'
import { flowClients } from './flows'
import type { Ctx } from './server'

/** One slot per organization per request; the first caller fills it. */
const slot = cache((_orgId: string): { open?: Promise<boolean> } => ({}))

/**
 * Whether the organization's books are open. A ledger that does not answer, or answers 404 / 403
 * for the chart, is "not open" (the package's rule). Any other error (a 500) is taken as "open":
 * the screens then show the ledger's own error as they did before, instead of the menu and every
 * page failing on it.
 */
export function booksAreOpen(ctx: Ctx): Promise<boolean> {
  const s = slot(ctx.org.id)
  return (s.open ??= booksOpen(flowClients(ctx)).catch(() => true))
}
