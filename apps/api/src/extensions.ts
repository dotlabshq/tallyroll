// Extension points (@baseworks/extensions, as quillpath and clave): the hosted tallyroll adds its
// private parts (plans and limits) as extensions; this code has none and stays unlimited.
//
// The api loads the modules named in APP_EXTENSIONS (default: none) and puts a guard in front of
// every write tool: `extensions.before(<tool name>)` runs after the MCP grant and the tool's
// permission were checked and before the tool writes anything. An extension may refuse (for
// example 402 `limit_reached`); the refusal reaches the agent as the tool's error, with its code,
// status and message. With no extension loaded the guard is a no-op and nothing changes.
//
// The operations are the write tools' names, declared up front: a renamed tool makes an extension
// that guards the old name fail at startup instead of losing its limit silently.
//
// Only the MCP surface passes here. The app (apps/app) writes through the same services directly,
// so a limit enforced here alone could be bypassed from the app: the app joins in before limits
// are switched on.

import { isExtensionRefusal, loadExtensions, type BaseContext, type Extension, type Extensions } from '@baseworks/extensions'
import type { McpTool, ToolContext } from '@baseworks/mcp'

/** What an extension gets from tallyroll today: nothing beyond its context. Grows with stage 2. */
export type TallyrollExtensionServices = Record<string, never>

export interface ExtensionOptions {
  /** APP_EXTENSIONS: comma-separated module paths or specifiers. Empty: none. */
  modules?: string | undefined
  /** APP_EXTENSIONS_REQUIRED: names the api does not start without (the hosted image sets `billing`). */
  required?: string | undefined
  /** Already-imported extensions (tests). */
  extensions?: ReadonlyArray<Extension<TallyrollExtensionServices>>
  log?: Pick<Console, 'info' | 'warn' | 'error'>
}

/** The write tools' names: the operations an extension may guard. */
export const writeOperations = (tools: ReadonlyArray<McpTool>): string[] =>
  tools.filter((t) => t.access === 'write').map((t) => t.name)

export function loadTallyrollExtensions(tools: ReadonlyArray<McpTool>, opts: ExtensionOptions = {}): Promise<Extensions<TallyrollExtensionServices>> {
  return loadExtensions<TallyrollExtensionServices>({
    modules: opts.modules,
    extensions: opts.extensions ?? [],
    required: opts.required,
    api_version: 1,
    points: { operations: writeOperations(tools), events: [] },
    services: {},
    ...(opts.log ? { log: opts.log } : {}),
  })
}

/** The extension context for one tool call, from what the MCP grant says. */
export function baseContextOf(ctx: ToolContext): BaseContext | null {
  const org = ctx.org_id ?? ctx.principal.org_id
  if (!org) return null
  const p = ctx.principal
  return {
    org: { id: org },
    principal: {
      kind: p.kind,
      actor: p.actor,
      actor_id: p.id,
      ...(p.act ? { act: { sub: p.act.sub, actor: p.act.actor } } : {}),
      ...(p.role ? { role: p.role } : {}),
    },
    // The api has no can() of its own (each service checks its own permissions). An extension
    // that needs one asks the services itself; here every action is answered no.
    can: () => false,
    request_id: ctx.request_id,
  }
}

/** A refusal as the MCP layer reports a tool error: `{ error: code, status, message }`. */
class Refused extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status: number, message: string) {
    super(message)
    this.code = code
    this.status = status
  }
}

/**
 * The tools with the guard in front of every write tool. Read tools are returned as they are.
 * With no extension loaded the tools are returned unchanged.
 */
export function guardTools<C>(tools: McpTool<C>[], extensions: Extensions<TallyrollExtensionServices>): McpTool<C>[] {
  if (extensions.list().length === 0) return tools
  return tools.map((tool) =>
    tool.access !== 'write'
      ? tool
      : {
          ...tool,
          async run(ctx: ToolContext<C>, args: unknown) {
            const base = baseContextOf(ctx as ToolContext)
            // Fail closed: with an extension loaded, a write that names no organization is refused
            // rather than let past the guard.
            if (!base) throw new Refused('organization_required', 403, 'This connection names no organization: sign in again and choose one.')
            try {
              await extensions.before(tool.name, base)
            } catch (e) {
              if (isExtensionRefusal(e)) throw new Refused(e.code, e.status, e.message)
              throw e
            }
            return tool.run(ctx, args)
          },
        },
  )
}
