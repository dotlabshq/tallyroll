import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { chart } from './__fixtures__/books.ts'
import {
  accountsOf, booksOf, customerAccount, dateIn, epochOf, expenseDefaultsOf, isDate, isSubscriptionProduct, nextSubAccount,
  withCustomerAccounts, withExpenseDefaults, withProductBooks,
} from './chart.ts'
import { packFor } from './pack.ts'
import { tr } from './packs/tr.ts'
import type { ChartAccount } from './types.ts'

const leaf = (code: string): ChartAccount => ({ code, name: code })

describe('nextSubAccount', () => {
  it('continues a four-level chart', () => {
    assert.equal(nextSubAccount(chart, '120'), '120.01.01.008')
  })

  it('starts <root>.01.001 under an empty root', () => {
    assert.equal(nextSubAccount(chart, '159'), '159.01.001')
    assert.equal(nextSubAccount([], '120'), '120.01.001')
    // a root that is itself a leaf has no sub-account yet
    assert.equal(nextSubAccount([leaf('120')], '120'), '120.01.001')
  })

  it('follows the most common parent, not the highest', () => {
    const c = ['120.01.01.001', '120.01.01.002', '120.01.01.003', '120.02.01.009'].map(leaf)
    assert.equal(nextSubAccount(c, '120'), '120.01.01.004')
  })

  it('breaks a tie towards the parent holding the highest code', () => {
    assert.equal(nextSubAccount(chart, '600'), '600.09.002')
    assert.equal(nextSubAccount(['600.01.01.001', '600.01.02.002'].map(leaf), '600'), '600.01.02.003')
  })

  it('keeps the padding, and grows past it', () => {
    assert.equal(nextSubAccount(['340.01.01.001', '340.01.01.009'].map(leaf), '340'), '340.01.01.010')
    assert.equal(nextSubAccount(['340.01.099'].map(leaf), '340'), '340.01.100')
    assert.equal(nextSubAccount(['120.1', '120.2'].map(leaf), '120'), '120.3')
  })

  it('never reuses a code held by a total', () => {
    const c = [leaf('120.01.01.001'), leaf('120.01.01.002'), { code: '120.01.01.003', name: 'total', postable: false }, leaf('120.01.01.003.01')]
    assert.equal(nextSubAccount(c, '120'), '120.01.01.004')
  })

  it('does not count a code that merely starts with the root digits', () => {
    assert.equal(nextSubAccount(['1200.01.001'].map(leaf), '120'), '120.01.001')
  })
})

describe('records', () => {
  it('reads a customer account under a root', () => {
    const c = { metadata: { books: { accounts: ['340.01.01.001', '120.01.01.003', 7] } } }
    assert.equal(customerAccount(c, '120'), '120.01.01.003')
    assert.equal(customerAccount(c, '340'), '340.01.01.001')
    assert.equal(customerAccount({ metadata: {} }, '120'), null)
    assert.equal(customerAccount({ metadata: { books: { accounts: ['1200.01'] } } }, '120'), null)
  })

  it('reads a product books, dropping what is malformed', () => {
    assert.deepEqual(booksOf({ metadata: { books: { account: ' 600.01 ', vat_rate: 20, vat_account: '391.01' } } }), { account: '600.01', vatRate: 20, vatAccount: '391.01' })
    assert.deepEqual(booksOf({ metadata: { books: { account: '', vat_rate: '20' } } }), { account: null, vatRate: null, vatAccount: null })
  })

  it('keeps everything under metadata.books: nothing at the top level is read', () => {
    const flat = { ledger_accounts: ['120.01.01.003'], ledger_account: '600.01', vat_rate: 20, expense_account: '770.01', kind: 'subscription' }
    assert.deepEqual(accountsOf({ metadata: flat }), [])
    assert.deepEqual(booksOf({ metadata: flat }), { account: null, vatRate: null, vatAccount: null })
    assert.equal(isSubscriptionProduct({ metadata: flat }), false)
    assert.equal(expenseDefaultsOf({ metadata: flat }).account, null)
    assert.deepEqual(accountsOf({ metadata: { books: ['120.01.01.003'] } }), [], 'a books that is not an object is no books')
  })
})

describe('metadata.books writers', () => {
  const customer = { crm: 'keep-me', books: { accounts: ['120.01.01.003'], expense: { account: '770.01', vat_rate: 20, vat_account: '191.01.020', reverse_charge: false } } }

  it('a customer\'s accounts: round trip, the expense defaults and other keys kept, each code once', () => {
    const m = withCustomerAccounts(customer, ['120.01.01.003', ' 340.01.01.002 ', '120.01.01.003', ''])
    assert.deepEqual(m, { crm: 'keep-me', books: { accounts: ['120.01.01.003', '340.01.01.002'], expense: customer.books.expense } })
    assert.deepEqual(accountsOf({ metadata: m }), ['120.01.01.003', '340.01.01.002'])
    assert.deepEqual(customer.books.accounts, ['120.01.01.003'], 'the input is not changed')
    assert.deepEqual(withCustomerAccounts(undefined, ['120.01.01.008']), { books: { accounts: ['120.01.01.008'] } })
  })

  it('a customer\'s accounts: an empty list removes them; an empty books is still sent', () => {
    assert.deepEqual(withCustomerAccounts(customer, []), { crm: 'keep-me', books: { expense: customer.books.expense } })
    assert.deepEqual(withCustomerAccounts({ crm: 1, books: { accounts: ['120.01.01.003'] } }, []), { crm: 1, books: {} })
  })

  it('a supplier\'s expense defaults: round trip, null fields left out, null removes them', () => {
    const d = { account: '770.02', vatRate: 0, vatAccount: null, reverseCharge: true }
    const m = withExpenseDefaults(customer, d)
    assert.deepEqual(m, { crm: 'keep-me', books: { accounts: ['120.01.01.003'], expense: { account: '770.02', vat_rate: 0, reverse_charge: true } } })
    assert.deepEqual(expenseDefaultsOf({ metadata: m }), d)
    assert.deepEqual(withExpenseDefaults(customer, null), { crm: 'keep-me', books: { accounts: ['120.01.01.003'] } })
    assert.deepEqual(withExpenseDefaults({ books: { expense: { account: '770.01' } } }, { account: null, vatRate: null, vatAccount: null, reverseCharge: null }), { books: {} })
  })

  it('a product\'s books: round trip, every field set from the argument, other keys kept', () => {
    const product = { stripe: 'price_1', books: { account: '600.01', vat_rate: 20, vat_account: '391.01', note: 'kept' } }
    const m = withProductBooks(product, { account: ' 600.02 ', vatRate: 10, vatAccount: '391.10', priceIncludesVat: true, subscription: true })
    assert.deepEqual(m, { stripe: 'price_1', books: { account: '600.02', vat_rate: 10, vat_account: '391.10', price_includes_vat: true, subscription: true, note: 'kept' } })
    assert.deepEqual(booksOf({ metadata: m }), { account: '600.02', vatRate: 10, vatAccount: '391.10', priceIncludesVat: true })
    assert.equal(isSubscriptionProduct({ metadata: m }), true)
    const read = { ...booksOf({ metadata: m }), subscription: isSubscriptionProduct({ metadata: m }) }
    assert.deepEqual(withProductBooks(m, read), m, 'what the readers give back writes the same books')
  })

  it('a product\'s books: what is left out, empty or false-for-subscription is removed', () => {
    const product = { stripe: 'price_1', books: { account: '600.01', vat_rate: 20, vat_account: '391.01', price_includes_vat: true, subscription: true } }
    assert.deepEqual(withProductBooks(product, { vatRate: 0, priceIncludesVat: false }), { stripe: 'price_1', books: { vat_rate: 0, price_includes_vat: false } })
    assert.deepEqual(withProductBooks(product, { account: '', subscription: false }), { stripe: 'price_1', books: {} })
    assert.deepEqual(withProductBooks({ stripe: 'price_1' }, {}), { stripe: 'price_1', books: {} }, 'a product with no books yet')
  })
})

describe('dates', () => {
  it('dates', () => {
    assert.ok(isDate('2026-02-28'))
    assert.ok(!isDate('2026-02-30'))
    assert.ok(!isDate('20-11-2026'))
    assert.equal(dateIn(epochOf('2026-11-20'), 'Europe/Istanbul'), '2026-11-20')
    assert.equal(dateIn(Date.parse('2026-11-20T22:30:00Z'), 'Europe/Istanbul'), '2026-11-21')
  })
})

describe('packs', () => {
  it('Turkey is the default and the only pack', () => {
    assert.equal(packFor(), tr)
    assert.equal(packFor('tr'), tr)
    assert.equal(packFor('TR'), tr)
    assert.throws(() => packFor('DE'), /no posting rules for country "DE"/)
  })

  it('the Turkish VAT-line convention reads back what it writes', () => {
    for (const r of [1, 10, 20]) {
      const l = tr.vatLine(r, 123)
      assert.deepEqual(l, { description: `KDV %${r}`, quantity: 1, unit_price_cents: 123 })
      assert.equal(tr.readVatLine({ description: l.description, product_id: null }), r)
    }
    assert.equal(tr.readVatLine({ description: 'KDV %20', product_id: 'prd' }), null)
    assert.equal(tr.readVatLine({ description: 'KDV %15', product_id: null }), null)
    assert.equal(tr.readVatLine({ description: 'Danışmanlık', product_id: null }), null)
  })

  it('suggests a VAT account by name, without confusing 1 with 10', () => {
    assert.equal(tr.suggestVatAccount(chart, 1), '391.01.01.001')
    assert.equal(tr.suggestVatAccount(chart, 10), '391.01.01.010')
    assert.equal(tr.suggestVatAccount(chart, 0), null)
  })

  it('no Turkish account number appears outside the pack', () => {
    const dir = new URL('.', import.meta.url).pathname
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('packs') && !f.startsWith('__fixtures__'))
    assert.ok(files.length >= 6)
    for (const f of files) {
      // Comments may show an example code; the code itself may not hold one.
      const code = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      const hit = /['"`](1[0-9]{2}|[2-9][0-9]{2})(\.[0-9]+)*['"`.]/.exec(code)
      assert.ok(hit === null, `${f} names an account: ${hit?.[0]}`)
    }
  })
})
