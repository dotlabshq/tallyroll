# tallyroll: product

Status: working notes from the product conversation of 2026-11-19. Details are to be talked
through; this records what was decided.

## In one sentence

An organization gives its AI agent tallyroll's MCP endpoint, and the agent keeps the
organization's double-entry books under the rules of its country; the person sees and checks
them in the tallyroll app.

## Who it is for

Customers who want to keep their own books with AI: they hand Claude (or any MCP client) the
tallyroll MCP and the agent runs the bookkeeping. Not an accountant's practice tool first.

## What it does (first release)

- **Turkey only.** Tekdüzen Hesap Planı, mizan, kebir, yevmiye, KDV.
- **TRY and USD** from the start (multi-currency in ledger-service).
- **Multi-organization.** A person may belong to several organizations; each has its own books.
- **MCP first.** Posting entries, importing bank statements, matching, reports: all tools.
- **The app** shows the books: trial balance, entries, chart of accounts, reports, and how to
  connect an agent. A person's own steps (loading the chart, later closing a period) are here.

## Plain text

Accounting in the plain-text-accounting spirit (hledger): balanced entries, an append-only
journal, corrections by reversal, balance assertions, reports derived from the journal. The
storage is structured (ledger-service's event log, integer minor units) so the numbers are
computed exactly; plain text is an export (and later import) format, not storage.

## Later

- Country integrations: invoicing (Turkey: e-Fatura/e-Arşiv through Uyumsoft), bank feeds.
- Other countries: their chart and statutory reports as country packages in ledger-service.
- Invoices, payments, customers through the shared baseworks services.
- Billing for tallyroll itself through driptab; plan limits through `@baseworks/extensions`.

## Not

- No accounting logic in tallyroll. No copy of a shared service.
- Not an e-invoice provider; integrations call the provider.
