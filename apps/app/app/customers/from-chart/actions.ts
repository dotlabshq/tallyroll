'use server'

// Carileri hesap planından aç: the ticked groups become caris in customers-service (or extend the
// one already there), each with its chart accounts linked under `metadata.books` through
// @tallyroll/flows (`withCustomerAccounts`). One call per cari, with the person's token;
// customers-service checks customer.write. Only with the books open: there is no chart otherwise.

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { CustomerRole } from '@baseworks/customers'
import { accountsOf, withCustomerAccounts } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'

const ROLES: CustomerRole[] = ['customer', 'supplier', 'employee', 'partner']

export async function openFromChart(f: FormData): Promise<void> {
  const ctx = await requireCtx('/app/customers/from-chart')
  const { customers } = ctx
  if (!(await booksAreOpen(ctx))) redirect('/customers/from-chart')
  let opened = 0
  let linked = 0
  for (const i of f.getAll('pick').map(String)) {
    let g: { codes: string[]; roles: string[]; existing: string | null }
    try {
      g = JSON.parse(String(f.get(`g${i}`) ?? ''))
    } catch {
      continue
    }
    const codes = g.codes.filter((c) => /^\d{3}(\.\d+)*$/.test(c))
    const roles = g.roles.filter((r): r is CustomerRole => ROLES.includes(r as CustomerRole))
    if (!codes.length) continue
    if (g.existing) {
      const c = await customers.get(g.existing).catch(() => null)
      if (!c) continue
      await customers.update(c.id, {
        roles: [...new Set([...c.roles, ...roles])],
        metadata: withCustomerAccounts(c.metadata, [...accountsOf(c), ...codes]),
      })
      linked += 1
    } else {
      const name = String(f.get(`n${i}`) ?? '').trim()
      if (!name) continue
      await customers.create({
        name,
        kind: 'company',
        roles: roles.length ? roles : ['customer'],
        currency: 'TRY',
        metadata: withCustomerAccounts(undefined, codes),
      })
      opened += 1
    }
  }
  revalidatePath('/customers')
  redirect(`/customers/from-chart?done=1&opened=${opened}&linked=${linked}`)
}
