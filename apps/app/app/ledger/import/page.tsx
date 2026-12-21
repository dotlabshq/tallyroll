// Defter → İçe aktar: old books in. Today one format, Beancount text with THP codes in the
// accounts' metadata (lib/beancount.ts). Bank statements go through ledger-service's statement
// import instead; Luca exports come later.

import { Card, CardBody, PageHead } from '@baseworks/ui'
import { requireCtx } from '@/lib/server'
import { ImportForm } from '@/components/import-form'
import { importBooks } from './actions'

export const dynamic = 'force-dynamic'

export default async function ImportPage() {
  const { org, ledger } = await requireCtx('/app/ledger/import')
  const have = (await ledger.entries({ limit: 1 })).length > 0
  return (
    <div className="stack">
      <PageHead title="İçe aktar">{org.name} defterine eski kayıtlar.</PageHead>
      <Card title="Defter dosyası (Beancount)">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <p className="cell-sub">
            Hesaplar <code>thp-kod</code> ve <code>thp-ad</code> ile açılmış, tutarlar TL olmalı. Dosya önce baştan sona okunur;
            anlaşılmayan bir yer varsa hiçbir şey yazılmaz. Sonra standart hesap planı, dosyanın hesapları ve fişler tarih
            sırasıyla girilir. Aynı dosyayı yeniden yüklemek fişleri çiftlemez.
            {have ? ' Bu defterde zaten fiş var; dosyadakiler yanına eklenir.' : ''}
          </p>
          <ImportForm action={importBooks} />
        </CardBody>
      </Card>
    </div>
  )
}
