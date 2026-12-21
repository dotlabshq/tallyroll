// A cari and its accounts. In Turkish books every customer and supplier has its own sub-account
// in the chart (120.01.01.007 İstanbul Hisar, 340.01.01.009 İstanbul Hisar's advances, …); the
// entries already name those accounts. So a cari is matched to entries through its accounts:
// the customers-service record keeps the codes under `metadata.books`, read and written only
// through @tallyroll/flows (`accountsOf`, `withCustomerAccounts`; decision 18), and every entry
// with a line on one of them belongs to that cari. Nothing is written on the entries themselves.
// What stays here is the app's own: the THP cari groups, name matching and the balance math.

import type { Customer, CustomerRole } from '@baseworks/customers'
import { accountsOf } from '@tallyroll/flows'

export { accountsOf }

/** The THP groups that hold one sub-account per person or company, and who usually sits there. */
export const CARI_GROUPS: Record<string, { name: string; role: CustomerRole }> = {
  '120': { name: 'Alıcılar', role: 'customer' },
  '121': { name: 'Alacak senetleri', role: 'customer' },
  '126': { name: 'Verilen depozito ve teminatlar', role: 'supplier' },
  '127': { name: 'Diğer ticari alacaklar', role: 'customer' },
  '131': { name: 'Ortaklardan alacaklar', role: 'partner' },
  '135': { name: 'Personelden alacaklar', role: 'employee' },
  '136': { name: 'Diğer çeşitli alacaklar', role: 'customer' },
  '159': { name: 'Verilen sipariş avansları', role: 'supplier' },
  '320': { name: 'Satıcılar', role: 'supplier' },
  '321': { name: 'Borç senetleri', role: 'supplier' },
  '326': { name: 'Alınan depozito ve teminatlar', role: 'customer' },
  '329': { name: 'Diğer ticari borçlar', role: 'supplier' },
  '331': { name: 'Ortaklara borçlar', role: 'partner' },
  '335': { name: 'Personele borçlar', role: 'employee' },
  '336': { name: 'Diğer çeşitli borçlar', role: 'supplier' },
  '340': { name: 'Alınan sipariş avansları', role: 'customer' },
}

export const isCariAccount = (code: string) => (code.split('.')[0] ?? '') in CARI_GROUPS

/** "120.01.01.007" is under "120.01.01.007" and under "120.01.01", not under "120.01.01.00". */
export const under = (code: string, linked: string) => code === linked || code.startsWith(`${linked}.`)

/** Account code → its cari, for the caris that have accounts. The longest linked code wins. */
export function cariIndex(customers: Customer[]) {
  const links = customers
    .flatMap((c) => accountsOf(c).map((code) => ({ code, c })))
    .sort((a, b) => b.code.length - a.code.length)
  const memo = new Map<string, Customer | null>()
  return (account: string): Customer | null => {
    if (!memo.has(account)) memo.set(account, links.find((l) => under(account, l.code))?.c ?? null)
    return memo.get(account)!
  }
}

/**
 * A name folded for matching: Turkish letters to ASCII, lower case, punctuation and the usual
 * company suffixes dropped. "İstanbul Hisar Turizm ve Ticaret A.Ş." → "istanbul hisar turizm".
 */
export function foldName(s: string): string {
  const t = s
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch] ?? ch)
    .replace(/[^a-z0-9 ]+/g, ' ')
  const stop = new Set(['ve', 'tic', 'ticaret', 'san', 'sanayi', 'as', 'a', 's', 'ltd', 'sti', 'limited', 'sirketi', 'anonim', 'llc', 'gmbh', 'inc', 'ortak'])
  return t
    .split(/\s+/)
    .filter((w) => w && !stop.has(w))
    .join(' ')
}

/** The key two names share when they are the same company: the first two significant words. */
export const nameKey = (s: string) => foldName(s).split(' ').slice(0, 2).join(' ')

/** Every cari in the organization's directory, page by page; an unreachable directory is none. */
export async function allCaris<O>(customers: { all(o?: O): AsyncGenerator<Customer> }, opts?: O): Promise<Customer[]> {
  const out: Customer[] = []
  try {
    for await (const c of customers.all(opts)) out.push(c)
  } catch {
    return out
  }
  return out
}

/** Debit-positive balance per account, from the trial balance's leaf rows. */
export type Balances = Map<string, number>

/** A cari's balance: every chart account under one of its linked codes. Debit-positive. */
export function cariBalance(c: Pick<Customer, 'metadata'>, balances: Balances): number {
  const linked = accountsOf(c)
  let sum = 0
  for (const [code, b] of balances) if (linked.some((l) => under(code, l))) sum += b
  return sum
}
