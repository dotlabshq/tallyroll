// What a books-only screen shows while the organization keeps no books (decision 18): a short
// notice instead of an error, with the one way to open them, the same button as on Hesap planı
// (app/ledger/accounts/actions.ts). Server component; the button is a plain form post.

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Card, CardBody, PageHead } from '@baseworks/ui'
import { openBooks } from '@/app/ledger/accounts/actions'

/** The button that loads the standard chart and so opens the books. */
export function OpenBooksButton({ primary = true }: { primary?: boolean }) {
  return (
    <form action={openBooks}>
      <button className={primary ? 'btn primary' : 'btn'} type="submit">
        Defteri aç: THP standart planı
      </button>
    </form>
  )
}

export function BooksClosed({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="stack">
      <PageHead title={title} actions={<OpenBooksButton />}>
        Bu organizasyon defter tutmuyor.
      </PageHead>
      <Card title="Defter kapalı">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <p className="gb-calm">
            {children ?? 'Bu ekran defterin kendisi: hesap planı yüklenmeden gösterecek bir şeyi yok.'} Fatura ve tahsilat kayıtları
            tutuluyor; muhasebe fişleri yazılmıyor.
          </p>
          <p className="gb-calm">
            Defteri açmak Tekdüzen Hesap Planını (ledger-service&apos;in standart planı) ve tallyroll&apos;ın başlangıç alt hesaplarını
            yükler. Açtıktan sonra bu arada kesilen faturalar Faturalar&apos;da “defterde yok” görünür ve oradan deftere işlenir. Eski
            defteriniz varsa <Link href="/ledger/import">içe aktararak</Link> da açabilirsiniz.
          </p>
        </CardBody>
      </Card>
    </div>
  )
}
