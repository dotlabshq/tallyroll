import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { themeInitScript } from '@baseworks/ui'
import '@baseworks/ui/styles.css'
import './tallyroll.css'
// The paper language of the approved mock, and @baseworks/ui's tokens mapped onto it: after both.
import './green.css'
import { GreenShell } from '@/components/green-shell'
import { requireCtx } from '@/lib/server'
import { booksAreOpen } from '@/lib/books'

export const metadata: Metadata = {
  title: 'tallyroll',
  description: 'Defterinizi yapay zekâ ajanınız tutar; siz burada görürsünüz.',
}

export const dynamic = 'force-dynamic'

const pick = (o: { id: string; slug: string; name: string; role: string }) => ({
  id: o.id,
  slug: o.slug,
  name: o.name,
  role: o.role,
})

export default async function RootLayout({ children }: { children: ReactNode }) {
  const ctx = await requireCtx()
  const books = await booksAreOpen(ctx)
  return (
    <html lang="tr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript('gb') }} />
      </head>
      <body>
        <GreenShell
          org={pick(ctx.org)}
          orgs={ctx.orgs.map(pick)}
          books={books}
          person={{ name: ctx.session.name, email: ctx.session.email }}
        >
          {children}
        </GreenShell>
      </body>
    </html>
  )
}
