// Ajan bağla: how a person gives their agent the books. MCP over HTTP, signed in with the realm's
// OAuth: the agent's writes are recorded as the person's agent, with the person's permissions.

import { Card, CardBody, CodeBox, PageHead } from '@baseworks/ui'
import { mcpUrl, requireCtx } from '@/lib/server'

export const dynamic = 'force-dynamic'

export default async function ConnectPage() {
  const { org } = await requireCtx('/app/connect')
  const url = mcpUrl()
  return (
    <div className="stack">
      <PageHead title="Ajan bağla">
        tallyroll MCP önceliklidir: defteri ajanınız tutar. Bağlanırken tarayıcıda giriş yapıp{' '}
        <strong>{org.name}</strong> organizasyonunu seçin.
      </PageHead>

      <Card title="Claude Code">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <CodeBox>{`claude mcp add --transport http tallyroll ${url}`}</CodeBox>
          <p className="cell-sub">
            Sonra Claude Code içinde <span className="mono">/mcp</span> → tallyroll → Authenticate. Okuma ve yazma
            izni verin.
          </p>
        </CardBody>
      </Card>

      <Card title="Claude Desktop ve diğer MCP istemcileri">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <p>Uzak MCP sunucusu adresi:</p>
          <CodeBox>{url}</CodeBox>
        </CardBody>
      </Card>

      <Card title="Ajana ilk söylenecekler">
        <CardBody style={{ display: 'grid', gap: 12 }}>
          <CodeBox>
            {[
              'tallyroll defterimi tut. Önce ledger_accounts { postable: true } ile hesapları gör.',
              'Örnek: 2026-11-18 tarihli 125 TL banka masrafını 653 / 102.01 olarak kaydet.',
              'Örnek: bugün 102.02 USD hesabına 1.000 USD yurtdışı tahsilat geldi, kur 34,25; 601 ile kaydet.',
              'Sonra ledger_trial_balance ile mizanın dengede olduğunu kontrol et.',
            ].join('\n')}
          </CodeBox>
        </CardBody>
      </Card>
    </div>
  )
}
