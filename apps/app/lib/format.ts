// Money is integer kuruş everywhere below the screen; this is the only place it becomes text.

const tl = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 1234567 → "12.345,67". Zero is shown as an empty cell where `blankZero` is set. */
export function kurus(n: number, blankZero = false): string {
  if (blankZero && n === 0) return ''
  return tl.format(n / 100)
}

/** A foreign amount in minor units with its currency: 100000, 'USD' → "1.000,00 USD". */
export function foreign(amount: number, currency: string): string {
  return `${tl.format(amount / 100)} ${currency}`
}

/** "34.25" → "34,25". A rate stays a decimal string; it is never turned into a float sum. */
export function rate(r: string): string {
  return r.replace('.', ',')
}

/** Per-currency balances (debit-positive minor units) as one short line. */
export function currencyBalances(b: Record<string, number> | undefined): string {
  if (!b) return ''
  return Object.entries(b)
    .map(([c, v]) => foreign(v, c))
    .join(' · ')
}

export function trDate(iso: string): string {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

export const SOURCE_LABEL: Record<string, string> = {
  bank: 'Banka',
  invoice_out: 'Satış faturası',
  invoice_in: 'Alış faturası',
  manual: 'Elle',
  opening: 'Açılış',
}

/** A service's timestamp (epoch ms, or seconds) as a Turkish date. */
export function trTime(t: number | null | undefined): string {
  if (!t) return ''
  const ms = t < 1e12 ? t * 1000 : t
  return new Date(ms).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' })
}

/** Minor units with their currency, TRY as "TL": 1234567, 'TRY' → "12.345,67 TL". */
export function money(cents: number | null | undefined, currency: string | null | undefined): string {
  if (cents == null) return ''
  const c = (currency ?? 'TRY').toUpperCase()
  return `${tl.format(cents / 100)} ${c === 'TRY' ? 'TL' : c}`
}
