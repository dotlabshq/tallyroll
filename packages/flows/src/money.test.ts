import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { convert, fitFunctional, isRate, lineAmount, parseRate, vatSplit } from './money.ts'

describe('vatSplit', () => {
  it('100,00 inclusive at 20 % is 83,33 + 16,67', () => {
    assert.deepEqual(vatSplit(10000, 20, true), { net: 8333, vat: 1667, gross: 10000 })
  })

  it('splits inclusive amounts at every rate', () => {
    assert.deepEqual(vatSplit(10000, 0, true), { net: 10000, vat: 0, gross: 10000 })
    assert.deepEqual(vatSplit(10000, 1, true), { net: 9901, vat: 99, gross: 10000 }) // 9900,990…
    assert.deepEqual(vatSplit(10000, 10, true), { net: 9091, vat: 909, gross: 10000 }) // 9090,909…
    assert.deepEqual(vatSplit(1, 20, true), { net: 1, vat: 0, gross: 1 }) // 0,833… rounds up
    assert.deepEqual(vatSplit(11, 10, true), { net: 10, vat: 1, gross: 11 })
    assert.deepEqual(vatSplit(999_999, 20, true), { net: 833_333, vat: 166_666, gross: 999_999 }) // 833332,5 half up
  })

  it('splits exclusive amounts at every rate, half up', () => {
    assert.deepEqual(vatSplit(8333, 20, false), { net: 8333, vat: 1667, gross: 10000 }) // 1666,6
    assert.deepEqual(vatSplit(50, 1, false), { net: 50, vat: 1, gross: 51 }) // 0,5 up
    assert.deepEqual(vatSplit(49, 1, false), { net: 49, vat: 0, gross: 49 })
    assert.deepEqual(vatSplit(5, 10, false), { net: 5, vat: 1, gross: 6 })
    assert.deepEqual(vatSplit(12345, 10, false), { net: 12345, vat: 1235, gross: 13580 }) // 1234,5 up
    assert.deepEqual(vatSplit(12345, 0, false), { net: 12345, vat: 0, gross: 12345 })
  })

  it('always sums back exactly', () => {
    for (const rate of [0, 1, 10, 20]) {
      for (let a = 0; a < 30_000; a += 7) {
        for (const inc of [true, false]) {
          const s = vatSplit(a, rate, inc)
          assert.equal(s.net + s.vat, s.gross)
          assert.equal(inc ? s.gross : s.net, a)
          assert.ok(s.vat >= 0 && s.net >= 0)
          // the VAT is within half a unit of the exact figure
          const exact = inc ? (a * rate) / (100 + rate) : (a * rate) / 100
          assert.ok(Math.abs(s.vat - exact) <= 0.5 + 1e-9, `${a} at ${rate} ${inc}: ${s.vat} vs ${exact}`)
        }
      }
    }
  })

  it('refuses floats and negatives', () => {
    assert.throws(() => vatSplit(10.5, 20, true))
    assert.throws(() => vatSplit(-1, 20, true))
    assert.throws(() => vatSplit(100, 7.5, true))
  })
})

describe('rates and conversion', () => {
  it('parses a rate string and nothing else', () => {
    assert.equal(parseRate(' 34.5612 '), '34.5612')
    assert.equal(parseRate('34'), '34')
    assert.equal(parseRate('34,56'), null)
    assert.equal(parseRate('-1'), null)
    assert.equal(parseRate('1e3'), null)
    assert.equal(parseRate('0'), null)
    assert.equal(parseRate('0.00000000'), null)
    assert.equal(parseRate('1.123456789'), null)
    assert.equal(parseRate(34.56), null)
    assert.ok(isRate('0.00000001'))
  })

  it('converts with integers, half up', () => {
    assert.equal(convert(2000, '34.5612'), 69122) // 69122,4
    assert.equal(convert(2400, '34.5612'), 82947) // 82946,88
    assert.equal(convert(1, '0.5'), 1)
    assert.equal(convert(3, '0.5'), 2)
    assert.equal(convert(0, '34.5'), 0)
    // a float would lose this: 9 007 199 254 740 991 is the largest safe integer
    assert.equal(convert(123_456_789_012, '34.56123456'), Number((123_456_789_012n * 3456123456n * 2n + 10n ** 8n) / (2n * 10n ** 8n)))
    assert.throws(() => convert(1.5, '2'))
    assert.throws(() => convert(100, '2,5'))
  })

  it('multiplies quantities exactly where floating point would not', () => {
    assert.equal(lineAmount(3, 10000), 30000)
    assert.equal(lineAmount(1.5, 333), 500) // 499,5
    assert.equal(lineAmount(1.005, 100), 101) // 100,5 exactly; Math.round(1.005 * 100) is 100
    assert.equal(Math.round(1.005 * 100), 100)
    assert.equal(lineAmount(0, 100), null)
    assert.equal(lineAmount(1e-7, 100), null)
  })

  it('fits functional parts so the total stays within the ledger tolerance', () => {
    // one or two parts: plain conversion, the remainder on the total
    assert.deepEqual(fitFunctional([2000, 400], '34.5612'), { parts: [69122, 13824], total: 82946 })
    // five half-units: converted one by one they make 5, the whole makes 3 (2,5 up)
    const f = fitFunctional([1, 1, 1, 1, 1], '0.5')
    assert.equal(f.total, 3)
    assert.equal(f.total, convert(5, '0.5'))
    for (const p of f.parts) assert.ok(Math.abs(p - convert(1, '0.5')) <= 1)
  })

  it('keeps every fitted part within one unit and the total within one unit, whatever the rate', () => {
    let seed = 7
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n)
    for (let k = 0; k < 2000; k++) {
      const parts = Array.from({ length: 1 + rnd(8) }, () => 1 + rnd(500_000))
      const rate = `${rnd(60)}.${String(rnd(10 ** 8)).padStart(8, '0')}`
      if (!isRate(rate)) continue
      const f = fitFunctional(parts, rate)
      assert.equal(f.total, f.parts.reduce((s, v) => s + v, 0))
      assert.ok(Math.abs(f.total - convert(parts.reduce((s, v) => s + v, 0), rate)) <= 1)
      parts.forEach((p, i) => assert.ok(Math.abs(f.parts[i]! - convert(p, rate)) <= 1))
    }
  })
})
