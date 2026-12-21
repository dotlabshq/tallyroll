// Fatura serisi: how invoices are numbered (invoice-service 1.2.0). Without a series they are 1, 2,
// 3. With one, a number is prefix + issue year + counter (`BSF2026000000148`, the e-Fatura shape),
// and `next` continues an existing series. Changing it never renumbers a finalized invoice.

import Link from 'next/link'
import { Attention, Card, CardBody, KeyValue, PageHead } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { saveNumbering } from './actions'

export const dynamic = 'force-dynamic'

export default async function NumberingPage({ searchParams }: { searchParams: Promise<{ err?: string; done?: string }> }) {
  const sp = await searchParams
  const { invoice } = await requireCtx('/app/invoices/numbering')
  const n = await invoice.getNumbering().catch(() => null)
  return (
    <div className="stack">
      <PageHead title="Fatura serisi" actions={<Link href="/invoices">Faturalar</Link>}>
        Faturaların numarası. Seri yoksa 1, 2, 3 diye gider; seriyle önek + yıl + sıra numarası olur (e-Fatura: BSF2026000000148).
      </PageHead>
      {sp.done && <Attention>{sp.done}</Attention>}
      {sp.err && <Attention tone="warn">{sp.err}</Attention>}

      <Card title="Şu an">
        <CardBody style={{ padding: '4px 18px' }}>
          {n ? (
            <>
              <KeyValue label="Sıradaki fatura">
                <span className="mono">{n.next_text}</span>
              </KeyValue>
              <KeyValue label="Önek, hane">{n.prefix}, {n.digits} hane</KeyValue>
              <KeyValue label="Her yıl başa döner">{n.yearly ? 'Evet' : 'Hayır'}</KeyValue>
              <KeyValue label="Yıl şu saate göre">{n.time_zone}</KeyValue>
            </>
          ) : (
            <KeyValue label="Seri">Yok; faturalar 1, 2, 3 diye numaralanıyor.</KeyValue>
          )}
        </CardBody>
      </Card>

      <Card title={n ? 'Seriyi değiştir' : 'Seri tanımla'}>
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <form action={saveNumbering} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
            <label>
              <div className="cell-sub">Önek (3 harf/rakam)</div>
              <input name="prefix" defaultValue={n?.prefix ?? ''} required maxLength={3} className="mono" style={{ width: 90, textTransform: 'uppercase' }} />
            </label>
            <label>
              <div className="cell-sub">Hane</div>
              <input name="digits" type="number" min={1} max={12} defaultValue={n?.digits ?? 9} style={{ width: 80 }} />
            </label>
            <label>
              <div className="cell-sub">Sıradaki numara</div>
              <input name="next" type="number" min={1} placeholder={n ? String(n.next) : '1'} style={{ width: 140 }} />
            </label>
            <label className="cell-sub" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" name="yearly" value="1" defaultChecked={n?.yearly ?? true} /> Her yıl başa dönsün
            </label>
            <button className="btn primary" type="submit">Kaydet</button>
          </form>
          <p className="cell-sub">
            Eski sisteminizin serisinden devam etmek için öneki ve son kesilen faturanın bir fazlasını &quot;Sıradaki numara&quot;ya yazın:
            son fatura BSF2026000000147 ise önek BSF, sıradaki 148. Boş bırakırsanız seri kaldığı yerden devam eder. Sıradaki numara
            yalnız ileri gider; kesilmiş faturaların numarası değişmez. Yıl Türkiye saatine göre alınır.
          </p>
        </CardBody>
      </Card>
    </div>
  )
}
