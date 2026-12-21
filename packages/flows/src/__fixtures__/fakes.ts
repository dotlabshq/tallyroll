// Small in-memory services behind the runners' ports. They behave like the real ones where the
// runners depend on it: invoice-service prices lines with Math.round, numbers on finalize, refuses
// overpayment and lists newest first; pay-service is idempotent by key; ledger-service checks an
// entry before it stores it (assertPostable) and returns the stored entry for a repeated id.
// An organization that keeps no books starts with `chart: []` (or `ledger: 'absent' | 'forbidden'`,
// a ledger that answers 404 or 403); `openBooks` loads a chart later.

import type { JournalEntry, PostEntryInput } from '@baseworks/ledger'
import type { PaymentLike, SupplierPaymentClients } from '../run.ts'
import type { ChartAccount, CustomerLike, InvoiceLike, PlannedInvoiceLine, ProductLike } from '../types.ts'
import { assertPostable } from './books.ts'

export class NotFound extends Error {
  readonly status = 404
}

/** Every write any fake took, in order. */
export type Write = { service: string; op: string; ref?: string }

export interface Fakes {
  clients: SupplierPaymentClients
  writes: Write[]
  chart: ChartAccount[]
  customers: Map<string, CustomerLike>
  invoices: Map<string, InvoiceLike>
  transactions: Array<{ invoice_id: string; amount_cents: number; reference: string | null; method: string | null }>
  entries: Map<string, JournalEntry>
  payments: Map<string, PaymentLike>
  /** Make a call of `service.op` throw (a crash between two writes): the next one, or the one after `skip` more. */
  failNext(service: string, op: string, skip?: number): void
  /** Add an invoice as another service would (billing-service, an agent): created and finalized. */
  raiseInvoice(customer: CustomerLike, currency: string, lines: PlannedInvoiceLine[]): InvoiceLike
  /** Load a chart (as the person does from the app) and make the ledger answer: the books are open from now on. */
  openBooks(accounts: ChartAccount[]): void
}

export function fakes(init: {
  chart: ChartAccount[]
  customers: CustomerLike[]
  products: ProductLike[]
  functional?: string
  /** A ledger that is not there for this organization: every call answers 404 (`absent`) or 403 (`forbidden`). */
  ledger?: 'absent' | 'forbidden'
}): Fakes {
  const writes: Write[] = []
  const chart = init.chart.map((a) => ({ ...a }))
  const customers = new Map(init.customers.map((c) => [c.id, structuredClone(c)]))
  const products = new Map(init.products.map((p) => [p.id, p]))
  const invoices = new Map<string, InvoiceLike>()
  const transactions: Fakes['transactions'] = []
  const entries = new Map<string, JournalEntry>()
  const payments = new Map<string, PaymentLike>()
  const failing = new Map<string, number>()
  let seq = 0
  let number = 0
  let clock = Date.parse('2026-11-20T08:00:00Z')
  let ledgerState = init.ledger

  const gate = (service: string, op: string, ref?: string, write = true) => {
    const k = `${service}.${op}`
    if (service === 'ledger' && ledgerState) throw Object.assign(new Error(`ledger ${ledgerState}`), { status: ledgerState === 'absent' ? 404 : 403 })
    const left = failing.get(k)
    if (left !== undefined) {
      if (left > 0) failing.set(k, left - 1)
      else {
        failing.delete(k)
        throw new Error(`${k} failed (simulated)`)
      }
    }
    if (write) writes.push({ service, op, ...(ref ? { ref } : {}) })
  }
  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new NotFound(`${what} not found`)
    return v
  }
  const copy = <T>(v: T): T => structuredClone(v)

  const create = (customer_id: string, currency: string, lines: PlannedInvoiceLine[]): InvoiceLike => {
    const priced = lines.map((l) => ({ description: l.description, quantity: l.quantity, unit_price_cents: l.unit_price_cents, amount_cents: Math.round(l.quantity * l.unit_price_cents), product_id: l.product_id ?? null }))
    const inv: InvoiceLike = {
      id: `inv_${++seq}`, number: null, status: 'draft', customer_id, customer_name: customers.get(customer_id)?.name ?? null, currency, lines: priced,
      total_cents: priced.reduce((s, l) => s + l.amount_cents, 0), amount_paid_cents: 0, issued_at: null, created_at: clock++,
    }
    invoices.set(inv.id, inv)
    return inv
  }
  const finalize = (ref: string, input: { issued_at?: number } = {}): InvoiceLike => {
    const inv = need(invoices.get(ref), 'invoice')
    if (inv.status !== 'draft') throw Object.assign(new Error('not a draft'), { status: 409 })
    inv.status = 'finalized'
    if (inv.external_number) {
      inv.number = null
      inv.number_text = inv.external_number
    } else inv.number = ++number
    inv.issued_at = input.issued_at ?? clock
    return inv
  }

  const clients: SupplierPaymentClients = {
    ledger: {
      async accounts() {
        gate('ledger', 'accounts', undefined, false)
        return copy(chart)
      },
      async settings() {
        gate('ledger', 'settings', undefined, false)
        return { functional_currency: init.functional ?? 'TRY' }
      },
      async importChart(accounts) {
        gate('ledger', 'importChart')
        for (const a of accounts) if (!chart.some((x) => x.code === a.code)) chart.push({ code: a.code, name: a.name, postable: true })
        const all = chart.map((x) => x.code)
        for (const x of chart) x.postable = x.code.split('.')[0]!.length >= 3 && !all.some((o) => o !== x.code && o.startsWith(x.code))
        return { opened: accounts.length, renamed: 0, repostable: 0 }
      },
      async entry(id) {
        gate('ledger', 'entry', id, false)
        return copy(need(entries.get(id), 'entry'))
      },
      async entriesPage(o = {}) {
        gate('ledger', 'entriesPage', undefined, false)
        const all = [...entries.values()].filter((e) => !o.source || e.source === o.source)
        const offset = o.offset ?? 0
        const limit = o.limit ?? 500
        return { entries: copy(all.slice(offset, offset + limit)), next_offset: offset + limit < all.length ? offset + limit : null }
      },
      async balance(account, date, o = {}) {
        gate('ledger', 'balance', account, false)
        // As ledger-service's balanceAt: debit-positive, through the day, rolled up under the
        // account; a foreign currency sums the foreign amounts of its own lines only.
        const functional = init.functional ?? 'TRY'
        const currency = o.currency ?? functional
        let books = 0
        for (const e of entries.values()) {
          if (e.date > date) continue
          for (const l of e.lines) {
            if (l.account !== account && !l.account.startsWith(`${account}.`)) continue
            if (currency === functional) books += l.debit - l.credit
            else if (l.currency === currency) books += l.debit > 0 ? l.amount! : -l.amount!
          }
        }
        return { account, date, currency, balance: books, actual: books, books, pending: 0, difference: 0, ok: true }
      },
      async accountLedger(account, o = {}) {
        gate('ledger', 'accountLedger', account, false)
        const functional = init.functional ?? 'TRY'
        const rows: Array<{ debit: number; credit: number; amount?: number; currency?: string }> = []
        for (const e of [...entries.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
          if (o.to && e.date > o.to) continue
          for (const l of e.lines) {
            if (l.account !== account && !l.account.startsWith(`${account}.`)) continue
            // As ledger-service: a foreign page is in that currency over its lines only, with no carrying value.
            if (o.currency && o.currency !== functional) {
              if (l.currency !== o.currency) continue
              rows.push(l.debit > 0 ? { debit: l.amount!, credit: 0 } : { debit: 0, credit: l.amount! })
              continue
            }
            rows.push({ debit: l.debit, credit: l.credit, ...(l.currency ? { currency: l.currency, amount: l.amount! } : {}) })
          }
        }
        return { rows }
      },
      async reverse(id, o = {}) {
        gate('ledger', 'reverse', id)
        const orig = need(entries.get(id), 'entry')
        if (orig.reversed_by) throw Object.assign(new Error('already_reversed'), { status: 409, code: 'already_reversed' })
        const rid = `rev_${id}`
        const rev: JournalEntry = {
          ...orig, id: rid, date: o.date ?? new Date(clock).toISOString().slice(0, 10), description: o.reason ?? `Reversal of ${id}`,
          lines: orig.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })), flagged: false, todo: '',
        }
        entries.set(rid, rev)
        orig.reversed_by = rid
        if (o.reason) orig.reversed_reason = o.reason
        return copy({ original: orig, reversal: rev })
      },
      async post(input: PostEntryInput) {
        gate('ledger', 'post', input.id, false)
        assertPostable(input, chart, init.functional ?? 'TRY')
        const id = input.id ?? `e_${++seq}`
        const seen = entries.get(id)
        if (seen) return copy(seen)
        writes.push({ service: 'ledger', op: 'post', ref: id })
        const lines = input.lines.filter((l) => l.debit || l.credit)
        const e: JournalEntry = {
          id, date: input.date, source: input.source, source_ref: input.source_ref ?? '', payee: input.payee ?? '', description: input.description ?? '',
          lines, total: lines.reduce((s, l) => s + l.debit, 0), flagged: input.flagged ?? false, todo: input.todo ?? '', created_at: clock, updated_at: clock,
        }
        entries.set(id, e)
        return copy(e)
      },
    },
    customers: {
      async get(ref) {
        return copy(need(customers.get(ref), 'customer'))
      },
      async update(ref, input) {
        gate('customers', 'update', ref)
        const c = need(customers.get(ref), 'customer')
        if (input.metadata) c.metadata = { ...c.metadata, ...input.metadata } // customers-service merges, shallowly
        return copy(c)
      },
    },
    catalog: {
      async get(ref) {
        return copy(need(products.get(ref), 'product'))
      },
      async getBySku(sku) {
        return copy(need([...products.values()].find((p) => p.sku === sku), 'product'))
      },
    },
    invoice: {
      async list(o = {}) {
        const all = [...invoices.values()].filter((i) => (!o.status || i.status === o.status) && (!o.external_number || i.external_number === o.external_number)).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
        const offset = o.offset ?? 0
        return copy(all.slice(offset, offset + (o.limit ?? 50)))
      },
      async get(ref) {
        return copy(need(invoices.get(ref) ?? [...invoices.values()].find((i) => String(i.number) === ref), 'invoice'))
      },
      async create(input) {
        gate('invoice', 'create')
        if (input.external_number && [...invoices.values()].some((i) => i.external_number === input.external_number && i.status !== 'void'))
          throw Object.assign(new Error('external_number_taken'), { status: 409, code: 'external_number_taken' })
        const inv = create(input.customer_id!, input.currency, input.lines)
        if (input.external_number) inv.external_number = input.external_number
        return copy(inv)
      },
      async finalize(ref, input) {
        gate('invoice', 'finalize', ref)
        return copy(finalize(ref, input))
      },
      async recordPayment(ref, input) {
        gate('invoice', 'recordPayment', ref)
        const inv = need(invoices.get(ref), 'invoice')
        const amount = input.amount_cents ?? 0
        if (inv.status !== 'finalized') throw Object.assign(new Error(`invoice is ${inv.status}`), { status: 409 })
        if (amount > inv.total_cents - inv.amount_paid_cents) throw Object.assign(new Error('overpayment'), { status: 409 })
        inv.amount_paid_cents += amount
        if (inv.amount_paid_cents >= inv.total_cents) inv.status = 'paid'
        transactions.unshift({ invoice_id: inv.id, amount_cents: amount, reference: input.reference ?? null, method: input.method ?? null })
        return copy(inv)
      },
      async void(ref) {
        gate('invoice', 'void', ref)
        const inv = need(invoices.get(ref), 'invoice')
        if (inv.status === 'paid' || inv.amount_paid_cents > 0) throw Object.assign(new Error('invoice has payments'), { status: 409 })
        inv.status = 'void'
        return copy(inv)
      },
      async transactions(o = {}) {
        const offset = o.offset ?? 0
        return copy(transactions.slice(offset, offset + (o.limit ?? 100)))
      },
    },
    pay: {
      async charge(input) {
        gate('pay', 'charge', input.idempotency_key, false)
        const known = [...payments.values()].find((x) => x.idempotency_key === input.idempotency_key)
        if (known) return copy(known)
        writes.push({ service: 'pay', op: 'charge', ref: input.idempotency_key })
        const pm: PaymentLike = { id: `pay_${++seq}`, short_id: `P${seq}`, customer_id: input.customer_id, amount_cents: input.amount_cents, currency: input.currency, status: 'succeeded', idempotency_key: input.idempotency_key }
        payments.set(pm.id, pm)
        return copy(pm)
      },
      async list(o = {}) {
        return copy([...payments.values()].filter((x) => !o.customer_id || x.customer_id === o.customer_id))
      },
    },
  }

  return {
    clients, writes, chart, customers, invoices, transactions, entries, payments,
    failNext: (service, op, skip = 0) => void failing.set(`${service}.${op}`, skip),
    raiseInvoice: (customer, currency, lines) => finalize(create(customer.id, currency, lines).id, { issued_at: Date.parse('2026-11-18T09:00:00Z') }),
    openBooks: (accounts) => {
      ledgerState = undefined
      chart.splice(0, chart.length, ...accounts.map((a) => ({ ...a })))
    },
  }
}
