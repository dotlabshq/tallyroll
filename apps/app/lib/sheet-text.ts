// Yeşil şerit's words (decision 19): every Turkish sentence the home writes, generated from the
// sheet's numbers and codes (`@tallyroll/flows`' `buildSheet`). Pure: no I/O, no clock, no React,
// and no arithmetic on money: a sentence only picks, compares and words figures the sheet already
// has (a month's inflow, a cell's previous value, the largest trail of a month), it never adds
// or subtracts them. Safe to import from client components; tested by sheet-text.test.ts.

import type { CariStanding, DayState, Money, Month, MonthState, Question, Sheet, SheetFilter, StationCode, Trail, TrailKind } from '@tallyroll/flows'

// ── calendar ────────────────────────────────────────────────────────────────────────────────────

export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'] as const
const MONTH_LOC = ["Ocak'ta", "Şubat'ta", "Mart'ta", "Nisan'da", "Mayıs'ta", "Haziran'da", "Temmuz'da", "Ağustos'ta", "Eylül'de", "Ekim'de", "Kasım'da", "Aralık'ta"] as const
const MONTH_ABL = ["Ocak'tan", "Şubat'tan", "Mart'tan", "Nisan'dan", "Mayıs'tan", "Haziran'dan", "Temmuz'dan", "Ağustos'tan", "Eylül'den", "Ekim'den", "Kasım'dan", "Aralık'tan"] as const
export const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'] as const
export const WEEKDAYS_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'] as const

const mi = (mm: string) => Number(mm.slice(5, 7)) - 1

/** "2026-11" → "Kasım". */
export const monthName = (mm: string) => MONTHS[mi(mm)] ?? mm
/** "2026-11" → "Kasım'da". */
export const monthLoc = (mm: string) => MONTH_LOC[mi(mm)] ?? mm
/** "2026-11" → "Kasım'dan". */
export const monthAbl = (mm: string) => MONTH_ABL[mi(mm)] ?? mm

/** The weekday of a YYYY-MM-DD date (0 = Sunday), read as a calendar date (no time zone). */
export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** "2026-11-17" → "17 Kasım"; with the year when `year` is set or it is another year than `thisYear`. */
export function dayLabel(date: string, o: { year?: boolean; thisYear?: number } = {}): string {
  const y = Number(date.slice(0, 4))
  const d = Number(date.slice(8, 10))
  const showYear = o.year || (o.thisYear !== undefined && o.thisYear !== y)
  return `${d} ${MONTHS[mi(date.slice(0, 7))] ?? ''}${showYear ? ` ${y}` : ''}`
}

/** "2026-11-17" → "17 Kas". */
export const dayShort = (date: string) => `${Number(date.slice(8, 10))} ${(MONTHS[mi(date.slice(0, 7))] ?? '').slice(0, 3)}`

/** The day before / after a YYYY-MM-DD date. Calendar steps only. */
export function addDays(date: string, n: number): string {
  const t = new Date(`${date}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/** A run of months: three or more in a row as "Ocak–Eylül", otherwise a list ("Mart ve Mayıs"). */
export function monthRun(months: string[]): string {
  if (!months.length) return ''
  const s = [...months].sort()
  const idx = s.map((m) => Number(m.slice(0, 4)) * 12 + mi(m))
  const parts: string[] = []
  for (let i = 0; i < s.length; ) {
    let j = i
    while (j + 1 < s.length && idx[j + 1] === idx[j]! + 1) j++
    if (j - i >= 2) parts.push(`${monthName(s[i]!)}–${monthName(s[j]!)}`)
    else for (let k = i; k <= j; k++) parts.push(monthName(s[k]!))
    i = j + 1
  }
  return list(parts)
}

/** "a", "a ve b", "a, b ve c". */
export function list(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} ve ${parts.at(-1)}`
}

// ── numbers and suffixes ────────────────────────────────────────────────────────────────────────

/**
 * The third-person possessive after a number, as it is read aloud: 1'i, 2'si, 3'ü, 6'sı, 9'u,
 * 10'u, 40'ı, 100'ü, 1000'i. "12 cari, 3'ü gecikti".
 */
export function possessive(n: number): string {
  const a = Math.abs(Math.trunc(n))
  const ONES = ["'ı", "'i", "'si", "'ü", "'ü", "'i", "'sı", "'si", "'i", "'u"] // 0 sıfır, 1 bir, … 9 dokuz
  const TENS = ['', "'u", "'si", "'u", "'ı", "'si", "'ı", "'i", "'i", "'ı"] // on, yirmi, otuz, kırk, elli, altmış, yetmiş, seksen, doksan
  if (a === 0) return `${n}'ı`
  if (a % 10) return `${n}${ONES[a % 10]}`
  if (a % 100) return `${n}${TENS[(a % 100) / 10]}`
  if (a % 1000) return `${n}'ü` // yüz
  if (a % 1_000_000) return `${n}'i` // bin
  return `${n}'u` // milyon
}

// ── money ───────────────────────────────────────────────────────────────────────────────────────

const NF = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const MINUS = '−'

/** The currency as the screen writes it: TRY is "TL". */
export const cur = (c: string) => (c.toUpperCase() === 'TRY' ? 'TL' : c.toUpperCase())

/** Minor units without the currency: 123456 → "1.234,56", −5000 → "−50,00"; `signed` adds "+". */
export function amount(minor: number, o: { signed?: boolean } = {}): string {
  const s = NF.format(Math.abs(minor) / 100)
  return minor < 0 ? `${MINUS}${s}` : o.signed && minor > 0 ? `+${s}` : s
}

/** Minor units with the currency: 123456, 'TRY' → "1.234,56 TL". */
export function money(minor: number, currency: string, o: { signed?: boolean } = {}): string {
  return `${amount(minor, o)} ${cur(currency)}`
}

/** A Money map's currencies in screen order: the functional currency (TRY) first, then by code. */
export function currencies(m: Money | undefined, functional = 'TRY'): string[] {
  return Object.keys(m ?? {}).sort((a, b) => (a === functional ? -1 : b === functional ? 1 : a.localeCompare(b)))
}

/**
 * A Money map as words: "1.234,56 TL ve 100,00 USD". Zero currencies are left out; when every one
 * is zero it says zero in the functional currency (or in `only`, a currency filter).
 */
export function moneyWords(m: Money | undefined, o: { functional?: string; joiner?: string; signed?: boolean; only?: string } = {}): string {
  const f = o.functional ?? 'TRY'
  const cs = currencies(m, f).filter((c) => (!o.only || c === o.only) && (m?.[c] ?? 0) !== 0)
  if (!cs.length) return money(0, o.only ?? f)
  return cs.map((c) => money(m![c]!, c, o.signed ? { signed: true } : {})).join(o.joiner ?? ' ve ')
}

/** Whether a Money map holds anything but zeros. */
export const hasMoney = (m: Money | undefined) => Object.values(m ?? {}).some((v) => v !== 0)

// ── states, stations, kinds ─────────────────────────────────────────────────────────────────────

/** A day's state in words (the stripe's screen-reader text and L3's header). */
export const DAY_WORD: Record<DayState, string> = {
  green: 'Her şey açıklandı.',
  amber: 'Sizi bekliyor.',
  blank: 'Hareket yok.',
  future: 'Henüz gelmedi.',
}

/** A month's state, as the L0 pill and the band say it. The current month is "bu ay" / "açık". */
export function monthStateWord(state: MonthState, current = false): string {
  if (current && state !== 'sealed') return 'açık'
  return { sealed: 'mühürlü', awaiting_seal: 'mühür bekliyor', open: 'açık', future: 'gelecek' }[state]
}

/** Where a money event stops, per kind. */
export function stationName(code: StationCode, kind: TrailKind): string {
  switch (code) {
    case 'recorded':
      return kind === 'expense' ? 'Fatura geldi' : 'Satış yazıldı'
    case 'invoiced':
      return 'Fatura kesildi'
    case 'paid':
      return kind === 'expense' ? 'Ödendi' : kind === 'bank' ? 'Ödeme kaydedildi' : 'Para geldi'
    case 'in_bank':
      return 'Bankada görüldü'
    case 'in_books':
      return 'Deftere işlendi'
    case 'sealed':
      return 'Mühürlendi'
  }
}

export const KIND_WORD: Record<TrailKind, string> = {
  sale: 'satış izi',
  expense: 'gider izi',
  bank: 'banka izi',
  entry: 'fiş',
}

/** The pack's expense kinds (`tr`'s stable codes), as the L0 sub-rows name them. */
export const EXPENSE_KIND: Record<string, { name: string; desc: string; loc: string }> = {
  infrastructure: { name: 'Sunucu ve yazılım', desc: 'Sunucu, alan adı, yazılım abonelikleri.', loc: 'sunucu ve yazılımda' },
  people: { name: 'Personel', desc: 'Maaş, SGK işveren payı, personel giderleri.', loc: 'personelde' },
  tax: { name: 'Vergi ve SGK', desc: 'Vergi, SGK ve KDV ödemeleri.', loc: 'vergi ve SGK’da' },
  suppliers: { name: 'Tedarikçiler', desc: 'Satıcılara yapılan ödemeler.', loc: 'tedarikçilerde' },
  other: { name: 'Diğer', desc: 'Ortaklar, kredi ve kalan her şey.', loc: 'diğer giderlerde' },
}
export const kindName = (k: string) => EXPENSE_KIND[k]?.name ?? k

/** Who a trail waits on, as a short phrase for its chip and its "Şu an" line. */
export function holderWord(t: Pick<Trail, 'holder'>): string {
  switch (t.holder) {
    case 'you':
      return 'sizde'
    case 'customer':
      return 'müşteride'
    case 'accountant':
      return 'mali müşavirde'
    case 'agent':
      return 'ajanda'
    default:
      return ''
  }
}

/** The first station not done: the one the trail waits at. */
export const waitingStation = (t: Pick<Trail, 'stations'>) => t.stations.find((s) => !s.done)

/** "Şu an: …" for L3. */
export function nowLine(t: Trail, sealedMonth: boolean): string {
  const w = waitingStation(t)
  if (t.holder === 'you') return `Sizde: ${t.question ? questionText(t.question) : 'bir karar bekliyor'}`
  if (t.holder === 'customer') return `Müşteride: ödeme bekleniyor${t.due ? ` (vade ${dayLabel(t.due)})` : ''}.`
  if (t.holder === 'accountant') return 'Mali müşavirde: ay bitti, mühür bekleniyor.'
  if (w) return `Kimsede değil. Sırada: ${stationName(w.code, t.kind).toLocaleLowerCase('tr-TR')}.`
  return sealedMonth ? 'Tamamlandı; ay mühürlü.' : 'Tamamlandı.'
}

/** Three-or-more-step progress for a screen reader: "6 adımdan 4'ü tamam". */
export function stepsWord(t: Pick<Trail, 'stations'>): string {
  const done = t.stations.filter((s) => s.done).length
  return `${t.stations.length} adımdan ${possessive(done)} tamam`
}

// ── questions ───────────────────────────────────────────────────────────────────────────────────

/** The question in plain Turkish. */
export function questionText(q: Question, o: { invoiceNo?: string | number | null } = {}): string {
  switch (q.kind) {
    case 'flagged_entry':
      return q.text ? sentence(q.text) : 'Bu kayıt işaretli: doğru mu?'
    case 'unposted_invoice':
      return `Fatura ${o.invoiceNo ?? ''} deftere işlenmedi.`.replace('Fatura  ', 'Fatura ')
    case 'unmatched_movement':
      return `Bankada bir hareket var${q.text ? `: “${q.text}”` : ''}. Bu ne?`
  }
}

/** The slip's short title (the Asistan queue, the "Sizde" tray). */
export function questionTitle(q: Question, who?: string): string {
  const head = who || (q.kind === 'unposted_invoice' ? 'Fatura' : q.kind === 'unmatched_movement' ? 'Banka hareketi' : 'İşaretli kayıt')
  return `${dayShort(q.date)} · ${head}${q.amount ? ` · ${money(Math.abs(q.amount), q.currency ?? 'TRY')}` : ''}`
}

/** A record's own words as a sentence: first letter up, a full stop at the end. */
export function sentence(s: string): string {
  const t = s.trim()
  if (!t) return t
  const up = t[0]!.toLocaleUpperCase('tr-TR') + t.slice(1)
  return /[.!?…]$/.test(up) ? up : `${up}.`
}

// ── filters ─────────────────────────────────────────────────────────────────────────────────────

/** An active filter in words: "Cari 3 · USD · gelen". */
export function filterWords(f: SheetFilter, cariName?: string): string {
  const a: string[] = []
  if (f.cari_id) a.push(cariName ?? 'bir cari')
  if (f.currency) a.push(cur(f.currency))
  if (f.direction) a.push(f.direction === 'in' ? 'gelen' : 'giden')
  return a.join(' · ')
}

// ── the year grid's sentences ───────────────────────────────────────────────────────────────────

export type RowKey = 'inflow' | 'outflow' | 'bank' | 'receivable' | 'payable' | 'vat'

export const ROW_HEAD: Record<RowKey, { name: string; desc: string; unit: string }> = {
  inflow: { name: 'Gelen para', desc: 'Dışarıdan kasaya ve bankaya giren para.', unit: 'giriş' },
  outflow: { name: 'Giden para', desc: 'Kasadan ve bankadan dışarı çıkan para.', unit: 'çıkış' },
  bank: { name: 'Banka', desc: 'Ay sonu kasa ve banka; para birimleri ayrı.', unit: 'hareket' },
  receivable: { name: 'Size borçlu olanlar', desc: 'Ay sonunda alıcılardaki bakiye.', unit: 'cari' },
  payable: { name: 'Sizin ödeyecekleriniz', desc: 'Ay sonunda satıcılara olan borç.', unit: 'cari' },
  vat: { name: 'KDV', desc: 'Hesaplanan eksi indirilecek KDV; ertesi ayın 28’inde beyan.', unit: 'kayıt' },
}

/** What a cell says when the sheet gives it no sentence. */
export function noSummary(state: MonthState, quarter: boolean, currentQuarter = false): string {
  if (state === 'future') return 'Henüz gelmedi · kurşun kalem'
  if (quarter) return currentQuarter ? 'Çeyrek bitince özetlenir' : 'Çeyrek mühürlenince özetlenir'
  return 'Özet mühürden sonra yazılır'
}

/** The largest single trail of a month by functional value, in (money in) or out. A pick, not a sum. */
export function largestTrail(sheet: Sheet, mm: string, dir: 'in' | 'out'): Trail | undefined {
  let best: Trail | undefined
  for (const t of Object.values(sheet.trails)) {
    if (t.date.slice(0, 7) !== mm || t.kind === 'entry') continue
    const v = dir === 'in' ? t.functional : -t.functional
    if (v <= 0) continue
    if (!best || v > (dir === 'in' ? best.functional : -best.functional)) best = t
  }
  return best
}

/** The cari with the largest balance on a side at a month's end (or today), from the sheet's balance rows. */
export function largestCari(sheet: Sheet, at: string, side: 'receivable' | 'payable'): string | undefined {
  let best: { id: string; v: number } | undefined
  for (const r of sheet.balances ?? []) {
    if (r.at !== at || r.side !== side || !r.cari_id || r.functional <= 0) continue
    if (!best || r.functional > best.v) best = { id: r.cari_id, v: r.functional }
  }
  return best ? sheet.caris.find((c) => c.id === best.id)?.name : undefined
}

const trailWho = (t: Trail) => t.cari_name || t.title

export interface CellContext {
  sheet: Sheet
  month: Month
  previous?: Month
  /** The month in view is today's month. */
  current: boolean
}

/**
 * One or two sentences for an L0 cell, only for the current month and sealed months (others are
 * written after the seal: `null`). Built from the month's figures; names and the largest single
 * movement are picked from the sheet, never computed.
 */
export function cellSummary(row: RowKey, c: CellContext): string | null {
  const { sheet, month: m, previous: p, current } = c
  if (!current && m.state !== 'sealed') return null
  const f = m.figures
  const fc = sheet.functional_currency
  switch (row) {
    case 'inflow': {
      if (f.inflow <= 0) return current ? 'Bu ay henüz para gelmedi.' : 'Bu ay para gelmedi.'
      const big = largestTrail(sheet, m.month, 'in')
      const late = current ? (sheet.now.overdue_caris ? ` ${sheet.now.overdue_caris} cari gecikti.` : ' Geciken cari yok.') : ''
      return `${f.inflow_items} girişle ${money(f.inflow, fc)} geldi${big ? `; en büyüğü ${trailWho(big)} (${money(big.amount, big.currency)})` : ''}.${late}`
    }
    case 'outflow': {
      if (f.outflow <= 0) return current ? 'Bu ay henüz para çıkmadı.' : 'Bu ay para çıkmadı.'
      const kinds = Object.entries(f.outflow_by_kind).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
      const top = kinds[0]
      const big = largestTrail(sheet, m.month, 'out')
      return `${money(f.outflow, fc)} çıktı${top ? `; en büyük pay ${EXPENSE_KIND[top[0]]?.loc ?? top[0]} (${money(top[1], fc)})` : ''}${
        big ? `, en büyük tek ödeme ${trailWho(big)} (${money(Math.abs(big.amount), big.currency)})` : ''
      }.`
    }
    case 'bank': {
      const was = p ? ` Geçen ay sonunda ${moneyWords(p.figures.bank, { functional: fc })} vardı.` : ''
      return current
        ? `Bugün bankada ${moneyWords(sheet.now.bank, { functional: fc })} var.${was}`
        : `Ay sonunda bankada ${moneyWords(f.bank, { functional: fc })} vardı.${was}`
    }
    case 'receivable': {
      if (f.receivable <= 0) return current ? 'Bugün size borçlu kimse yok.' : 'Ay sonunda size borçlu kimse yoktu.'
      const top = largestCari(sheet, m.month, 'receivable')
      const n = f.receivable_caris ?? 0
      return `${n ? `${n} cari ` : ''}${current ? 'ay sonu itibarıyla ' : 'ay sonunda '}size ${money(f.receivable, fc)} borçlu${top ? `; en büyüğü ${top}` : ''}.`
    }
    case 'payable': {
      if (f.payable <= 0) return current ? 'Ödenmemiş borcunuz yok.' : 'Ay sonunda ödenmemiş borç yoktu.'
      const top = largestCari(sheet, m.month, 'payable')
      const n = f.payable_caris ?? 0
      return `${n ? `${n} cariye ` : ''}${money(f.payable, fc)} ödenecek${top ? `; en büyüğü ${top}` : ''}.`
    }
    case 'vat': {
      const decl = vatDeadline(m.month)
      if (f.vat > 0) return `${f.vat_items ? `${f.vat_items} kayıttan ` : ''}${money(f.vat, fc)} KDV çıktı; beyan ${dayLabel(decl, { thisYear: sheet.year })}.`
      if (f.vat < 0) return `İndirilecek KDV fazla: ${money(-f.vat, fc)} sonraki aya devreder.`
      return 'Bu ay KDV yok.'
    }
  }
}

/** A quarter's sentence, only once all its months are sealed. */
export function quarterSummary(row: RowKey, q: { label: string; state: MonthState; value: number | Money; items: number }, fc: string): string | null {
  if (q.state !== 'sealed') return null
  const v = typeof q.value === 'number' ? money(q.value, fc) : moneyWords(q.value, { functional: fc })
  switch (row) {
    case 'inflow':
      return `${q.label} arasında ${v} geldi, ${q.items} giriş.`
    case 'outflow':
      return `${q.label} arasında ${v} çıktı, ${q.items} çıkış.`
    case 'bank':
      return `Çeyrek sonunda bankada ${v}.`
    case 'receivable':
      return q.items ? `Çeyrek sonunda ${q.items} cari size borçluydu.` : 'Çeyrek sonunda size borçlu kimse yoktu.'
    case 'payable':
      return q.items ? `Çeyrek sonunda ${q.items} cariye borç kaldı.` : 'Çeyrek sonunda borç kalmadı.'
    case 'vat':
      return `Üç ayın KDV’si ${v}; hepsi beyan edildi.`
  }
}

/** The VAT return's day for a month: the 28th of the next month. */
export function vatDeadline(mm: string): string {
  const y = Number(mm.slice(0, 4))
  const m = Number(mm.slice(5, 7))
  return m === 12 ? `${y + 1}-01-28` : `${y}-${String(m + 1).padStart(2, '0')}-28`
}

/** "Ç3" and "Tem–Eyl" for a quarter key "2026-Q3". */
export function quarterLabel(q: string): { short: string; months: string; long: string } {
  const n = Number(q.slice(-1))
  const first = MONTHS[(n - 1) * 3]!
  const last = MONTHS[(n - 1) * 3 + 2]!
  return { short: `Ç${n}`, months: `${first.slice(0, 3)}–${last.slice(0, 3)}`, long: `${first}–${last}` }
}

// ── the year, the months ────────────────────────────────────────────────────────────────────────

/** Questions dated in a month (a count of the sheet's own list). */
export const questionsIn = (sheet: Sheet, mm: string) => sheet.questions.filter((q) => q.date.slice(0, 7) === mm).length

/** The year header: "2026 · 0 ay mühürlü · yeşil seri 57 gün". */
export function yearHeader(sheet: Sheet): string {
  const sealed = sheet.months.filter((m) => m.state === 'sealed').length
  return `${sheet.year} · ${sealed} ay mühürlü · yeşil seri ${sheet.streak} gün`
}

/** The year in three sentences, from the months' figures, today's figures and the caris. */
export function yearSummary(sheet: Sheet, o: { filter?: string } = {}): string {
  const fc = sheet.functional_currency
  const todayMonth = sheet.today.slice(0, 7)
  const past = sheet.months.filter((m) => m.month <= todayMonth)
  const topIn = past.filter((m) => m.figures.inflow > 0).sort((a, b) => b.figures.inflow - a.figures.inflow)[0]
  const topOut = past.filter((m) => m.figures.outflow > 0).sort((a, b) => b.figures.outflow - a.figures.outflow)[0]
  const pre = o.filter ? `Süzgeçle (${o.filter}): ` : ''
  const bank = `bugün bankada ${moneyWords(sheet.now.bank, { functional: fc })} var`
  const s1 =
    topIn || topOut
      ? `${pre}${cap(bank)}; bu yıl en çok para ${topIn ? `${monthLoc(topIn.month)} geldi (${money(topIn.figures.inflow, fc)})` : 'henüz gelmedi'}, en çok ${
          topOut ? `${monthLoc(topOut.month)} çıktı (${money(topOut.figures.outflow, fc)})` : 'henüz çıkmadı'
        }.`
      : `${pre}${cap(bank)}; ${sheet.year} yılında henüz para hareketi yok.`

  const sealed = sheet.months.filter((m) => m.state === 'sealed').length
  const open = sheet.months.filter((m) => m.state === 'open' && m.month !== todayMonth).map((m) => m.month)
  const waiting = sheet.months.filter((m) => m.state === 'awaiting_seal' && m.month < todayMonth).map((m) => m.month)
  const qNow = questionsIn(sheet, todayMonth)
  const parts: string[] = [sealed ? `${sealed} ay mühürlü` : 'Henüz mühürlü ay yok']
  if (open.length) {
    const n = open.reduce((s, mm) => s + questionsIn(sheet, mm), 0)
    parts.push(`${monthRun(open)} ${open.length > 1 ? `arasındaki ${open.length} ayda` : 'ayında'} ${n} soru sizi bekliyor`)
  }
  if (waiting.length) parts.push(`${monthRun(waiting)} mali müşavirin mührünü bekliyor`)
  const s2 = `${parts.join('; ')}; ${monthLoc(todayMonth)} ${qNow ? `${qNow} soru var.` : 'soru yok.'}`

  const top = attentionOrder(sheet.caris, new Set()).find((c) => c.owes_us_functional > 0)
  const s3 = top
    ? `En büyük alacak ${top.name}: ${moneyWords(top.owes_us, { functional: fc })}${top.overdue_days ? `, ${top.overdue_days} gün gecikti` : ''}.`
    : 'Size borçlu kimse yok.'
  return `${s1} ${s2} ${s3}`
}

const cap = (s: string) => (s ? s[0]!.toLocaleUpperCase('tr-TR') + s.slice(1) : s)

/** L1: one line under a folded month. */
export function bandSummary(sheet: Sheet, m: Month): string {
  const fc = sheet.functional_currency
  const current = m.month === sheet.today.slice(0, 7)
  const f = m.figures
  const flows = `${money(f.inflow, fc)} geldi, ${money(f.outflow, fc)} çıktı`
  const q = questionsIn(sheet, m.month)
  if (m.state === 'future') return 'Kurşun kalem: henüz gelmedi.'
  if (current) return `Bugüne kadar ${flows}; ${q ? `${q} soru sizi bekliyor.` : 'soru yok.'}`
  if (m.state === 'open') return `${m.amber} gün sizi bekliyor (${q} soru); bu yüzden ay mühürlenemiyor. ${cap(flows)}.`
  if (m.state === 'awaiting_seal') return f.items ? `Hepsi yeşil: ${flows}. Mali müşavirin mührünü bekliyor.` : 'Hareket yok; mali müşavirin mührünü bekliyor.'
  return `${cap(flows)}; mühürlü.`
}

/** L2: the line under the unfolded month's name. */
export function monthSubtitle(sheet: Sheet, m: Month): string {
  const days = m.days.length
  const current = m.month === sheet.today.slice(0, 7)
  const future = m.days.filter((d) => d.state === 'future').length
  const active = m.green + m.amber
  if (m.state === 'future') return 'Henüz gelmedi · kurşun kalemle beklenenler'
  if (current) {
    const clean = m.days.filter((d) => d.state === 'green' || d.state === 'blank').length
    return `${clean} / ${days} gün yeşil${m.amber ? `, ${m.amber} gün sizi bekliyor` : ''}${future ? `, ${future} gün önde` : ''}.`
  }
  if (m.state === 'sealed') return `${days} gün · ${active} hareketli gün · hepsi açık · mühürlü`
  if (m.state === 'open') return `${days} gün · ${active} hareketli gün · ${m.amber} gün sizi bekliyor, bu yüzden ay mühürlenemiyor`
  return active ? `${days} gün · ${active} hareketli gün · hepsi yeşil · mali müşavirin mührünü bekliyor` : `${days} gün · hareket yok · mali müşavirin mührünü bekliyor`
}

/** The pencilled VAT line of a month. */
export function vatLine(sheet: Sheet, m: Month): string {
  const fc = sheet.functional_currency
  const decl = vatDeadline(m.month)
  const done = sheet.today >= decl
  const when = `${done ? 'beyan tarihi geçti' : 'beyan'} ${dayShort(decl)}`
  if (m.figures.vat < 0) return `KDV devreden ${money(-m.figures.vat, fc)} · ${when}`
  return `KDV ${done ? '' : '≈ '}${money(m.figures.vat, fc)} · ${when}`
}

// ── today's figures ─────────────────────────────────────────────────────────────────────────────

export interface Figure {
  label: string
  value: string
  note: string
  /** The part of the note to stress (late caris), already inside `note`. */
  late?: string
}

/** The three figure sentences from `sheet.now`. `payableCaris` is the current month's count. */
export function nowFigures(sheet: Sheet, o: { payableCaris?: number; currency?: string } = {}): Figure[] {
  const fc = sheet.functional_currency
  const n = sheet.now
  const late = n.overdue_caris ? `${possessive(n.overdue_caris)} gecikti` : ''
  return [
    { label: 'Bankada', value: moneyWords(n.bank, { functional: fc, joiner: ' + ', ...(o.currency ? { only: o.currency } : {}) }), note: 'kasa ve bankalar, bugün itibarıyla' },
    {
      label: 'Size borçlu olanlar',
      value: moneyWords(n.receivable, { functional: fc, joiner: ' + ', ...(o.currency ? { only: o.currency } : {}) }),
      note: `${n.receivable_caris} cari${late ? `, ${late}` : n.receivable_caris ? ', gecikme yok' : ''}`,
      ...(late ? { late } : {}),
    },
    {
      label: 'Sizin ödeyecekleriniz',
      value: moneyWords(n.payable, { functional: fc, joiner: ' + ', ...(o.currency ? { only: o.currency } : {}) }),
      note: o.payableCaris ? `${o.payableCaris} cari` : 'borç yok',
    },
  ]
}

// ── caris ───────────────────────────────────────────────────────────────────────────────────────

/** "Kim ne durumda" order: a question first, then the longest overdue, then the largest balance; closed ones last. */
export function attentionOrder(caris: CariStanding[], withQuestion: Set<string>): CariStanding[] {
  const rank = (c: CariStanding) => (withQuestion.has(c.id) ? 0 : c.overdue_days > 0 ? 1 : c.owes_us_functional > 0 || c.we_owe_functional > 0 ? 2 : 3)
  return [...caris].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.overdue_days - a.overdue_days ||
      Math.max(b.owes_us_functional, b.we_owe_functional) - Math.max(a.owes_us_functional, a.we_owe_functional) ||
      a.name.localeCompare(b.name, 'tr'),
  )
}

/** One plain sentence about a cari. */
export function cariSentence(c: CariStanding, o: { question?: boolean; functional?: string; thisYear?: number } = {}): string {
  const fc = o.functional ?? 'TRY'
  const owes = hasMoney(c.owes_us) && c.owes_us_functional > 0
  const owed = hasMoney(c.we_owe) && c.we_owe_functional > 0
  const parts: string[] = []
  if (o.question) parts.push('Bir soru sizi bekliyor.')
  if (owes) {
    let s = `Size ${moneyWords(c.owes_us, { functional: fc })} borçlu`
    if (c.open_invoices) s += `; ${c.open_invoices} açık fatura`
    if (c.overdue_days) s += `${c.open_invoices ? ',' : ';'} en eskisi ${c.overdue_days} gün gecikti`
    parts.push(`${s}.`)
  }
  if (owed) parts.push(`${owes ? 'Siz de' : 'Siz'} ${moneyWords(c.we_owe, { functional: fc })} borçlusunuz.`)
  if (!owes && !owed) parts.push(`Hesap kapalı${c.last_movement ? `; son hareket ${dayLabel(c.last_movement, o.thisYear ? { thisYear: o.thisYear } : {})}` : ''}.`)
  return parts.join(' ')
}

export type CariSide = 'all' | 'recv' | 'pay' | 'closed'
export const CARI_SIDE: [CariSide, string][] = [
  ['all', 'Hepsi'],
  ['recv', 'Bize borçlu'],
  ['pay', 'Biz borçluyuz'],
  ['closed', 'Kapalı'],
]
export function cariOnSide(c: CariStanding, side: CariSide): boolean {
  if (side === 'recv') return c.owes_us_functional > 0
  if (side === 'pay') return c.we_owe_functional > 0
  if (side === 'closed') return c.owes_us_functional <= 0 && c.we_owe_functional <= 0
  return true
}
