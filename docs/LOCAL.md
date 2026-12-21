# Running tallyroll locally

## Start

```bash
pnpm install
just realm-secrets   # once
just realm
just api             # terminal 1
just app             # terminal 2
```

Open http://localhost:4931 → `/app` → auth's sign-in page. Dev form: user `admin`, password
`AUTH_DEV_PASSWORD` in `selfhost/.env`. No organization yet → org-service's page creates one
and comes back. On **Hesap planı**, "Defteri aç: THP standart planı".

## Ports

| What | Where | Port |
|---|---|---|
| gateway (the browser's origin, the token issuer) | traefik in compose | 4931 |
| tallyroll api (MCP) | local process, `just api` | 4932 |
| tallyroll app | local process, `just app` | 4933 |
| foldbase · auth · org · iam · ledger | compose | 3901 · 3903 · 3906 · 3907 · 3914 |
| customers · catalog · pay · invoice · billing | compose | 3908 · 3909 · 3911 · 3912 · 3913 |

They avoid the clave, quillpath, driptab and baseworks realms, so all can run at once.
Images: foldbase 0.5.1, auth-service 2.8.1, org-service 0.17.1, iam-service 0.12.3,
ledger-service `1.1.0-local` (`LEDGER_VERSION` overrides), customers-service 0.9.0, catalog-service
1.0.0, pay-service 1.0.0, invoice-service 1.0.0, billing-service 1.1.0. The ledger image is built on this
machine from ledger-service's unreleased `main` and `@baseworks/ledger` is linked from its
checkout (decision 11). On a machine without that image, build it first:

```bash
cd ../baseworks-ts && docker build --platform linux/amd64 -f projects/ledger-service/Dockerfile.workspace -t ghcr.io/dotlabshq/ledger-service:1.1.0-local .
```

and build the client once (`pnpm --filter @baseworks/ledger build` in baseworks-ts, or `pnpm build`
in `projects/ledger-service/clients/ts`).

| Recipe | Does |
|---|---|
| `just realm` / `realm-down` | start / stop the realm (data stays in the `foldbase-data` volume) |
| `just realm-reset` | deletes the realm's data (orgs, people, books) and starts again |
| `just realm-logs [service]` | follows the logs |

## Connecting an agent

```bash
claude mcp add --transport http tallyroll http://localhost:4931/v1/mcp
```

Then in Claude Code: `/mcp` → tallyroll → Authenticate. The browser shows auth's consent page:
choose the organization, "Read and write", and the agent name the writes are recorded under.

Without Claude Code, `apps/api/scripts/mcp-smoke.ts` is an MCP client that lists the tools,
posts four entries, tries an unbalanced one and reads the trial balance, given an OAuth access
token in `TALLYROLL_MCP_TOKEN` (never printed).

## Verified on 2026-11-19 (overnight, by the tallyroll session)

In the browser pane, through the gateway:

- `/` → `/app` → auth's sign-in page "Sign in · tallyroll"; the dev form → org-service's
  "Choose an organization" (none) → "Create an organization" (Deneme Ltd) → `/app/workspace`
  → the books page, empty, with "Hesap planı yok".
- Hesap planı → the starter chart loaded through ledger-service: 71 accounts, 67 postable.
- OAuth for MCP: dynamic client registration at `/v1/auth/register`, the authorize URL with PKCE
  and `resource=http://localhost:4931/v1/mcp`, auth's consent page (organization Deneme Ltd, read
  and write, agent `tallyroll-e2e`), approve, code exchanged at `/v1/auth/token` → access token,
  scope `read write`.
- `mcp-smoke.ts` with that token: server `tallyroll 0.0.0`, 14 ledger tools; four entries posted
  (opening capital, a sale with KDV, a bank fee, a USD receipt booked in TRY with the rate in the
  memo); the unbalanced entry refused (`unbalanced`); trial balance balanced, 96.375,00 TL.
- The app then showed the four entries on Defter (mizan balanced, 8 rows), Fişler with their
  lines, kebir for 102.01 (closing 49.875,00), yevmiye, KDV and Ajan bağla, each 200.

Not verified: Claude Code's own `/mcp` sign-in (needs a person's Claude Code; the flow is the
same OAuth the smoke test used), a second person or organization, the read-only grant.

## Verified on 2026-11-19 with ledger-service 1.1 (local build)

- New organization "Deneme Döviz"; "Defteri aç" opened ledger-service's standard THP chart plus
  tallyroll's sub-accounts: 330 accounts, 263 postable; 100.02 and 102.02 denominated USD.
- OAuth grant for that organization (agent `tallyroll-smoke-2`), then `mcp-smoke.ts`: 23 tools; the
  four entries, the USD receipt as a real currency line (1.000,00 USD × 34,25 on 102.02); the
  unbalanced entry refused; a TRY line on 102.02 refused (`currency_mismatch`);
  `ledger_assert_balance` 102.01 = 49.875,00 ok; trial balance balanced with 102.02
  `currency_balances` 1.000,00 USD; balance sheet balanced.
- In the app: Defter shows the USD balance under 102.02; Fişler shows "1.000,00 USD × 34,25";
  kebir 102.02 in USD (closing 1.000,00 USD); yevmiye numbers "geçici"; Bilanço (aktif = pasif
  96.125,00); Gelir tablosu.
- Dönemler: opened 2026-11, closed it (4 entries, last no 4); the yevmiye lost "geçici"; an MCP
  post dated 2026-11-20 was refused (`period_closed`), one dated 2026-12-01 was posted.

Also on the way: OrbStack's Docker engine was found stopped at 04:45 (not by this work); `orb
start` brought it back and the realm came up with its data.
