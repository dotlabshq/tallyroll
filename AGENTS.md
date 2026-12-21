# AGENTS.md

Instructions for coding agents working in this repository. Humans read `README.md` first.

## What this project is

tallyroll is an MCP-first, multi-organization plain-text accounting product (hledger-like), open
source under Apache-2.0 and hosted at tallyroll.app. The
customer's AI agent keeps the books through tallyroll's MCP endpoint; the person checks them in
the app. First release: Turkey (THP chart, mizan, kebir, yevmiye, KDV) with TRY and USD.
Country integrations (e-Fatura through Uyumsoft for Turkey) come later, as integrations.

## Read before you change anything

1. `docs/PRODUCT.md`: what tallyroll is and is not.
2. `docs/ARCHITECTURE.md`: how it sits on the baseworks realm.
3. `docs/DECISIONS.md`: decisions already made. Do not reopen them silently.
4. `docs/LOCAL.md`: running and verifying it locally.
5. `docs/SHARED-SERVICE-REQUESTS.md`: what tallyroll needs from shared services.

## Open source and the hosted service

This repository is the whole product and runs unlimited when self-hosted (`selfhost/`). The hosted
service adds plans and limits as extensions (`@baseworks/extensions`, loaded from
`APP_EXTENSIONS`; see `apps/api/src/extensions.ts`). Billing, plan limits and production
configuration never go in this repository; a change the hosted service needs here is an
extension point, never billing logic.

## The one rule

**tallyroll writes no shared code.** Books, chart of accounts, reports, multi-currency, periods:
ledger-service (`baseworks-ts/projects/ledger-service`, `@baseworks/ledger`). Sign-in, orgs,
people, keys: auth, org, iam. Invoices, payments, customers, catalog: their baseworks services.
If tallyroll needs something one of them does not do, it is a change in that service (see
`docs/SHARED-SERVICE-REQUESTS.md`), never a copy here. Packages come from npm at pinned versions.

## Product invariants

1. **MCP first.** Every capability an agent needs is an MCP tool. The app shows and confirms;
   it is not the main way in.
2. **Tools are the services' own.** An MCP tool is the owning service's tool set
   (`@baseworks/<service>/mcp`), composed here. tallyroll adds tools only for tallyroll's own
   concerns, never accounting logic.
3. **The person's steps stay the person's.** Loading the chart, closing a period, anything
   irreversible or outward-facing is a button in the app (or an approval), not an agent tool.
4. **Storage is structured.** Amounts are integer minor units; the ledger's event log is the
   journal. Plain text is an import/export format, never storage.
5. **Nothing unresolved is guessed.** Undecided items go to suspense and are flagged.
6. **Tokens stay on the server.** The app forwards only auth's session cookie to auth, and sends
   the access token to org and ledger from the server; the browser never holds it.

## Commands

```
pnpm install
pnpm typecheck
just realm | just api | just app
TALLYROLL_MCP_TOKEN=... pnpm --filter @tallyroll/api exec tsx scripts/mcp-smoke.ts
```

## Code conventions

- TypeScript strict. Validate at every boundary.
- UI strings are Turkish for now (first release is Turkey); keep them in components until an
  i18n layer arrives.
- Money is integer kuruş below the screen; `apps/app/lib/format.ts` is where it becomes text.

## Security

- No secrets in the repo. `selfhost/.env` is local and git-ignored; never print or commit it.
- Releases, published images and deploys are the maintainers'.
