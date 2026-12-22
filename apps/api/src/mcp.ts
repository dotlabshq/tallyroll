// tallyroll's MCP server: the books, for a person's AI agent.
//
// Everything OAuth is the realm's @baseworks/mcp (the 401 challenge, the protected resource
// metadata, the audience check, the exchange at auth-service for a short realm token). Every
// tool comes from a shared service's own tool set (@baseworks/ledger/mcp for the books): a
// tool is a thin wrapper over that service's typed client, so it can never do what the
// service's API would refuse, and tallyroll writes no accounting logic of its own. Beside the
// books: customers, catalog, invoice, pay and billing, each its own service's tool set.
// tallyroll's own tools (tallyroll_*, ./flows-tools.ts, decisions 16, 17 and 18) turn a sale or a payment
// into the invoice or payment plus its journal entry in one call, and an expense or a supplier
// payment into its entry; they wrap @tallyroll/flows, the same functions the app's screens call, and
// hold no rule of their own. tallyroll_status says first whether the organization keeps books at all.

import { composeTools, mcpServer, type McpMount, type McpTool } from '@baseworks/mcp'
import { createLedgerClient } from '@baseworks/ledger/client'
import { ledgerTools, type LedgerMcpClients } from '@baseworks/ledger/mcp'
import { createCustomersClient } from '@baseworks/customers'
import { customersTools, type CustomersMcpClients } from '@baseworks/customers/mcp'
import { createCatalogClient } from '@baseworks/catalog'
import { catalogTools, type CatalogMcpClients } from '@baseworks/catalog/mcp'
import { createInvoiceClient } from '@baseworks/invoice'
import { invoiceTools, type InvoiceMcpClients } from '@baseworks/invoice/mcp'
import { createPayClient } from '@baseworks/pay'
import { payTools, type PayMcpClients } from '@baseworks/pay/mcp'
import { createBillingClient } from '@baseworks/billing'
import { billingTools, type BillingMcpClients } from '@baseworks/billing/mcp'
import { tallyrollTools, type TallyrollMcpClients } from './flows-tools.ts'

type Clients = LedgerMcpClients &
  CustomersMcpClients &
  CatalogMcpClients &
  InvoiceMcpClients &
  PayMcpClients &
  BillingMcpClients &
  TallyrollMcpClients

export const MCP_SERVER_NAME = 'tallyroll'
export const MCP_SERVER_VERSION = '0.0.0'

export const INSTRUCTIONS = [
  'tallyroll keeps an organization\'s double-entry books (Turkish uniform chart of accounts, THP) for its AI agent.',
  'Call tallyroll_status first: it says whether the organization keeps books (`books: open | off`) and what is waiting (open invoices, flagged entries).',
  'An organization may keep no books (`books: off`, an empty chart of accounts): sales (tallyroll_record_sale) and money received (tallyroll_record_payment) are still recorded, as the invoice and the payment, and no journal entry exists; the expense and supplier-payment tools are refused (`books_off`); ask the person nothing about accounts.',
  'The person you act for is usually a founder, not an accountant: talk about customers, products, invoices and money; never ask them for an account code, debit/credit or a VAT account, and do not show entries unless asked. Find what you can with the tools (customers_list, catalog_list, billing_list_subscriptions, invoice_list, customers_get) and ask at most one short question for what you cannot. An accountant checks the books in the tallyroll app.',
  'Amounts are integer minor units: kuruş for TRY (12.345,67 TL is 1234567), cents for USD. Dates are YYYY-MM-DD.',
  'Before posting, look up exact postable account codes with ledger_accounts { postable: true }.',
  'An entry must balance (total debit = total credit) or it is refused; entries are never edited, a mistake is undone with ledger_reverse_entry and posted again.',
  'Give every entry a clear description and payee, and pass `id` (any stable string) so a retry does not post twice.',
  'When something is undecided (the right account, a missing document), post to the suspense account (136.99 for an unexplained payment, 336.99 for an unexplained receipt) and set `flagged: true` with a `todo`, rather than guessing.',
  'The books are in TRY (the functional currency). A USD movement is a line with `currency: "USD"`, `amount` in cents and `rate` as a decimal string (e.g. "34.25"), and `debit`/`credit` still in kuruş; the TRY side must balance. 100.02 and 102.02 are USD accounts and take only USD lines.',
  'When importing a bank statement, pass its closing balance (`closing_balance`, `closing_date`) so the books are checked against the bank; use ledger_assert_balance for any other balance you know.',
  'Send a long bank statement in parts, one ledger_import_statement call per month or per bank statement (at most 1000 movements and 256 KB a call), each part with its own `statement_ref`. On a retry send the same parts again with the same refs: a line without the bank\'s own ref is known by its `statement_ref` and its place in the call, so splitting the same statement another way records it twice.',
  'A closed period refuses entries dated inside it (period_closed): post a correction in an open period instead. Closing a period is normally the person\'s step.',
  'Check the books with ledger_trial_balance (mizan); it must balance.',
  'Loading the chart of accounts is the person\'s step in the tallyroll app, not a tool.',
  'Beside the books: customers_* (the organization\'s customers and suppliers), catalog_* (products and services it sells), invoice_* (invoices), pay_* (payments collected) and billing_* (plans and subscriptions), each its own service\'s records.',
  'A sale or money received from a customer goes through tallyroll_record_sale or tallyroll_record_payment: one call creates the invoice (or the payment, recorded on the invoices it settles) AND, with the books open, its journal entry, so do NOT also post an entry by hand, nor call invoice_create / pay_charge / invoice_record_payment for it. Pass an `idempotency_key` that names that one sale or receipt and reuse it on a retry.',
  'Before creating an invoice or recording money, call tallyroll_plan_sale or tallyroll_plan_payment with the same input (they write nothing) and tell the person in a line or two what will be created (who, what, amount, VAT); record after they agree. An explicit instruction with nothing left unknown may be recorded directly and reported. With the books open a payment needs `cash_account` (find it with ledger_accounts from the bank the person names); with them off it is not used.',
  'An expense or purchase (a supplier\'s invoice, a receipt, a bank fee) goes through tallyroll_record_expense, and money paid to a supplier through tallyroll_record_supplier_payment: each posts its journal entry (there is no supplier-invoice record; invoice_* and pay_* are for sales and money received), so do NOT also post it by hand. Call tallyroll_plan_expense or tallyroll_plan_supplier_payment first when unsure (an account, a VAT rate, whether amounts include VAT, reverse charge). A service bought from abroad (hosting, domains, SaaS) is `reverse_charge: true`. An expense is identified by its supplier and `document_no` (the same supplier invoice is never entered twice); without both, and for every supplier payment, pass an `idempotency_key`.',
  'tallyroll\'s data on a shared record sits under `metadata.books` and is written only by tallyroll (its tools and the app): never set it with customers_update or catalog_update. What a supplier usually posts to is remembered there (`books.expense`: `account`, `vat_rate`, `vat_account`, `reverse_charge`): read it with customers_get to fill in the next expense from that supplier.',
  'A product carries its VAT rate, revenue account and VAT account in `metadata.books` (set up in the app; a product with none blocks a sale with the books open: say it needs setting up in the app, do not pick an account); a customer carries its accounts in `metadata.books.accounts` (one with no receivable gets a sub-account opened under 120). Ask whether prices include VAT when it is not clear.',
  'A result with `blocked: true` wrote nothing: its `problems` (code, message, line, account) say what to fix (e.g. a product with no revenue account) or what to ask the person; non-blocking problems are warnings to pass on.',
  'Invoices raised elsewhere (subscriptions in billing_*, or invoice_* directly) have no entry: they show in tallyroll_unposted_invoices and are posted with tallyroll_post_invoice.',
  'To void an invoice use tallyroll_void_sale: it voids the invoice and reverses its sale entry in one call. invoice_void alone leaves the entry in the books.',
  'ledger_post_entry stays for what these tools do not cover: payroll, taxes, withholding tax (stopaj) on a purchase, transfers between the organization\'s own accounts, corrections, and other bank lines.',
].join(' ')

export interface McpConfig {
  /** MCP_PUBLIC_URL: this endpoint's public URL, the audience of its tokens, exactly. */
  resource: string
  /** AUTH_ISSUER: the realm's issuer, named as the authorization server. */
  issuer: string
  /** AUTH_URL: auth-service's API (the exchange). */
  auth_url: string
  /** The api's own service token (`tallyroll-api`), which auth lets exchange (AUTH_OAUTH_EXCHANGERS). */
  service_token: () => Promise<string>
  /** LEDGER_SERVICE_URL: ledger-service's API mount (its /api). */
  ledger_url: string
  /** The shared services' API mounts (their /api). */
  customers_url: string
  catalog_url: string
  invoice_url: string
  pay_url: string
  billing_url: string
}

/** Every tool the server offers, before any extension guard (./extensions.ts). */
export function tallyrollToolList(): McpTool<Clients>[] {
  return composeTools<Clients>(
    // The linked local ledger client (decision 11) types its tools against its own, newer
    // @baseworks/mcp; the shape at runtime is the same. Goes away with ledger 1.1.0 from npm.
    ledgerTools() as unknown as McpTool<Clients>[],
    customersTools(),
    catalogTools(),
    invoiceTools(),
    payTools(),
    billingTools(),
    tallyrollTools(),
  )
}

/** The MCP server. `tools` defaults to tallyrollToolList(); main passes them through guardTools. */
export function tallyrollMcp(cfg: McpConfig, tools: McpTool<Clients>[] = tallyrollToolList()): McpMount {
  return mcpServer<Clients>({
    resource: cfg.resource,
    issuer: cfg.issuer,
    auth_url: cfg.auth_url,
    service_token: cfg.service_token,
    tools,
    clients: (ctx) => {
      const opts = (base_url: string) => ({
        base_url,
        token: ctx.realm_token,
        ...(ctx.org_id ? { org_id: ctx.org_id } : {}),
      })
      return {
        ledger: createLedgerClient(opts(cfg.ledger_url)),
        customers: createCustomersClient(opts(cfg.customers_url)),
        catalog: createCatalogClient(opts(cfg.catalog_url)),
        invoice: createInvoiceClient(opts(cfg.invoice_url)),
        pay: createPayClient(opts(cfg.pay_url)),
        billing: createBillingClient(opts(cfg.billing_url)),
      }
    },
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    resource_name: 'tallyroll',
    instructions: INSTRUCTIONS,
  })
}
