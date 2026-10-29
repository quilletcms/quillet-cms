import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { HttpException, HttpStatus, Logger } from '@nestjs/common'
import { z, type ZodObject, type ZodRawShape } from 'zod'
import type { Actor } from '../../auth/actor'
import { isScopedToken } from '../../auth/guards/scoped-token'
import type { Scope } from '../../keys/scopes'
import { McpToolError } from './tool-context'

/**
 * One tool, as data: what a client is told about it, which scope it needs to be
 * offered at all, and what it does.
 *
 * `scope` decides whether the tool is *listed* for a scoped token; it is not
 * the authorisation. `run` asks `ToolContextResolver` for that, with the `Need`
 * of the route it mirrors, so a tool a client cached from an older list still
 * meets the same rule a fresh one would. `null` is a tool every connection may
 * see; no read or write tool is one.
 */
export type ToolSpec<Shape extends ZodRawShape> = {
  name: string
  title: string
  description: string
  scope: Scope | null
  readOnly: boolean
  destructive?: boolean
  idempotent?: boolean
  input: Shape
  /**
   * The shape of a successful answer, for the few tools a client reads as
   * data rather than as text: declared as the tool's `outputSchema`, and the
   * answer sent as `structuredContent` beside the same JSON text. ChatGPT's
   * `search` and `fetch` are the ones that ask for it; every other tool
   * answers text alone, as it always has.
   */
  output?: ZodRawShape
  run: (args: z.infer<ZodObject<Shape>>, actor: Actor) => Promise<unknown>
}

/** What an unexpected failure is told, as the API's own 500 envelope tells it. */
export const SOMETHING_WENT_WRONG = 'Something went wrong.'

const logger = new Logger('McpTools')

/**
 * Registers `spec` on `server` for `actor` — or leaves it out.
 *
 * **Absent rather than refused** (§6.3): a tool whose scope the token does not
 * hold is never listed, because an assistant plans around the buttons it is
 * shown. A person's own token, unscoped, sees every tool; what it may then do
 * with each is its role's question, asked per call.
 *
 * **Every answer is a tool result.** A success is the service's view as one
 * JSON `text` block — the same body the HTTP route would have sent — and, for
 * a tool that declares an `output`, the same value as `structuredContent`. A refusal
 * from the service layer (`HttpException`, or a tool's own `McpToolError`) is
 * `isError: true` with the API's sentence, and a field refusal's fields joined
 * under it one per line, so a model reads which input to change. The SDK
 * itself answers an input its zod shape refuses, before `run` is reached, as a
 * tool error naming the field — which is why the shapes carry the API's own
 * messages.
 *
 * Anything else is a fault rather than an answer, and is logged with its stack
 * and answered `Something went wrong.`, the API's 500 sentence. Not rethrown:
 * the SDK (1.32.2) turns whatever a handler throws into a tool error carrying
 * the error's own message, and a driver's message can carry a connection
 * string. A thrown error would not have become a JSON-RPC error in any case.
 *
 * **One log line per call** (§6.3, §10): the tool, the project and environment
 * it named, the token, how long it took and whether it answered — through
 * Nest's `Logger`, so it is a JSON line beside every other. Never an argument
 * beyond those two names, and never anything a document holds.
 */
export function defineTool<Shape extends ZodRawShape>(
  server: McpServer,
  actor: Actor,
  spec: ToolSpec<Shape>,
): void {
  if (spec.scope !== null && isScopedToken(actor) && !actor.scopes.includes(spec.scope)) return

  // Widened from `Shape` so the SDK's conditional callback type resolves; the
  // handler below restores the precise type `run` was written against.
  const input: ZodRawShape = spec.input
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: input,
      ...(spec.output === undefined ? {} : { outputSchema: spec.output }),
      annotations: {
        readOnlyHint: spec.readOnly,
        ...(spec.destructive === undefined ? {} : { destructiveHint: spec.destructive }),
        ...(spec.idempotent === undefined ? {} : { idempotentHint: spec.idempotent }),
        // Every tool acts on this installation's own data and nothing beyond it.
        openWorldHint: false,
      },
    },
    // The SDK has already parsed `args` against `spec.input` by the time this
    // runs; the cast only restores the type its generic signature loses.
    (args: unknown) => answer(spec, actor, args as z.infer<ZodObject<Shape>>),
  )
}

async function answer<Shape extends ZodRawShape>(
  spec: ToolSpec<Shape>,
  actor: Actor,
  args: z.infer<ZodObject<Shape>>,
): Promise<CallToolResult> {
  const started = Date.now()
  let ok = false
  try {
    const result = await spec.run(args, actor)
    ok = true
    const content: CallToolResult['content'] = [{ type: 'text', text: JSON.stringify(result) }]
    // The SDK checks it against `outputSchema` before it is sent, so a tool
    // whose answer drifts from what it declared fails here rather than in a
    // client.
    return spec.output === undefined
      ? { content }
      : { content, structuredContent: result as Record<string, unknown> }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: refusalOf(err) }] }
  } finally {
    const named = args as Record<string, unknown>
    logger.log({
      event: 'mcp.tool',
      tool: spec.name,
      ...(typeof named.project === 'string' ? { project: named.project } : {}),
      ...(typeof named.environment === 'string' ? { environment: named.environment } : {}),
      tokenId: actor.kind === 'user' ? (actor.tokenId ?? null) : null,
      ms: Date.now() - started,
      ok,
    })
  }
}

/** What the model is told about a failure: the API's sentence, or nothing of it. */
function refusalOf(err: unknown): string {
  if (err instanceof McpToolError) return err.message
  if (err instanceof HttpException) {
    // A 5xx thrown on purpose keeps the sentence it was thrown with, as the
    // API's own filter does — and, as there, is still an incident to log.
    if (err.getStatus() >= HttpStatus.INTERNAL_SERVER_ERROR) report(err)
    return sentenceOf(err)
  }
  report(err)
  return SOMETHING_WENT_WRONG
}

/**
 * An `HttpException`'s message, with what the body says beyond it under it,
 * one per line: its `fields` — `content.title: Expected a string.` — and its
 * `usedBy`, the documents an `in_use` refusal names — `Used by: pages/home
 * (en-US)`.
 *
 * `usedBy` because an `in_use` sentence says "remove those references first"
 * and the references are the only part of the answer a model can act on; the
 * HTTP body carries them for the same reason, and flattening them away would
 * leave the model a sentence pointing at nothing. A file's referrers also
 * carry their environment, which is said after the locale: `in prod`.
 */
function sentenceOf(err: HttpException): string {
  const body = err.getResponse()
  if (typeof body === 'string') return body
  const { message, fields, usedBy } = body as {
    message?: unknown
    fields?: unknown
    usedBy?: unknown
  }
  const sentence = typeof message === 'string' ? message : err.message
  const lines = [...fieldLines(fields), ...usedByLines(usedBy)]
  return lines.length > 0 ? `${sentence}\n${lines.join('\n')}` : sentence
}

function fieldLines(fields: unknown): string[] {
  if (typeof fields !== 'object' || fields === null) return []
  return Object.entries(fields as Record<string, unknown>).map(
    ([field, text]) => `${field}: ${String(text)}`,
  )
}

function usedByLines(usedBy: unknown): string[] {
  if (!Array.isArray(usedBy)) return []
  return usedBy.flatMap((referrer: unknown) => {
    if (typeof referrer !== 'object' || referrer === null) return []
    const { env, key, locale } = referrer as { env?: unknown; key?: unknown; locale?: unknown }
    if (typeof key !== 'string') return []
    const inLocale = typeof locale === 'string' ? ` (${locale})` : ''
    const inEnv = typeof env === 'string' ? ` in ${env}` : ''
    return [`Used by: ${key}${inLocale}${inEnv}`]
  })
}

function report(err: unknown): void {
  const stack = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err)
  logger.error('MCP tool failed', stack)
}

/**
 * The inputs most tools share, described once so every tool tells a model the
 * same thing about them — and where to find a value it does not have yet.
 */
export const fields = {
  project: z.string().describe('The project’s slug, as `list_projects` names it.'),
  environment: z
    .string()
    .describe(
      'The environment’s key, as `list_environments` names it. Named per project: never assume one.',
    ),
  key: z.string().describe('The document’s key, a path such as `docs/intro`.'),
  locale: z
    .string()
    .optional()
    .describe('One of the project’s locales, such as `en-US`. Left out, the project’s default.'),
  cursor: z
    .string()
    .optional()
    .describe('The `nextCursor` of the previous page, to read the next one. Opaque.'),
  /**
   * A page size, refused outside `1..max` with the sentence the HTTP route
   * uses — which is what the SDK reports, beside the field's name, when it
   * refuses one.
   */
  limit: (max: number, fallback: number, noun: string) => {
    const refusal = `Ask for between 1 and ${max} ${noun}.`
    return z
      .number()
      .int(refusal)
      .min(1, refusal)
      .max(max, refusal)
      .optional()
      .describe(`How many ${noun} to return: 1 to ${max}. Defaults to ${fallback}.`)
  },
}
