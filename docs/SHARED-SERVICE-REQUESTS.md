# What tallyroll needs from shared services

tallyroll consumes these; it does not build them. Each item is work in the owning service.

## ledger-service (`baseworks-ts/projects/ledger-service`, `@baseworks/ledger`)

Approved on 2026-11-19. **Done in ledger-service's `main`** (9 local commits,
72e7bf1 → 2f86521; 361 service and 30 client tests) by the sub-session
`ledger-service: TL+USD and tallyroll's six improvements`. Not pushed, not released: the proposed
release is ledger-service 1.1.0 + `@baseworks/ledger` 1.1.0, a maintainer's step. tallyroll
consumes it from local builds until then (decision 11).

1. **Multi-currency, TRY and USD.** Per-line currency, amount, TRY amount and rate; balance on
   the TRY side; old events fold as TRY; per-currency balances for currency accounts.
2. **Balance assertions** on statement import and as a call/tool.
3. **Reports never silently partial** (today: a 20,000-entry cap under every report).
4. **Opening balance in kebir** when a `from` date is given.
5. **Periods**: open and close, a closed period refuses postings, stable yevmiye numbers.
6. **Balance sheet and income statement** with MCP tools.
7. (Asked to consider) **a standard THP starter chart** in ledger-service, so tallyroll's
   temporary `apps/app/lib/thp-starter.ts` can go.

Consumed in tallyroll (2026-11-19): standard chart + sub-accounts, currency lines and balances,
kebir opening and `?currency=`, provisional yevmiye numbers, Dönemler (open, close, reopen),
Bilanço and Gelir tablosu, the new MCP tools (23). Left after the release: switch to the published
image and package (decision 11).

Open in ledger-service (its hand-over lists them): FX revaluation (646/656), the year-end closing
entry, `period.closed` webhook, Luca export, running totals for large books, a plain-text
(hledger-like) export.

## customers-service (`@baseworks/customers`)

Requested 2026-11-19:
shared React screens as a `/ui` export of the client package (list, right-hand panel, form; data
and writes as props, a slot for the product's own part), and ADR 0003 amended so products import
them instead of each writing its own. tallyroll's Cariler (`app/customers`) is the draft; it is
replaced by the import once published.

## For the sale and payment flows (decision 16), requested 2026-11-20

Requested of the baseworks services:

- **invoice-service**: tax per line, an FX rate
  on the invoice, `metadata`, an idempotent create. Until then KDV is a separate invoice line
  (`packages/flows`).
- **ledger-service**: `country` in
  the settings (the rule pack per organization), and recoding or closing an account (four
  mistyped codes in imported books). Later: the posting rules themselves.
- **catalog-service**: clearing SKU and list
  price, removing a metadata key, restoring a deleted product.
- **payables**: supplier invoices and open
  items (decision 17); until then an expense is an entry only.
- **@baseworks/ui** (`2026-11-19-ui-frame-active-sub-item-query.md`): the active sub-item with a
  query string.

## Later

- An e-invoice adapter (`efatura-service`, Uyumsoft) when integrations start.
