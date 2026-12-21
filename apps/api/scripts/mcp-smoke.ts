// A smoke test of tallyroll's MCP endpoint, as an agent would use it: list the tools (the
// services' own plus tallyroll's eleven tallyroll_* tools, 71 in all with a read-and-write grant, 38
// with a read-only one), ask tallyroll_status where the books stand, read the chart, post a few
// balanced entries (TRY, and a USD movement as a USD line with its amount and rate), try two that must be refused, check the trial balance and
// the balance sheet, and list the invoices that have no entry (tallyroll_unposted_invoices, read
// only). It records no sale, payment or expense: tallyroll_record_sale / tallyroll_record_payment
// would raise real invoices and payments, and tallyroll_record_expense /
// tallyroll_record_supplier_payment would post real purchase entries (and open payables), so try
// those from an agent or the app against test records.
//
//   TALLYROLL_MCP_TOKEN=<an OAuth access token for the MCP resource> \
//   pnpm --filter @tallyroll/api exec tsx scripts/mcp-smoke.ts [http://localhost:4931/v1/mcp]
//
// The token comes from the realm's OAuth (what `claude mcp add` does in the browser). It is read
// from the environment and never printed. Entries carry fixed ids, so running it twice posts
// nothing new.

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = process.argv[2] ?? 'http://localhost:4931/v1/mcp'
const token = process.env['TALLYROLL_MCP_TOKEN']
if (!token) throw new Error('TALLYROLL_MCP_TOKEN is required')

const client = new Client({ name: 'tallyroll-smoke', version: '0.0.0' })
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }),
)

type Text = { content: Array<{ type: string; text: string }>; isError?: boolean }
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; body: any }> {
  const r = (await client.callTool({ name, arguments: args })) as Text
  const text = r.content.map((c) => c.text).join('')
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {}
  return { ok: !r.isError, body }
}

const info = client.getServerVersion()
console.log(`server: ${info?.name} ${info?.version}`)
const { tools } = await client.listTools()
console.log(`tools (${tools.length}): ${tools.map((t) => t.name).join(', ')}`)
const ours = [
  'tallyroll_status', 'tallyroll_plan_sale', 'tallyroll_record_sale', 'tallyroll_plan_payment', 'tallyroll_record_payment', 'tallyroll_unposted_invoices', 'tallyroll_post_invoice',
  'tallyroll_plan_expense', 'tallyroll_record_expense', 'tallyroll_plan_supplier_payment', 'tallyroll_record_supplier_payment',
]
const missingTools = ours.filter((n) => !tools.some((t) => t.name === n))
console.log(`tallyroll tools: ${missingTools.length ? `MISSING ${missingTools.join(', ')} (a read-only grant does not list the write ones)` : 'all eleven listed'}`)

const status = await call('tallyroll_status')
console.log(`status: ${status.ok ? JSON.stringify(status.body) : `FAILED ${JSON.stringify(status.body)}`}`)

const chart = await call('ledger_accounts', { postable: true })
console.log(`postable accounts: ${chart.body.accounts?.length ?? chart.body}`)

const entries = [
  {
    id: 'smoke-2026-11-01-capital',
    date: '2026-11-01',
    source: 'opening',
    description: 'Sermaye girişi',
    payee: 'Ortaklar',
    lines: [
      { account: '102.01', debit: 50_000_00, credit: 0 },
      { account: '500', debit: 0, credit: 50_000_00 },
    ],
  },
  {
    id: 'smoke-2026-11-05-sale',
    date: '2026-11-05',
    source: 'manual',
    description: 'Danışmanlık hizmeti, Kasım',
    payee: 'Örnek Müşteri A.Ş.',
    lines: [
      { account: '120', debit: 12_000_00, credit: 0 },
      { account: '600', debit: 0, credit: 10_000_00 },
      { account: '391', debit: 0, credit: 2_000_00 },
    ],
  },
  {
    id: 'smoke-2026-11-18-bankfee',
    date: '2026-11-18',
    source: 'bank',
    description: 'Hesap işletim ücreti',
    payee: 'Ziraat Bankası',
    lines: [
      { account: '653', debit: 125_00, credit: 0 },
      { account: '102.01', debit: 0, credit: 125_00 },
    ],
  },
  {
    id: 'smoke-2026-11-19-usd-receipt',
    date: '2026-11-19',
    source: 'bank',
    description: 'Yurtdışı müşteri tahsilatı',
    payee: 'Acme Inc.',
    lines: [
      { account: '102.02', debit: 34_250_00, credit: 0, currency: 'USD', amount: 1_000_00, rate: '34.25' },
      { account: '601', debit: 0, credit: 34_250_00 },
    ],
  },
]
for (const e of entries) {
  const r = await call('ledger_post_entry', e)
  console.log(`post ${e.id}: ${r.ok ? 'ok' : `REFUSED ${JSON.stringify(r.body)}`}`)
}

const bad = await call('ledger_post_entry', {
  date: '2026-11-19',
  source: 'manual',
  description: 'Dengesiz deneme',
  lines: [
    { account: '770', debit: 100_00, credit: 0 },
    { account: '102.01', debit: 0, credit: 90_00 },
  ],
})
console.log(`unbalanced entry: ${bad.ok ? 'ACCEPTED (wrong)' : `refused (${bad.body.error ?? 'error'})`}`)

const usdOnTry = await call('ledger_post_entry', {
  date: '2026-11-19',
  source: 'manual',
  description: 'USD hesaba TL satır (reddedilmeli)',
  lines: [
    { account: '102.02', debit: 100_00, credit: 0 },
    { account: '602', debit: 0, credit: 100_00 },
  ],
})
console.log(`TRY line on a USD account: ${usdOnTry.ok ? 'ACCEPTED (wrong)' : `refused (${usdOnTry.body.error ?? 'error'})`}`)

const assertOk = await call('ledger_assert_balance', { account: '102.01', date: '2026-11-30', balance: 49_875_00 })
console.log(`assert 102.01 = 49.875,00 on 2026-11-30: ${JSON.stringify(assertOk.body).slice(0, 160)}`)

const tb = await call('ledger_trial_balance', {})
const usd = tb.body.rows?.find((r: { code: string }) => r.code === '102.02')
console.log(`trial balance: balanced=${tb.body.balanced} debit=${tb.body.totals?.debit_total} rows=${tb.body.rows?.length} 102.02 currency_balances=${JSON.stringify(usd?.currency_balances)}`)

const bs = await call('ledger_balance_sheet', {})
console.log(`balance sheet: balanced=${bs.body.balanced ?? bs.body.balance_sheet?.balanced} ${JSON.stringify(bs.body).slice(0, 120)}`)

const unposted = await call('tallyroll_unposted_invoices', {})
console.log(`unposted invoices: ${unposted.ok ? unposted.body.invoices?.length : `FAILED ${JSON.stringify(unposted.body)}`}`)

await client.close()
