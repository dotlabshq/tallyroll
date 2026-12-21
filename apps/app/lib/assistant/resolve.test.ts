// The conversation core against @tallyroll/flows' in-memory services: what it asks, what it plans,
// and that "Kaydet" records through the package exactly once.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { withExpenseDefaults, type CustomerLike, type ProductLike } from '@tallyroll/flows'
import { abc, chart, fakes, hetzner, landlord, products } from '@tallyroll/flows/testing'
import { coreAnswer, coreAsk, coreConfirm, ek, readState, type AssistantClients, type Reply } from './resolve.ts'
import { fold } from './parse.ts'

const TODAY = '2026-11-20'
const o = { today: TODAY }

const pro: ProductLike = {
  id: 'prd_pro', name: 'Pro', sku: 'PRO', price_cents: 10000, currency: 'USD',
  metadata: { books: { account: '600.01.01.001', vat_rate: 20, vat_account: '391.01.01.020', price_includes_vat: true, subscription: true } },
}
const abcDan: CustomerLike = { id: 'cus_abcdan', name: 'ABC Danışmanlık AŞ', metadata: {} }
const kirci: CustomerLike = {
  ...landlord,
  metadata: withExpenseDefaults(landlord.metadata, { account: '770.01', vatRate: 20, vatAccount: '191.01.020', reverseCharge: false }),
}
const hetznerRemembered: CustomerLike = {
  ...hetzner,
  metadata: withExpenseDefaults(hetzner.metadata, { account: '770.02', vatRate: 20, vatAccount: '191.02.020', reverseCharge: true }),
}

/** The fakes, with the list calls a conversation adds (search by name, the catalog, subscriptions, a new cari). */
function world(opts: { books: boolean; customers?: CustomerLike[] }) {
  const all = [...(opts.customers ?? [abc]), kirci, hetznerRemembered]
  const f = fakes({ chart: opts.books ? chart : [], customers: all, products: [pro, ...products] })
  let n = 0
  const c: AssistantClients = {
    ...f.clients,
    customers: {
      ...f.clients.customers,
      async list(q = {}) {
        return [...f.customers.values()].filter(
          (x) => (!q.q || fold(x.name).includes(fold(q.q))) && (!q.role || (x.roles ?? ['customer']).includes(q.role)),
        )
      },
      async create(input) {
        const x: CustomerLike = { id: `cus_n${++n}`, name: input.name, roles: input.roles ?? ['customer'], metadata: {} }
        f.customers.set(x.id, x)
        f.writes.push({ service: 'customers', op: 'create', ref: x.id })
        return x
      },
    },
    catalog: { ...f.clients.catalog, async list() { return [pro, ...products] } },
    billing: { async listSubscriptions(q = {}) { return q.customer === abc.id ? [{ plan_code: 'PRO', status: 'active' }] : [] } },
  }
  return { f, c }
}

/** A round trip through JSON, as the browser does. */
const back = (r: Reply) => {
  const s = readState(JSON.parse(JSON.stringify(r.state)), TODAY)
  assert.ok(s, 'the state survives the browser')
  return s
}
const q = (r: Reply) => r.messages.at(-1)?.question
const text = (r: Reply) => r.messages.flatMap((m) => m.paras).join(' ')

describe('money in', () => {
  it('settles an open invoice of exactly that amount without a question', async () => {
    const { f, c } = world({ books: true })
    const inv = f.raiseInvoice(abc, 'TRY', [{ description: 'Danışmanlık', quantity: 1, unit_price_cents: 12000 }])
    const r = await coreAsk(c, "ABC'den 120 TL geldi Garanti'ye", o)
    assert.equal(q(r), undefined, text(r))
    assert.equal(r.state.ready, true)
    assert.match(text(r), /ABC Ltd'nin `1` numaralı `120,00 TL` faturası kapanır; para `Garanti TL` hesabına girer/)
    assert.equal(f.writes.length, 0, 'a plan writes nothing')
    const done = await coreConfirm(c, back(r), o)
    assert.equal(done.wrote, true)
    assert.equal(f.invoices.get(inv.id)!.status, 'paid')
    assert.equal(f.payments.size, 1)
    assert.equal(f.entries.size, 1)
    assert.match(text(done), /fatura ödendi olarak kapandı/)
    assert.equal(done.messages.at(-1)!.who, 'div')
  })

  it('with the books off it settles with no account and no question', async () => {
    const { f, c } = world({ books: false })
    const inv = f.raiseInvoice(abc, 'USD', [{ description: 'Paket', quantity: 1, unit_price_cents: 10000 }])
    const r = await coreAsk(c, "ABC'den 100 USD geldi", o)
    assert.equal(q(r), undefined, text(r))
    await coreConfirm(c, back(r), o)
    assert.equal(f.invoices.get(inv.id)!.status, 'paid')
    assert.equal(f.entries.size, 0)
  })

  it('with no invoice asks "Hangi ürün için?" (the subscription first), then raises the invoice and records the payment', async () => {
    const { f, c } = world({ books: true })
    const r1 = await coreAsk(c, "ABC'den 120 TL geldi Garanti'ye", o)
    const q1 = q(r1)
    assert.equal(q1?.id, 'product')
    assert.equal(q1?.text, 'Hangi ürün için?')
    assert.equal(q1?.options[0]?.value, 'prd_pro', 'the subscription plan comes first')
    assert.equal(q1?.options.at(-1)?.label, 'Başka')
    assert.match(text(r1), /açık faturası yok/)
    const r2 = await coreAnswer(c, back(r1), 'product', 'prd_host', o)
    assert.equal(r2.state.ready, true, text(r2))
    assert.match(text(r2), /ABC Ltd'ye `Sunucu barındırma` için `120,00 TL` tutarında fatura kesilir \(`100,00 TL` \+ `20,00 TL` KDV\) ve tahsilat bu faturaya işlenir; para `Garanti TL` hesabına girer\./)
    assert.equal(f.writes.length, 0)

    const s = back(r2)
    const done = await coreConfirm(c, s, o)
    assert.equal(done.wrote, true, text(done))
    assert.equal(f.invoices.size, 1)
    const inv = [...f.invoices.values()][0]!
    assert.equal(inv.status, 'paid')
    assert.equal(inv.total_cents, 12000)
    assert.equal(f.payments.size, 1)
    assert.deepEqual([...f.entries.keys()].map((k) => k.split(':')[0]).sort(), ['pay', 'sale'])
    assert.ok(done.messages[0]!.links!.some((l) => l.href === `/?l=2&m=2026-11&d=${TODAY}`))

    // "Kaydet" twice (the same state sent again) records nothing new.
    const writes = f.writes.length
    await coreConfirm(c, s, o)
    assert.equal(f.invoices.size, 1)
    assert.equal(f.payments.size, 1)
    assert.equal(f.entries.size, 2)
    assert.equal(f.writes.length, writes)
  })

  it('books off: the same, and twice is still once', async () => {
    const { f, c } = world({ books: false })
    const r1 = await coreAsk(c, "ABC'den 120 TL geldi", o)
    const r2 = await coreAnswer(c, back(r1), 'product', 'prd_host', o)
    assert.equal(r2.state.ready, true, text(r2))
    const s = back(r2)
    await coreConfirm(c, s, o)
    await coreConfirm(c, s, o)
    assert.equal(f.invoices.size, 1)
    assert.equal(f.payments.size, 1)
    assert.equal([...f.invoices.values()][0]!.status, 'paid')
  })

  it('two caris match: "Hangisi?" with their names', async () => {
    const { c } = world({ books: true, customers: [abc, abcDan] })
    const r = await coreAsk(c, "ABC'den 100 USD geldi", o)
    assert.equal(q(r)?.text, 'Hangisi?')
    assert.deepEqual(q(r)?.options.map((x) => x.label).sort(), ['ABC Danışmanlık AŞ', 'ABC Ltd'])
    const r2 = await coreAnswer(c, back(r), 'customer', abcDan.id, o)
    assert.equal(q(r2)?.id, 'product')
    const forged = await coreAnswer(c, back(r), 'customer', 'cus_someone_else', o)
    assert.equal(q(forged)?.id, 'customer', 'an answer that was not offered is refused')
  })

  it('no cari: offers "Yeni cari aç", and opens it only on that click', async () => {
    const { f, c } = world({ books: false })
    const r = await coreAsk(c, "Lodos'tan 500 TL geldi", o)
    assert.equal(q(r)?.id, 'new_customer')
    assert.equal(q(r)?.options[0]?.label, 'Yeni cari aç: Lodos')
    assert.equal(f.writes.length, 0)
    const r2 = await coreAnswer(c, back(r), 'new_customer', 'new', o)
    assert.equal(r2.wrote, true)
    assert.ok([...f.customers.values()].some((x) => x.name === 'Lodos'))
    assert.equal(q(r2)?.id, 'product')
  })
})

describe('sale', () => {
  it('a USD sale with the books open asks the rate', async () => {
    const { f, c } = world({ books: true })
    const r1 = await coreAsk(c, "ABC'ye 20 USD'lik paketi sattık", o)
    assert.equal(q(r1)?.id, 'vat_inc')
    const r2 = await coreAnswer(c, back(r1), 'vat_inc', 'exc', o)
    assert.equal(q(r2)?.id, 'rate')
    assert.ok(q(r2)?.free)
    const bad = await coreAnswer(c, back(r2), 'rate', 'otuz', o)
    assert.equal(q(bad)?.id, 'rate')
    const r3 = await coreAnswer(c, back(r2), 'rate', '34,52', o)
    assert.equal(r3.state.ready, true, text(r3))
    assert.match(text(r3), /ABC Ltd'ye 1 × `20 USD paketi`: `20,00 USD` \+ %20 KDV `4,00 USD` = `24,00 USD`\. Fatura kesilir\. Kur: `34,52`\./)
    await coreConfirm(c, back(r3), o)
    assert.equal(f.invoices.size, 1)
    assert.equal(f.entries.size, 1)
  })

  it('the same with the books off does not ask the rate', async () => {
    const { f, c } = world({ books: false })
    const r1 = await coreAsk(c, "ABC'ye 20 USD'lik paketi sattık", o)
    const r2 = await coreAnswer(c, back(r1), 'vat_inc', 'exc', o)
    assert.equal(q(r2), undefined)
    assert.equal(r2.state.ready, true, text(r2))
    await coreConfirm(c, back(r2), o)
    assert.equal(f.invoices.size, 1)
    assert.equal([...f.invoices.values()][0]!.total_cents, 2400)
  })
})

describe('expense and supplier payment', () => {
  it('an expense for a supplier with remembered defaults asks nothing', async () => {
    const { f, c } = world({ books: true })
    const r = await coreAsk(c, 'Kirci faturası geldi 12.000 TL + KDV, numarası K2026', o)
    assert.equal(q(r), undefined, text(r))
    assert.equal(r.state.ready, true)
    assert.match(text(r), /Kirci AŞ, `K2026`: `14\.400,00 TL`/)
    assert.doesNotMatch(text(r), /\b770\b|\b191\b|borç\/alacak/)
    const done = await coreConfirm(c, back(r), o)
    assert.equal(done.wrote, true, text(done))
    assert.ok(f.entries.has(`purchase:${kirci.id}:K2026`))
  })

  it('a foreign supplier with remembered defaults asks only the rate', async () => {
    const { c } = world({ books: true })
    const r = await coreAsk(c, 'Hetzner faturası geldi 50 USD R0012345', o)
    assert.equal(q(r)?.id, 'rate')
    const r2 = await coreAnswer(c, back(r), 'rate', '34,5612', o)
    assert.equal(r2.state.ready, true, text(r2))
    assert.match(text(r2), /sorumlu sıfatıyla KDV/)
  })

  it('books off: an expense is said plainly, never recorded', async () => {
    const { f, c } = world({ books: false })
    const r = await coreAsk(c, 'Hetzner faturası geldi 50 USD', o)
    assert.equal(r.state.ready, false)
    assert.match(text(r), /defter açık değil/)
    assert.equal(f.writes.length, 0)
  })

  it('paying a supplier: the plan and one record', async () => {
    const { f, c } = world({ books: true })
    const r = await coreAsk(c, "Kirci'ye 1.000 TL ödedik Garanti'den", o)
    assert.equal(r.state.ready, true, text(r))
    assert.match(text(r), /Kirci AŞ'ye `1\.000,00 TL`, `Garanti TL` hesabından\./)
    const s = back(r)
    await coreConfirm(c, s, o)
    await coreConfirm(c, s, o)
    assert.equal([...f.entries.keys()].filter((k) => k.startsWith('payout:')).length, 1)
  })
})

describe('what it does not understand', () => {
  it('writes nothing and offers examples', async () => {
    const { f, c } = world({ books: true })
    const r = await coreAsk(c, 'merhaba, nasılsın', o)
    assert.match(text(r), /anlayamadım/)
    assert.ok(r.messages[0]!.examples!.length === 3)
    assert.equal(r.state.intent, null)
    assert.equal(f.writes.length, 0)
    const none = await coreConfirm(c, back(r), o)
    assert.equal(none.wrote, false)
    assert.equal(f.writes.length, 0)
  })

  it('a canned question is answered from the invoices', async () => {
    const { f, c } = world({ books: false })
    f.raiseInvoice(abc, 'TRY', [{ description: 'x', quantity: 1, unit_price_cents: 50000 }])
    const r = await coreAsk(c, 'kim borçlu', o)
    assert.match(text(r), /1 cari size toplam `500,00 TL` borçlu\. En çok ABC Ltd: `500,00 TL` \(1 açık fatura\)\./)
    const r2 = await coreAsk(c, 'açık faturalar', o)
    assert.match(text(r2), /1 açık fatura var/)
  })

  it('a forged state is refused', () => {
    assert.equal(readState({ v: 2 }), null)
    assert.equal(readState({ v: 1, turn: '../../x' }), null)
    const s = readState({ v: 1, turn: '0123abcd-0000', intent: { text: "ABC'den 100 USD geldi", kind: 'sale', amount: 1 }, picks: { rate: 'abc', price: -5 }, pending: null, ready: true }, TODAY)
    assert.equal(s?.intent?.kind, 'money_in', 'the intent is parsed again from its sentence')
    assert.equal(s?.intent?.amount, 10000)
    assert.equal(s?.picks.rate, undefined)
    assert.equal(s?.picks.price, undefined)
  })
})

describe('ek', () => {
  it('follows vowel harmony and reads abbreviations letter by letter', () => {
    assert.equal(ek('ABC Yazılım', 'dat'), "ABC Yazılım'a")
    assert.equal(ek('ABC', 'gen'), "ABC'nin")
    assert.equal(ek('Hetzner', 'abl'), "Hetzner'den")
    assert.equal(ek('NameSilo', 'dat'), "NameSilo'ya")
    assert.equal(ek('Kirci AŞ', 'dat'), "Kirci AŞ'ye")
    assert.equal(ek('Lodos', 'abl'), "Lodos'tan")
  })
})

describe('Başka', () => {
  it('asks the product by name, then takes it', async () => {
    const { c } = world({ books: false })
    const r1 = await coreAsk(c, "ABC'den 120 TL geldi", o)
    const r2 = await coreAnswer(c, back(r1), 'product', '__other', o)
    assert.equal(q(r2)?.id, 'product_text')
    const r3 = await coreAnswer(c, back(r2), 'product_text', 'eğitim', o)
    assert.equal(r3.state.ready, true, text(r3))
    assert.match(text(r3), /`Eğitim` için `120,00 TL`/)
  })
})
