import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parse, productStem, toMinor, type Intent } from './parse.ts'

const TODAY = '2026-11-20'
const p = (s: string) => parse(s, { today: TODAY })

type Want = Partial<Pick<Intent, 'kind' | 'party' | 'amount' | 'currency' | 'invoiceNo' | 'date' | 'vat' | 'vatRate' | 'product' | 'bank' | 'topic'>>

/** Sentences it understands, and what it must read from each. */
const UNDERSTOOD: Array<[string, Want]> = [
  // money in
  ["ABC Yazılım'dan 100 USD geldi", { kind: 'money_in', party: 'ABC Yazılım', amount: 10000, currency: 'USD', date: TODAY }],
  ['ABC 500 TL ödedi', { kind: 'money_in', party: 'ABC', amount: 50000, currency: 'TRY' }],
  ["ABC'nin 12 numaralı faturası ödendi", { kind: 'money_in', party: 'ABC', amount: null, invoiceNo: '12' }],
  ["ABC'nin 12 numaralı faturası ödendi, Ziraat'e geldi", { kind: 'money_in', party: 'ABC', invoiceNo: '12', bank: 'Ziraat' }],
  ['abcden 100 usd geldi', { kind: 'money_in', party: 'abc', amount: 10000, currency: 'USD' }],
  ['abc yazilimdan 1.234,56 dolar geldi', { kind: 'money_in', party: 'abc yazilim', amount: 123456, currency: 'USD' }],
  ['Mavi Ajans 12.000 TL ödedi', { kind: 'money_in', party: 'Mavi Ajans', amount: 1200000, currency: 'TRY' }],
  ["$100 geldi ABC'den", { kind: 'money_in', party: 'ABC', amount: 10000, currency: 'USD' }],
  ["₺500 ABC'den geldi", { kind: 'money_in', party: 'ABC', amount: 50000, currency: 'TRY' }],
  ["ABC'den dün 1234.56 USD geldi", { kind: 'money_in', amount: 123456, date: '2026-11-19' }],
  ["ABC'den 15 Kasım'da 100 USD geldi", { kind: 'money_in', party: 'ABC', date: '2026-11-15' }],
  ["15.11.2026 ABC'den 100 USD geldi", { kind: 'money_in', party: 'ABC', date: '2026-11-15', amount: 10000 }],
  ["ABC Yazılım'dan Hobby planı için 100 USD geldi", { kind: 'money_in', party: 'ABC Yazılım', product: 'Hobby planı' }],
  ["ABC'den Pro için 100 USD geldi", { kind: 'money_in', party: 'ABC', product: 'Pro' }],
  ['ABC 500 ödedi', { kind: 'money_in', party: 'ABC', amount: 50000, currency: null }],
  ["ABC'den 12 bin TL geldi", { kind: 'money_in', amount: 1200000, currency: 'TRY' }],
  ["ABC'den 100 EUR geldi Garanti'ye", { kind: 'money_in', currency: 'EUR', bank: 'Garanti' }],
  ['ABC Yazılım 100 dolar gönderdi', { kind: 'money_in', party: 'ABC Yazılım', currency: 'USD' }],
  ["ABC'den 100 USD aldık", { kind: 'money_in', party: 'ABC' }],
  ["ABC'den 25 Aralık'ta 100 USD geldi", { kind: 'money_in', date: '2025-12-25' }],
  ["ABC’den 100 usd geldi", { kind: 'money_in', party: 'ABC', amount: 10000 }],
  ["ABC'den 1,234.50 USD geldi", { kind: 'money_in', amount: 123450 }],
  ["ABC tahsilat 750 TL bugün", { kind: 'money_in', party: 'ABC', amount: 75000, date: TODAY }],
  // sale
  ["ABC'ye 20 USD'lik paketi sattık", { kind: 'sale', party: 'ABC', amount: 2000, currency: 'USD', product: 'paketi' }],
  ["Lodos'a 380 TL fatura kestim", { kind: 'sale', party: 'Lodos', amount: 38000, currency: 'TRY', product: null }],
  ['Lodosa 380 TL fatura kestim', { kind: 'sale', party: 'Lodos', amount: 38000 }],
  ["ABC'ye Pro aboneliği sattık", { kind: 'sale', party: 'ABC', amount: null, product: 'Pro aboneliği' }],
  ["XYZ'ye 5.000 TL + KDV danışmanlık için fatura kestik", { kind: 'sale', party: 'XYZ', amount: 500000, vat: 'excluded', product: 'danışmanlık' }],
  ["ABC'ye 1.200 TL KDV dahil eğitim sattık", { kind: 'sale', party: 'ABC', amount: 120000, vat: 'included' }],
  // expense
  ['Hetzner faturası geldi 50 USD', { kind: 'expense', party: 'Hetzner', amount: 5000, currency: 'USD' }],
  ['kira 12.000 TL + KDV', { kind: 'expense', party: null, amount: 1200000, vat: 'excluded', product: 'kira' }],
  ['banka masrafı 35 TL', { kind: 'expense', party: null, amount: 3500, product: 'banka masrafı' }],
  ['Hetznerin faturası geldi 50 USD, numarası R0012345', { kind: 'expense', party: 'Hetzner', invoiceNo: 'R0012345' }],
  ["Hetzner'in kasım faturası geldi 50 USD R0012345", { kind: 'expense', party: 'Hetzner', invoiceNo: 'R0012345' }],
  ['kira 10.000 TL KDV dahil', { kind: 'expense', vat: 'included', product: 'kira' }],
  ['Hetzner faturası geldi 50 USD %20 KDV', { kind: 'expense', vatRate: 20 }],
  ["Hetzner'den sunucu aldık 50 USD", { kind: 'expense', party: 'Hetzner', product: 'sunucu' }],
  // money out
  ["Hetzner'e 58,31 USD ödedim", { kind: 'money_out', party: 'Hetzner', amount: 5831, currency: 'USD' }],
  ["NameSilo'ya 30 dolar ödedik", { kind: 'money_out', party: 'NameSilo', amount: 3000, currency: 'USD' }],
  ['Hetznere 58,31 usd ödedim', { kind: 'money_out', party: 'Hetzner', amount: 5831 }],
  ['Kırtasiyeciye 250 TL ödedik', { kind: 'money_out', party: 'Kırtasiyeci', amount: 25000 }],
  ["Kirci'ye 12.000 TL ödedik Ziraat'ten", { kind: 'money_out', party: 'Kirci', bank: 'Ziraat' }],
  // canned questions
  ['kim borçlu', { kind: 'question', topic: 'debtors' }],
  ['en çok kim borçlu', { kind: 'question', topic: 'debtors' }],
  ['kime borçluyum', { kind: 'question', topic: 'payables' }],
  ['bankada ne var', { kind: 'question', topic: 'bank' }],
  ['bu ay ne kadar geldi', { kind: 'question', topic: 'month_in' }],
  ['en büyük gider', { kind: 'question', topic: 'top_expense' }],
  ['KDV ne kadar', { kind: 'question', topic: 'vat' }],
  ['açık faturalar', { kind: 'question', topic: 'open_invoices' }],
]

/** Sentences it must refuse: nothing in them may become a record. */
const REFUSED: string[] = [
  'merhaba',
  '100 USD',
  'ABC',
  "yarın ABC'den 100 USD gelecek",
  "ABC'den 100 USD gelmedi",
  "ABC'den 100 USD geldi mi?",
  'Hetzner faturası geldi',
  'faturayı iptal et',
  "Hetzner'e ödeme yapacağız",
  'hava nasıl',
  '',
]

describe('parse: what it understands', () => {
  for (const [sentence, want] of UNDERSTOOD) {
    it(sentence, () => {
      const got = p(sentence)
      for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k as keyof Intent], v, `${k} of "${sentence}"`)
    })
  }
})

describe('parse: what it refuses', () => {
  for (const sentence of REFUSED) {
    it(sentence || '(boş)', () => {
      const got = p(sentence)
      assert.equal(got.kind, 'unknown')
      assert.ok(got.reason)
    })
  }
})

describe('toMinor', () => {
  it('reads Turkish, English and plain amounts', () => {
    assert.equal(toMinor('1.234,56'), 123456)
    assert.equal(toMinor('1234.56'), 123456)
    assert.equal(toMinor('1,234.56'), 123456)
    assert.equal(toMinor('12.000'), 1200000)
    assert.equal(toMinor('58,31'), 5831)
    assert.equal(toMinor('100'), 10000)
    assert.equal(toMinor('1.234.567'), 123456700)
    assert.equal(toMinor('0,5'), 50)
  })
  it('refuses what is not an amount', () => {
    assert.equal(toMinor('1,2345'), null)
    assert.equal(toMinor('12.34.56'), null)
    assert.equal(toMinor('0'), null)
    assert.equal(toMinor('abc'), null)
  })
})

describe('productStem', () => {
  it('drops the possessive', () => {
    assert.equal(productStem('paketi'), 'paket')
    assert.equal(productStem('aboneliği'), 'abonelik')
    assert.equal(productStem('planı'), 'plan')
    assert.equal(productStem('Pro'), 'Pro')
  })
})
