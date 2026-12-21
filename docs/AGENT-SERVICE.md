# agent-service and agent-runtime: the contract greenbar needs

**Superseded on 2026-11-21 by baseworks ADR 0008** (`baseworks-ts/docs/adr/0008-agent-service-and-runtime.md`),
which is what was built: `agent-service`, `agent-runtime` and `@baseworks/agent-ui`. Read the ADR
and those projects' READMEs for the contract; decision 21 in `DECISIONS.md` says what changed for
greenbar and how it is wired. This file is kept as the request greenbar made.

Status: proposal, 2026-11-20 (decision 20). Nothing here is built. The service belongs in
baseworks (`baseworks-ts/projects/agent-service`); this file says what greenbar needs from it and
what greenbar does on its side. Source material read for it: `flect-agents` (engine, Dockerfile,
ticket, sign-in) and Sinnect `develop` (Codex over `codex app-server`).

## The two parts

```
browser (Asistan panel)
   │  wss  /agent/ws   ticket in the first message
   ▼
gateway ──► agent-service ──(private network)──► agent-runtime  (one per organization)
              control plane                       claude + codex CLIs, sessions, terminal
              foldbase, auth-service              volume: /home/agent
                                                     │ https, short-lived token
                                                     ▼
                                              gateway /v1/mcp  (the product's MCP server)
```

- **agent-service** runs no agent. It records, authorizes and relays.
- **agent-runtime** is the only place a model CLI runs. It has no public address.

## agent-service

Usual service shape: event-sourced on foldbase, auth-service tokens, organization scope, an HTTP
API with an OpenAPI file, a TypeScript client, permissions through org-service.

Records (events → read models):

| Record | Fields |
|---|---|
| Agent (per org and app) | org, app (`greenbar`), state `off / starting / ready / asleep / failed`, runtime id, enabled_by, enabled_at |
| Runtime | id, address on the private network, image version, protocol version, assigned org or free, last_seen |
| Session index | id, org, started_by, provider `claude / codex`, title, state `running / waiting / idle / stopped`, pending approvals, last_activity, continued_from |
| Profile (per app) | MCP servers (url, name), skills bundle version, allowed tools, default permission mode |

API (all under the org's scope):

- `GET  /agents/{app}`: state, which accounts are connected, runtime version.
- `POST /agents/{app}/enable` (owner or admin): assigns a free runtime, state → `starting`.
- `POST /agents/{app}/disable`: stops sessions, frees the runtime; the volume is kept until deleted on purpose.
- `GET  /agents/{app}/sessions`: the index (history for the panel's list).
- `POST /agents/{app}/ticket`: a ticket for the caller: Ed25519, 60 s, single use, audience the runtime, carrying user, org and role.
- `GET  /agent/ws` (WebSocket): verifies the ticket, relays frames to the org's runtime.
- Runtime side, service-to-service: `POST /runtimes/register`, `POST /runtimes/{id}/heartbeat`,
  `POST /runtimes/{id}/mcp-token` (the runtime asks for a token for a turn: see MCP below).

**No Docker socket.** Runtimes are started by the deployment (a compose service locally; whatever
the platform uses in production), register themselves and wait unassigned. Enabling an agent
assigns one. If none is free, enable answers `no_runtime_available` and the panel says so.
Starting runtimes on demand is a later driver, not part of this.

## agent-runtime

Image: Node, non-root user `agent` (uid 1000), `tini`, git, bash. Installed: Claude Code (through
the Agent SDK's bundled binary, as flect-agents does) and the Codex CLI, both version-pinned in
the image, auto-update off.

One volume, `/home/agent`:

- `~/.claude`, `~/.codex`: the person's sign-in and the CLIs' own session files.
- `~/.agent/feeds/<session>.jsonl`: what the panel showed, so history survives a restart.
- `~/workspace`: the organization's files (uploads, exports, what the agent writes).
- `~/skills`: the app's skills bundle, written at start from the profile.

Engine (one process, lifted from flect-agents' engine without hub, board, Crux, Matrix):

- Claude sessions through the Agent SDK `query()` with streaming input and resume.
- Codex sessions through `codex app-server` (JSON-RPC over stdio): thread start/resume, turns.
- A terminal (node-pty) for sign-in and for the person's own use.
- Sign-in state per provider: `~/.claude/.credentials.json` or `oauthAccount`; Codex `account/read`.
- Sessions live in the engine, so closing the browser does not stop them; a pending approval
  waits.

Socket protocol (JSON frames, versioned; trimmed from flect-agents' `protocol.ts`):

- client → runtime: `hello`, `session.create {provider, title?, continue_from?}`, `session.send`,
  `session.interrupt`, `session.stop`, `prompt.respond`, `auth.check`, `auth.login {provider}`,
  `term.open / term.input / term.resize / term.close`
- runtime → client: `ready {snapshot}`, `session.state`, `feed.add`, `feed.delta`,
  `prompt.open / prompt.close`, `auth.state`, `term.output`, `toast`

Isolation (the agent writes files and has a shell):

- Its own network: outbound only to the gateway and the model providers' hosts. No route to
  foldbase or to the other services' private ports.
- No public address; only agent-service reaches it.
- Non-root, CPU, memory and disk limits, no Docker socket, no host mounts.
- Engine and service variables are stripped from session and shell environments.
- One organization per runtime; a runtime is never reassigned without its volume being wiped.

## MCP and skills in a session

- The profile names the MCP servers; for greenbar, `https://<host>/v1/mcp`.
- **Token:** before a turn the engine asks agent-service for an MCP token for (session's person,
  organization, app). agent-service obtains it from auth-service as the organization's agent
  acting for that person, with the MCP server as audience and a short life. It is passed to the
  session in memory (`mcpServers` headers for Claude; the MCP config of the Codex thread) and
  never written to the volume. Writes are then recorded under the agent, on behalf of the person.
- **Skills:** the bundle (`docs/agent/SKILL.md` for greenbar) is mounted as a skill for Claude and
  given as developer instructions for Codex.
- **Permissions:** MCP read tools run without asking; MCP tools that record, and shell and file
  writes outside `~/workspace`, open an approval in the panel.

## Accounts

The account in a runtime is that of the person who turned the agent on: one Claude and one Codex
sign-in per organization for now. Sign-in happens in the runtime's terminal (`claude`, `codex
login`), opened from the panel's setup; an API key is the second way. Several people with their
own accounts in one organization (a Linux user and home per person) is later.

A known limit: Anthropic's terms do not let a third-party product offer claude.ai subscription
sign-in to its customers; flect-agents' README calls that mode personal use. For greenbar sold to
others, the API key path must work on its own. Codex's terms were not checked.

## Several sessions, and continuing with the other provider

- The panel lists sessions (running, waiting for you, earlier). Any number run at once; the
  Asistan button shows a badge while one waits for an approval.
- **"Codex ile devam et" / "Claude ile devam et":** a provider is fixed per session, so this opens
  a new session with the other provider, `continued_from` the old one, seeded with a handoff note
  the old session writes (what was asked, what was recorded with ids, what is open). The books
  themselves are the shared state, so little is lost.
- **Second opinion:** "kontrol ettir" on an entry opens a short session with the other provider
  that reads the entry and its documents and answers in the panel; it records nothing.

## What greenbar does

- Compose: `agent-service` and one `agent-runtime` (with its volume and private network); gateway
  routes `/agent/api` and `/agent/ws`.
- The Asistan panel: setup states (off → turn on → connect an account → ready), the session list,
  the feed, approvals, the terminal; the rule-based Asistan stays for "no account connected".
- The MCP server accepts the agent-for-person token and records the actor accordingly.
- The skills bundle and the profile for app `greenbar`.

## Open points to settle while building

1. Whether auth-service's act-as and org agents already give the token described above, and
   whether greenbar's MCP server accepts it today (not checked).
2. Claude and Codex sign-in inside a container through the terminal, tried end to end (flect-agents
   notes a real Claude run as untried; Codex's browser callback does not reach a container, so
   device login or an API key).
3. How many free runtimes a deployment keeps, and what the panel says when none is free.
4. Volume backup and deletion on disable.
