// Money arithmetic. Every amount is an integer of minor units (kuruş, cents); every rate and every
// quantity is a decimal string worked on as a BigInt. No float ever touches money: `34.56 * 100`
// is not `3456` in binary floating point, and a ledger that rounds by accident is not a ledger.
// Rounding is half up throughout (amounts here are never negative).

/** A rate: digits, optionally a point and at most eight decimals (ledger-service ADR 0002). */
export const RATE_PATTERN = /^\d{1,12}(\.\d{1,8})?$/

/** A quantity as written: digits, optionally a point and at most six decimals. */
const QUANTITY_PATTERN = /^\d{1,9}(\.\d{1,6})?$/

interface Decimal {
  num: bigint
  scale: bigint
}

function decimal(s: string): Decimal {
  const [int, frac = ''] = s.split('.')
  return { num: BigInt(int! + frac), scale: 10n ** BigInt(frac.length) }
}

/** `n / d` rounded half up, for n ≥ 0 and d > 0. */
function divHalfUp(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d)
}

/** Is this a usable rate: well formed and above zero. */
export function isRate(rate: unknown): rate is string {
  return typeof rate === 'string' && RATE_PATTERN.test(rate) && decimal(rate).num > 0n
}

/**
 * A rate as the ledger stores it, or null when it is not one. Accepts a trimmed decimal string
 * with a point (`"34.5612"`); a comma, a sign, an exponent or more than eight decimals is refused,
 * never reinterpreted.
 */
export function parseRate(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const s = input.trim()
  return isRate(s) ? s : null
}

/** `minor` (minor units of a foreign currency) at `rate`, in functional minor units, half up. */
export function convert(minor: number, rate: string): number {
  assertMinor(minor)
  if (!isRate(rate)) throw new RangeError(`not a rate: ${rate}`)
  const { num, scale } = decimal(rate)
  return Number(divHalfUp(BigInt(minor) * num, scale))
}

/**
 * The other way: `functional` minor units at `rate` (functional per one foreign unit), in minor
 * units of the foreign currency, half up. A payment in the functional currency settling a foreign
 * invoice is converted with it.
 */
export function convertBack(functional: number, rate: string): number {
  assertMinor(functional)
  if (!isRate(rate)) throw new RangeError(`not a rate: ${rate}`)
  const { num, scale } = decimal(rate)
  return Number(divHalfUp(BigInt(functional) * scale, num))
}

/**
 * The rate at which `amount` foreign minor units are worth `functional` functional minor units,
 * as a rate string with eight decimals (trailing zeros dropped), half up. Converting `amount` back
 * at it lands within one minor unit of `functional` for any amount below 10^8.
 */
export function rateOf(functional: number, amount: number): string {
  assertMinor(functional)
  assertMinor(amount)
  if (amount === 0) throw new RangeError('no rate for a zero amount')
  const q = divHalfUp(BigInt(functional) * 100000000n, BigInt(amount))
  const int = q / 100000000n
  const frac = String(q % 100000000n).padStart(8, '0').replace(/0+$/, '')
  return frac ? `${int}.${frac}` : String(int)
}

/** A quantity as a decimal string, or null when it is not a positive number we can multiply exactly. */
export function quantityString(q: unknown): string | null {
  if (typeof q !== 'number' || !Number.isFinite(q) || q <= 0) return null
  const s = String(q)
  return QUANTITY_PATTERN.test(s) ? s : null
}

/** `quantity × unit` in minor units, exact and half up. Null when the quantity is not usable. */
export function lineAmount(quantity: number, unit: number): number | null {
  assertMinor(unit)
  const q = quantityString(quantity)
  if (!q) return null
  const { num, scale } = decimal(q)
  return Number(divHalfUp(num * BigInt(unit), scale))
}

export interface VatSplit {
  net: number
  vat: number
  gross: number
}

/**
 * The VAT in one line. `amount` is the line's total in minor units, `ratePct` an integer percent.
 * Exclusive: the amount is the net and the VAT is `net × rate / 100`, half up. Inclusive: the
 * amount is the gross, the net is `gross × 100 / (100 + rate)`, half up, and the VAT is what is
 * left, so `net + vat === gross` always (100,00 inclusive at 20 % is 83,33 + 16,67).
 */
export function vatSplit(amount: number, ratePct: number, includesVat: boolean): VatSplit {
  assertMinor(amount)
  if (!Number.isInteger(ratePct) || ratePct < 0) throw new RangeError(`not a VAT rate: ${ratePct}`)
  const a = BigInt(amount)
  const r = BigInt(ratePct)
  if (includesVat) {
    const net = Number(divHalfUp(a * 100n, 100n + r))
    return { net, vat: amount - net, gross: amount }
  }
  const vat = Number(divHalfUp(a * r, 100n))
  return { net: amount, vat, gross: amount + vat }
}

/**
 * Functional values for several foreign amounts at one rate, and the total they make.
 *
 * Each part is converted on its own (`convert`), and the total is their sum, so the entry
 * balances to the minor unit by construction. ledger-service accepts a foreign line whose
 * functional value is within one minor unit of `round_half_up(amount × rate)`; the total line
 * (the receivable of a sale, the bank line of a payment) carries the rounding remainder, and with
 * one or two parts that remainder is always within that tolerance. With more parts it could
 * exceed it, so then the parts are re-fitted by largest remainder: each part becomes the floor or
 * the ceiling of its exact value (still within one unit of its own rounding) and they sum to
 * `convert(Σ parts)` exactly.
 */
export function fitFunctional(parts: number[], rate: string): { parts: number[]; total: number } {
  const converted = parts.map((p) => convert(p, rate))
  const sum = converted.reduce((s, v) => s + v, 0)
  const target = convert(parts.reduce((s, p) => s + p, 0), rate)
  if (Math.abs(sum - target) <= 1) return { parts: converted, total: sum }
  const { num, scale } = decimal(rate)
  const exact = parts.map((p, i) => ({ i, floor: (BigInt(p) * num) / scale, frac: (BigInt(p) * num) % scale }))
  let need = BigInt(target) - exact.reduce((s, e) => s + e.floor, 0n)
  const order = [...exact].sort((a, b) => (b.frac > a.frac ? 1 : b.frac < a.frac ? -1 : a.i - b.i))
  const out = exact.map((e) => e.floor)
  for (const e of order) {
    if (need <= 0n) break
    if (e.frac === 0n) continue
    out[e.i]! += 1n
    need -= 1n
  }
  const fitted = out.map(Number)
  return { parts: fitted, total: fitted.reduce((s, v) => s + v, 0) }
}

export const isMinor = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

function assertMinor(n: number): void {
  if (!isMinor(n)) throw new RangeError(`not an amount of minor units: ${n}`)
}
