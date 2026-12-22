# tallyroll

MCP-first plain-text accounting for organizations whose AI agent keeps the books.

A person gives their AI (Claude, ChatGPT, Codex, Gemini CLI, Cursor, VS Code or any MCP client) tallyroll's MCP
endpoint; the agent posts journal entries, imports bank statements and reads the reports. The
person sees and checks the books in the tallyroll app. First release: Turkey (Tekdüzen Hesap
Planı, mizan, kebir, yevmiye, KDV), TRY and USD.

![A person tells their agent about a sale and its payment; the agent records both through tallyroll's MCP tools and the day's entries appear on the green-bar sheet, balanced.](docs/assets/tallyroll-example.svg)

tallyroll writes no shared code. The books are **ledger-service**; sign-in, organizations, people
and keys are **auth, org, iam**; invoices, payments, customers and the catalog will be the
existing baseworks services. tallyroll is the product around them: the MCP server that composes
their tools, the app, and (later) country integrations.

tallyroll is open source under the [Apache License 2.0](LICENSE). The hosted service at
[tallyroll.app](https://tallyroll.app) runs this code and adds only plans and billing, as an
extension; self-hosted, it has no limits.

## Run it locally

Needs Docker, Node 24+, pnpm and [`just`](https://just.systems).

```bash
pnpm install
just realm-secrets   # once: selfhost/.env with local secrets (git-ignored)
just realm           # foldbase, auth, org, iam, ledger and the gateway on :4931
just api             # the MCP server on :4932, published at http://localhost:4931/v1/mcp
just app             # the app on :4933, published at http://localhost:4931/app
```

Open http://localhost:4931, sign in with the dev form (user `admin`, password
`AUTH_DEV_PASSWORD` in `selfhost/.env`), create an organization, then on **Hesap planı**
load the THP starter chart. Then connect an agent:

```bash
claude mcp add --transport http tallyroll http://localhost:4931/v1/mcp
```

and in Claude Code `/mcp` → tallyroll → Authenticate (choose the organization, read and write).
Other clients take the same URL as a Streamable HTTP MCP server with OAuth; the steps for each
are on [tallyroll.app/docs/connect](https://tallyroll.app/docs/connect).
Details, ports and what was verified: [docs/LOCAL.md](docs/LOCAL.md).

After an update, run `just realm-secrets` again before `just realm`: it keeps your values and adds
any new secret. What changed: [CHANGELOG.md](CHANGELOG.md).

## Repository map

```
apps/api        the MCP server (Hono + @baseworks/mcp + @baseworks/ledger/mcp), /v1/mcp
apps/app        the app under /app (Next 15 + @baseworks/ui): books, entries, chart, reports
selfhost        the realm in compose (self-hosting and local runs): services, gateway, secrets script
packages/flows  the bookkeeping flows: a sale, a payment, an expense into its records and entry
infra/agent     the Asistan agent runtime image, its egress proxy, the bookkeeper role and skill
docs/           product, architecture, decisions, local run, requests to shared services
```
