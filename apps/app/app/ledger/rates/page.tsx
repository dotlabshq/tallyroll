// Kurlar: the Central Bank of Turkey's exchange rates for a date, fetched by tallyroll's server
// (@tallyroll/flows `tcmbRate`). The rate in force on a date is the bulletin announced on the last
// business day before it: what a foreign-currency invoice of that date is converted at. The agent
// reads the same through tallyroll_exchange_rate. Nothing is stored: TCMB is the record.

import Link from 'next/link'
import { Attention, Card, PageHead, Table } from '@baseworks/ui'
import { parseTcmb, RateError, tcmbRate, tcmbUrl, type TcmbBulletin } from '@tallyroll/flows'
import { requireCtx } from '@/lib/server'
import { trDate } from '@/lib/format'

export const dynamic = 'force-dynamic'

const FIRST = ['USD', 'EUR', 'GBP', 'CHF']
const cache = new Map<string, TcmbBulletin | null>()
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })
const num = (s: string | null) => (s ? s.replace('.', ',') : '—')

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams
  await requireCtx('/app/ledger/rates')
  const now = today()
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : now
  let bulletin: TcmbBulletin | null = null
  let problem: string | null = null
  try {
    // One lookup finds the bulletin in force; the page then shows all of its currencies.
    const usd = await tcmbRate('USD', date, { today: now, cache })
    bulletin = cache.get(usd.announced_on) ?? parseTcmb(await (await fetch(tcmbUrl(usd.announced_on))).text())
  } catch (e) {
    problem =
      e instanceof RateError
        ? e.code === 'future_date'
          ? 'Bu tarih için TCMB henüz kur yayımlamadı.'
          : e.code === 'unreachable'
            ? 'TCMB\'ye şu an ulaşılamıyor; biraz sonra tekrar deneyin.'
            : e.message
        : 'Kur okunamadı.'
  }
  const rates = bulletin ? Object.values(bulletin.rates).filter((r) => r.forex_buying) : []
  rates.sort((a, b) => (FIRST.indexOf(a.code) + 1 || 99) - (FIRST.indexOf(b.code) + 1 || 99) || a.code.localeCompare(b.code))

  return (
    <div className="stack">
      <PageHead title="Kurlar">
        Türkiye Cumhuriyet Merkez Bankası kurları. Bir tarihte geçerli kur, o tarihten önceki son iş gününde ilan edilen
        bültendir; o günün döviz cinsinden faturası bu kurun <strong>döviz alış</strong> değeriyle çevrilir (VUK 280). Bankanızın
        uyguladığı kur farklıysa kaydı onunla yapabilirsiniz. Asistan da aynı kuru okuyabilir.
      </PageHead>

      <form method="get" action="/app/ledger/rates" style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
        <label>
          <div className="cell-sub">Tarih</div>
          <input type="date" name="date" defaultValue={date} max={now} />
        </label>
        <button className="btn" type="submit">Göster</button>
        {date !== now && <Link href="/ledger/rates">Bugün</Link>}
      </form>

      {problem && <Attention tone="warn">{problem}</Attention>}

      {bulletin && (
        <Card title={`${trDate(date)} için geçerli kurlar · ${trDate(bulletin.announced_on)} tarihli bülten${bulletin.bulletin_no ? ` (${bulletin.bulletin_no})` : ''}`}>
          <Table columns={['Kod', 'Para birimi', 'Birim', 'Döviz alış', 'Döviz satış', 'Efektif alış', 'Efektif satış']}>
            {rates.map((r) => (
              <tr key={r.code}>
                <td className="mono">{r.code}</td>
                <td>{r.name}</td>
                <td className="num">{r.unit}</td>
                <td className="num"><strong>{num(r.forex_buying)}</strong></td>
                <td className="num">{num(r.forex_selling)}</td>
                <td className="num">{num(r.banknote_buying)}</td>
                <td className="num">{num(r.banknote_selling)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  )
}
