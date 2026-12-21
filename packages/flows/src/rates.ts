// Exchange rates from the Central Bank of the Republic of Turkey (TCMB). Its daily bulletin is a
// public XML file per business day (https://www.tcmb.gov.tr/kurlar/YYYYMM/DDMMYYYY.xml, today's
// also at /kurlar/today.xml), announced at 15:30. Turkish practice (VUK 280) converts a foreign
// currency invoice at the TCMB forex buying rate in force on its date, which is the bulletin
// announced on the last business day *before* that date. The agent has no internet; tallyroll's
// server fetches the bulletin and gives it the rate (tallyroll_exchange_rate, the Kurlar page).
// Rates stay decimal strings, as ledger lines take them.

export interface TcmbRate {
  code: string
  name: string
  /** Units the prices are for (JPY: 100). */
  unit: number
  forex_buying: string | null
  forex_selling: string | null
  banknote_buying: string | null
  banknote_selling: string | null
}

export interface TcmbBulletin {
  /** YYYY-MM-DD the bulletin was announced. */
  announced_on: string
  bulletin_no: string | null
  rates: Record<string, TcmbRate>
}

const tag = (block: string, name: string): string | null => {
  const m = new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(block)
  return m && m[1] ? m[1] : null
}

/** Reads a TCMB bulletin. Throws on anything that is not one. */
export function parseTcmb(xml: string): TcmbBulletin {
  const head = /<Tarih_Date[^>]*\sDate="(\d{2})\/(\d{2})\/(\d{4})"[^>]*>/.exec(xml)
  if (!head) throw new Error('not a TCMB bulletin')
  const [, mm, dd, yyyy] = head
  const no = /Bulten_No="([^"]*)"/.exec(head[0])?.[1] ?? null
  const rates: Record<string, TcmbRate> = {}
  for (const m of xml.matchAll(/<Currency\b[^>]*\bCurrencyCode="([A-Z]{3})"[^>]*>([\s\S]*?)<\/Currency>/g)) {
    const [, code, block] = m
    rates[code!] = {
      code: code!,
      name: tag(block!, 'Isim') ?? code!,
      unit: Number(tag(block!, 'Unit') ?? 1) || 1,
      forex_buying: tag(block!, 'ForexBuying'),
      forex_selling: tag(block!, 'ForexSelling'),
      banknote_buying: tag(block!, 'BanknoteBuying'),
      banknote_selling: tag(block!, 'BanknoteSelling'),
    }
  }
  return { announced_on: `${yyyy}-${mm}-${dd}`, bulletin_no: no, rates }
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** The archive address of the bulletin announced on `date` (YYYY-MM-DD). */
export function tcmbUrl(date: string): string {
  const [y, m, d] = date.split('-')
  return `https://www.tcmb.gov.tr/kurlar/${y}${m}/${d}${m}${y}.xml`
}

export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

export interface RateAnswer {
  /** The date asked about. */
  date: string
  /** When the bulletin used was announced (the last business day before `date`, or on it). */
  announced_on: string
  bulletin_no: string | null
  source: 'TCMB'
  rate: TcmbRate
}

export type RateProblem = 'bad_date' | 'future_date' | 'unknown_currency' | 'no_bulletin' | 'unreachable'

export class RateError extends Error {
  readonly code: RateProblem
  constructor(code: RateProblem, message: string) {
    super(message)
    this.code = code
    this.name = 'RateError'
  }
}

/**
 * The TCMB rate for `currency` on `date`. `in_force` (the default) takes the bulletin announced on
 * the last business day before `date`: the rate that date's invoice is converted at. `announced`
 * takes the bulletin announced on `date` itself, or the last one before it. Walks back over
 * weekends and holidays (TCMB answers 404 on those), at most two weeks.
 */
export async function tcmbRate(
  currency: string,
  date: string,
  o: { mode?: 'in_force' | 'announced'; fetch?: typeof fetch; today?: string; cache?: Map<string, TcmbBulletin | null> } = {},
): Promise<RateAnswer> {
  if (!isDate(date)) throw new RateError('bad_date', `not a date: ${date} (YYYY-MM-DD)`)
  const today = o.today ?? ymd(new Date())
  if (date > today) throw new RateError('future_date', `${date} is in the future; TCMB has no rate for it yet`)
  const code = currency.toUpperCase()
  const doFetch = o.fetch ?? fetch
  const cache = o.cache
  const day = new Date(`${date}T00:00:00Z`)
  if ((o.mode ?? 'in_force') === 'in_force') day.setUTCDate(day.getUTCDate() - 1)
  for (let i = 0; i < 15; i++, day.setUTCDate(day.getUTCDate() - 1)) {
    const d = ymd(day)
    let b = cache?.get(d)
    if (b === undefined) {
      let res: Response
      try {
        res = await doFetch(tcmbUrl(d), { signal: AbortSignal.timeout(8000) })
      } catch (e) {
        throw new RateError('unreachable', `TCMB did not answer: ${(e as Error).message}`)
      }
      if (res.status === 404) b = null
      else if (!res.ok) throw new RateError('unreachable', `TCMB answered ${res.status}`)
      else b = parseTcmb(await res.text())
      // Past days do not change; today's file may still be published later.
      if (d < today) cache?.set(d, b)
    }
    if (!b) continue
    const rate = b.rates[code]
    if (!rate) throw new RateError('unknown_currency', `TCMB does not publish ${code}`)
    return { date, announced_on: b.announced_on, bulletin_no: b.bulletin_no, source: 'TCMB', rate }
  }
  throw new RateError('no_bulletin', `no TCMB bulletin in the two weeks before ${date}`)
}
