import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CariStanding, Month, Sheet, Trail } from '@tallyroll/flows'
import {
  addDays,
  attentionOrder,
  bandSummary,
  cariSentence,
  cellSummary,
  dayLabel,
  money,
  moneyWords,
  monthRun,
  monthSubtitle,
  nowFigures,
  possessive,
  questionText,
  quarterLabel,
  quarterSummary,
  stationName,
  vatDeadline,
  vatLine,
  yearHeader,
  yearSummary,
} from './sheet-text.ts'

describe('numbers and money', () => {
  it('reads the possessive after a number as it is spoken', () => {
    const want: Record<number, string> = {
      0: "0'ı", 1: "1'i", 2: "2'si", 3: "3'ü", 4: "4'ü", 5: "5'i", 6: "6'sı", 7: "7'si", 8: "8'i", 9: "9'u",
      10: "10'u", 12: "12'si", 20: "20'si", 30: "30'u", 40: "40'ı", 50: "50'si", 60: "60'ı", 70: "70'i", 80: "80'i", 90: "90'ı",
      100: "100'ü", 101: "101'i", 1000: "1000'i", 2000000: "2000000'u",
    }
    for (const [n, s] of Object.entries(want)) assert.equal(possessive(Number(n)), s)
  })
  it('writes money in Turkish format, TRY as TL', () => {
    assert.equal(money(123456, 'TRY'), '1.234,56 TL')
    assert.equal(money(84582513, 'TRY'), '845.825,13 TL')
    assert.equal(money(10000, 'USD'), '100,00 USD')
    assert.equal(money(-5000, 'TRY'), '−50,00 TL')
    assert.equal(money(5000, 'TRY', { signed: true }), '+50,00 TL')
    assert.equal(money(0, 'TRY', { signed: true }), '0,00 TL')
  })
  it('words a Money map, functional currency first, zeros left out', () => {
    assert.equal(moneyWords({ USD: 10000, TRY: 250000 }), '2.500,00 TL ve 100,00 USD')
    assert.equal(moneyWords({ USD: 0, TRY: 250000 }), '2.500,00 TL')
    assert.equal(moneyWords({}), '0,00 TL')
    assert.equal(moneyWords({ TRY: 0 }, { only: 'USD' }), '0,00 USD')
    assert.equal(moneyWords({ TRY: 100, USD: 200 }, { joiner: ' + ' }), '1,00 TL + 2,00 USD')
  })
})

describe('calendar', () => {
  it('labels days and steps across months and years', () => {
    assert.equal(dayLabel('2026-11-17'), '17 Kasım')
    assert.equal(dayLabel('2025-12-31', { thisYear: 2026 }), '31 Aralık 2025')
    assert.equal(addDays('2026-02-28', 1), '2026-03-01')
    assert.equal(addDays('2026-01-01', -1), '2025-12-31')
    assert.equal(vatDeadline('2026-12'), '2027-01-28')
    assert.equal(vatDeadline('2026-03'), '2026-04-28')
  })
  it('runs months together', () => {
    assert.equal(monthRun(['2026-01', '2026-02', '2026-03']), 'Ocak–Mart')
    assert.equal(monthRun(['2026-03', '2026-05']), 'Mart ve Mayıs')
    assert.equal(monthRun(['2026-09', '2026-01', '2026-02', '2026-03', '2026-05', '2026-06']), 'Ocak–Mart, Mayıs, Haziran ve Eylül')
    assert.equal(quarterLabel('2026-Q3').long, 'Temmuz–Eylül')
  })
})

// ── a small sheet ──
const day = (date: string, state: Month['days'][number]['state'], extra: Partial<Month['days'][number]> = {}) => ({
  date, state, trail_ids: [], question_ids: [], net: {}, balance: { TRY: 100000 }, entries: 0, ...extra,
})
const month = (mm: string, state: Month['state'], f: Partial<Month['figures']> = {}, amber = 0, green = 0): Month => ({
  month: mm,
  state,
  days: [day(`${mm}-01`, amber ? 'amber' : green ? 'green' : 'blank'), day(`${mm}-02`, 'blank'), day(`${mm}-03`, mm === '2026-11' ? 'future' : 'blank')],
  green,
  amber,
  figures: { inflow: 0, outflow: 0, outflow_by_kind: {}, bank: { TRY: 100000 }, receivable: 0, payable: 0, vat: 0, items: 0, inflow_items: 0, outflow_items: 0, ...f },
})
const trail = (id: string, date: string, amount: number, extra: Partial<Trail> = {}): Trail => ({
  id, kind: 'sale', date, days: [date], title: id, amount, currency: 'TRY', functional: amount, stations: [], holder: null,
  payment_ids: [], entry_ids: [], movement_ids: [], ...extra,
})
const cari = (id: string, name: string, owes: number, owed = 0, extra: Partial<CariStanding> = {}): CariStanding => ({
  id, name, owes_us: owes ? { TRY: owes } : {}, we_owe: owed ? { TRY: owed } : {}, owes_us_functional: owes, we_owe_functional: owed,
  open_invoices: 0, overdue_days: 0, trail_ids: [], ...extra,
})

const sheet: Sheet = {
  year: 2026,
  today: '2026-11-20',
  functional_currency: 'TRY',
  books: true,
  months: [
    month('2026-01', 'sealed', { inflow: 500000, inflow_items: 2, outflow: 120000, outflow_by_kind: { infrastructure: 20000, people: 100000 }, outflow_items: 3, vat: 30000, vat_items: 4, receivable: 70000, receivable_caris: 1 }, 0, 2),
    month('2026-09', 'open', { inflow: 900000, inflow_items: 1, outflow: 50000, outflow_items: 1, items: 5 }, 2, 3),
    month('2026-10', 'awaiting_seal'),
    month('2026-11', 'awaiting_seal'),
    month('2026-12', 'future'),
  ],
  trails: {
    a: trail('a', '2026-01-05', 400000, { cari_name: 'ABC Yazılım' }),
    b: trail('b', '2026-01-09', 100000, { cari_name: 'Mavi Ajans' }),
    c: trail('c', '2026-01-12', -100000, { kind: 'expense', title: 'Maaşlar' }),
  },
  questions: [
    { id: 'q1', kind: 'flagged_entry', date: '2026-09-01', subject_id: 'e1', text: 'fatura onay bekliyor' },
    { id: 'q2', kind: 'flagged_entry', date: '2026-09-01', subject_id: 'e2' },
  ],
  caris: [cari('k1', 'ABC Yazılım', 70000, 0, { overdue_days: 12, open_invoices: 2 }), cari('k2', 'Hetzner', 0, 5000), cari('k3', 'Eski Müşteri', 0, 0, { last_movement: '2026-03-04' })],
  now: { bank: { TRY: 84582513 }, receivable: { TRY: 70000 }, payable: { TRY: 5000 }, receivable_caris: 12, overdue_caris: 3, payable_this_week: 0 },
  streak: 57,
  trays: { you: 2, agent: 0, accountant: 1 },
  balances: [
    { at: '2026-01', side: 'receivable', cari_id: 'k1', currency: 'TRY', amount: 70000, functional: 70000 },
  ],
}
const m = (mm: string) => sheet.months.find((x) => x.month === mm)!

describe('the year grid', () => {
  it('writes a sealed month from its figures, naming the largest single movement', () => {
    assert.equal(
      cellSummary('inflow', { sheet, month: m('2026-01'), current: false }),
      '2 girişle 5.000,00 TL geldi; en büyüğü ABC Yazılım (4.000,00 TL).',
    )
    assert.equal(
      cellSummary('outflow', { sheet, month: m('2026-01'), current: false }),
      '1.200,00 TL çıktı; en büyük pay personelde (1.000,00 TL), en büyük tek ödeme Maaşlar (1.000,00 TL).',
    )
    assert.equal(cellSummary('receivable', { sheet, month: m('2026-01'), current: false }), '1 cari ay sonunda size 700,00 TL borçlu; en büyüğü ABC Yazılım.')
    assert.equal(cellSummary('vat', { sheet, month: m('2026-01'), current: false }), '4 kayıttan 300,00 TL KDV çıktı; beyan 28 Şubat.')
  })
  it('leaves months that are neither current nor sealed for after the seal', () => {
    assert.equal(cellSummary('inflow', { sheet, month: m('2026-09'), current: false }), null)
  })
  it('writes the current month, even when nothing happened yet', () => {
    const c = { sheet, month: m('2026-11'), previous: m('2026-10'), current: true }
    assert.equal(cellSummary('inflow', c), 'Bu ay henüz para gelmedi.')
    assert.equal(cellSummary('bank', c), 'Bugün bankada 845.825,13 TL var. Geçen ay sonunda 1.000,00 TL vardı.')
    assert.equal(cellSummary('payable', c), 'Ödenmemiş borcunuz yok.')
  })
  it('summarises only sealed quarters', () => {
    assert.equal(quarterSummary('inflow', { label: 'Ocak–Mart', state: 'sealed', value: 500000, items: 2 }, 'TRY'), 'Ocak–Mart arasında 5.000,00 TL geldi, 2 giriş.')
    assert.equal(quarterSummary('inflow', { label: 'Ocak–Mart', state: 'open', value: 500000, items: 2 }, 'TRY'), null)
  })
  it('writes the year in three sentences', () => {
    assert.equal(
      yearSummary(sheet),
      'Bugün bankada 845.825,13 TL var; bu yıl en çok para Eylül\'de geldi (9.000,00 TL), en çok Ocak\'ta çıktı (1.200,00 TL). ' +
        '1 ay mühürlü; Eylül ayında 2 soru sizi bekliyor; Ekim mali müşavirin mührünü bekliyor; Kasım\'da soru yok. ' +
        'En büyük alacak ABC Yazılım: 700,00 TL, 12 gün gecikti.',
    )
    assert.equal(yearHeader(sheet), '2026 · 1 ay mühürlü · yeşil seri 57 gün')
  })
})

describe('months', () => {
  it('writes a line under each folded month', () => {
    assert.equal(bandSummary(sheet, m('2026-09')), '2 gün sizi bekliyor (2 soru); bu yüzden ay mühürlenemiyor. 9.000,00 TL geldi, 500,00 TL çıktı.')
    assert.equal(bandSummary(sheet, m('2026-10')), 'Hareket yok; mali müşavirin mührünü bekliyor.')
    assert.equal(bandSummary(sheet, m('2026-11')), 'Bugüne kadar 0,00 TL geldi, 0,00 TL çıktı; soru yok.')
    assert.equal(bandSummary(sheet, m('2026-12')), 'Kurşun kalem: henüz gelmedi.')
    assert.equal(monthSubtitle(sheet, m('2026-11')), '2 / 3 gün yeşil, 1 gün önde.')
    assert.equal(vatLine(sheet, m('2026-01')), 'KDV 300,00 TL · beyan tarihi geçti 28 Şub')
  })
})

describe('today and the caris', () => {
  it('states the three figures, with the late ones counted', () => {
    const [bank, recv, pay] = nowFigures(sheet, { payableCaris: 1 })
    assert.equal(bank!.value, '845.825,13 TL')
    assert.equal(recv!.note, "12 cari, 3'ü gecikti")
    assert.equal(pay!.note, '1 cari')
  })
  it('writes a cari in one sentence without suffixing its name', () => {
    assert.equal(cariSentence(sheet.caris[0]!), 'Size 700,00 TL borçlu; 2 açık fatura, en eskisi 12 gün gecikti.')
    assert.equal(cariSentence(sheet.caris[1]!), 'Siz 50,00 TL borçlusunuz.')
    assert.equal(cariSentence(sheet.caris[2]!, { thisYear: 2026 }), 'Hesap kapalı; son hareket 4 Mart.')
    assert.equal(cariSentence(cari('x', 'X', 100, 200)), 'Size 1,00 TL borçlu. Siz de 2,00 TL borçlusunuz.')
  })
  it('puts questions first, then the overdue, then the largest, closed last', () => {
    const order = attentionOrder(sheet.caris, new Set(['k2'])).map((c) => c.id)
    assert.deepEqual(order, ['k2', 'k1', 'k3'])
  })
})

describe('questions and stations', () => {
  it('asks in plain Turkish', () => {
    assert.equal(questionText(sheet.questions[0]!), 'Fatura onay bekliyor.')
    assert.equal(questionText({ id: 'x', kind: 'unposted_invoice', date: '2026-11-01', subject_id: 'i' }, { invoiceNo: 12 }), 'Fatura 12 deftere işlenmedi.')
    assert.equal(questionText({ id: 'y', kind: 'unmatched_movement', date: '2026-11-01', subject_id: 'm', text: 'EFT ABC' }), 'Bankada bir hareket var: “EFT ABC”. Bu ne?')
    assert.equal(stationName('paid', 'expense'), 'Ödendi')
    assert.equal(stationName('paid', 'sale'), 'Para geldi')
  })
})
