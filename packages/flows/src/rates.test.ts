import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseTcmb, RateError, tcmbRate, tcmbUrl } from './rates.ts'

const bulletin = (date: string, usd: string) => {
  const [y, m, d] = date.split('-')
  return `<?xml version="1.0" encoding="UTF-8"?>
<Tarih_Date Tarih="${d}.${m}.${y}" Date="${m}/${d}/${y}"  Bulten_No="2026/219" >
  <Currency CrossOrder="0" Kod="USD" CurrencyCode="USD">
    <Unit>1</Unit><Isim>ABD DOLARI</Isim>
    <ForexBuying>${usd}</ForexBuying><ForexSelling>50.4936</ForexSelling>
    <BanknoteBuying>50.3676</BanknoteBuying><BanknoteSelling>50.5694</BanknoteSelling>
  </Currency>
  <Currency CrossOrder="9" Kod="JPY" CurrencyCode="JPY">
    <Unit>100</Unit><Isim>JAPON YENİ</Isim>
    <ForexBuying>32.1</ForexBuying><ForexSelling>32.3</ForexSelling><BanknoteBuying/><BanknoteSelling/>
  </Currency>
</Tarih_Date>`
}

/** A TCMB stand-in: the bulletins it has, 404 for the rest. */
const tcmb = (days: Record<string, string>) => {
  const asked: string[] = []
  const f = (async (url: string) => {
    asked.push(url)
    const day = Object.keys(days).find((d) => url === tcmbUrl(d))
    return day ? new Response(bulletin(day, days[day]!), { status: 200 }) : new Response('', { status: 404 })
  }) as unknown as typeof fetch
  return { f, asked }
}

describe('TCMB rates', () => {
  it('reads a bulletin: date, number, prices as strings, units', () => {
    const b = parseTcmb(bulletin('2026-11-20', '50.4028'))
    assert.equal(b.announced_on, '2026-11-20')
    assert.equal(b.bulletin_no, '2026/219')
    assert.equal(b.rates['USD']!.forex_buying, '50.4028')
    assert.equal(b.rates['JPY']!.unit, 100)
    assert.equal(b.rates['JPY']!.banknote_buying, null)
  })

  it('builds the archive address', () => {
    assert.equal(tcmbUrl('2026-11-20'), 'https://www.tcmb.gov.tr/kurlar/202611/20112026.xml')
  })

  it('gives the rate in force: the bulletin announced before the date, over a weekend', async () => {
    const { f } = tcmb({ '2026-11-20': '50.4028', '2026-11-19': '50.1' })
    // Monday 23rd: Sunday and Saturday have no bulletin, Friday 20th's is in force.
    const r = await tcmbRate('usd', '2026-11-23', { fetch: f, today: '2026-11-23' })
    assert.equal(r.announced_on, '2026-11-20')
    assert.equal(r.rate.forex_buying, '50.4028')
    // Friday 20th itself: Thursday's.
    assert.equal((await tcmbRate('USD', '2026-11-20', { fetch: f, today: '2026-11-23' })).announced_on, '2026-11-19')
  })

  it('gives the bulletin announced on the date when asked', async () => {
    const { f } = tcmb({ '2026-11-20': '50.4028' })
    assert.equal((await tcmbRate('USD', '2026-11-20', { fetch: f, mode: 'announced', today: '2026-11-21' })).announced_on, '2026-11-20')
  })

  it('remembers past days and asks again for today', async () => {
    const { f, asked } = tcmb({ '2026-11-20': '50.4028' })
    const cache = new Map()
    await tcmbRate('USD', '2026-11-21', { fetch: f, today: '2026-11-23', cache })
    await tcmbRate('USD', '2026-11-21', { fetch: f, today: '2026-11-23', cache })
    assert.equal(asked.length, 1)
  })

  it('refuses a future date, a bad date and a currency TCMB does not publish', async () => {
    const { f } = tcmb({ '2026-11-20': '50.4028' })
    await assert.rejects(tcmbRate('USD', '2026-12-01', { fetch: f, today: '2026-11-21' }), (e: RateError) => e.code === 'future_date')
    await assert.rejects(tcmbRate('USD', '21.11.2026', { fetch: f }), (e: RateError) => e.code === 'bad_date')
    await assert.rejects(tcmbRate('XYZ', '2026-11-21', { fetch: f, today: '2026-11-21' }), (e: RateError) => e.code === 'unknown_currency')
  })

  it('says so when TCMB cannot be reached', async () => {
    const f = (async () => { throw new Error('ENOTFOUND') }) as unknown as typeof fetch
    await assert.rejects(tcmbRate('USD', '2026-11-21', { fetch: f, today: '2026-11-21' }), (e: RateError) => e.code === 'unreachable')
  })
})
