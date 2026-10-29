import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { HttpException } from '@nestjs/common'
import { z } from 'zod'
import type { Actor } from '../../auth/actor'
import { MAX_SEARCH_QUERY } from '../../documents/documents-query.service'
import type { DocumentView } from '../../documents/views'
import { dashboardDocumentUrl } from '../mcp-urls'
import { defineTool } from './define'
import { READ_CONTENT } from './documents-read.tools'
import type { ToolServices } from './index'
import { McpToolError } from './tool-context'

/**
 * ChatGPT's two connector tools (design §6.3), as OpenAI documents them at
 * https://developers.openai.com/api/docs/mcp (read 2026-10-30; the old
 * platform.openai.com/docs/mcp redirects there).
 *
 * What that page fixes, and this file follows:
 * - `search` takes one string, `query`, and answers an object whose one key,
 *   `results`, is an array of `{ id, title, url }` — `url` "canonical URL for
 *   citation", and ChatGPT cites a result only when it is a non-empty string.
 * - `fetch` takes one string, `id`, and answers one object: `id`, `title`,
 *   `text` (the item's full text), `url`, and `metadata`, an optional
 *   key/value object.
 * - Each answer goes back as `structuredContent` and, for compatibility, as
 *   the same object JSON-encoded in one `text` content item; and each tool
 *   declares an output schema. `defineTool`'s `output` does all three.
 *
 * Thin over the same things the other read tools are: `search` is
 * `search_documents` run across every environment the person may read, and
 * `fetch` is `get_document` addressed by one string. Every project either
 * touches is authorised by `ToolContextResolver`, so neither can see what
 * `list_documents` would not.
 */

/** How many of the person's projects one `search` looks in, oldest membership first. */
const MAX_PROJECTS = 10
/** How many hits one environment may contribute, so one busy one cannot crowd out the rest. */
const PER_ENVIRONMENT = 5
/** How many results one `search` answers in all. */
const MAX_RESULTS = 20

/** What an `id` that does not name a document is told: the shape, and where one comes from. */
export const BAD_FETCH_ID =
  'Use an id from `search`: project/environment/key, as in acme/prod/docs/intro?locale=en-US.'

/** Where a document stands against what readers are served, in the dashboard's three words. */
const STATUSES = ['draft', 'published', 'changed'] as const

type Address = { project: string; environment: string; key: string; locale?: string }

/**
 * `project/environment/key?locale=…` — what `search` hands out, for `fetch`
 * to take back.
 *
 * A key holds slashes of its own (`docs/guides/intro`), and a project slug and
 * an environment key never do, so the first two segments are the project and
 * the environment and everything after them, up to the `?`, is the key. The
 * locale rides as a query parameter because it is the one optional part.
 */
export function documentId(at: Required<Address>): string {
  const search = new URLSearchParams({ locale: at.locale })
  return `${at.project}/${at.environment}/${at.key}?${search}`
}

/** An id taken apart, or `null` for one that names no document. */
export function parseDocumentId(id: string): Address | null {
  const mark = id.indexOf('?')
  const path = mark === -1 ? id : id.slice(0, mark)
  const locale = mark === -1 ? null : new URLSearchParams(id.slice(mark + 1)).get('locale')
  const [project, environment, ...rest] = path.split('/')
  const key = rest.join('/')
  if (!project || !environment || !key) return null
  return { project, environment, key, ...(locale ? { locale } : {}) }
}

/**
 * What a document is called, for a reader who has to pick one out of a list:
 * the title an editor gave it, else the preview label the dashboard's tree
 * shows, else its key — never empty, since ChatGPT shows it as the link text.
 */
function titleOf(document: Pick<DocumentView, 'title' | 'preview' | 'key'>): string {
  return document.title || document.preview || document.key
}

/** `contentStatus` in the dashboard, from the same two numbers. */
function statusOf(document: Pick<DocumentView, 'version' | 'publishedVersion'>) {
  if (document.publishedVersion === null) return 'draft'
  if (document.version === null || document.publishedVersion < document.version) return 'changed'
  return 'published'
}

/**
 * A document's body as text: a Markdown or text document's own string, and a
 * JSON document pretty-printed, which is the most faithful text of it a model
 * can quote from.
 */
function textOf(content: unknown): string {
  return typeof content === 'string' ? content : JSON.stringify(content ?? null, null, 2)
}

/** `search` and `fetch`, the two tools ChatGPT's connectors and deep research call. */
export function registerChatGptTools(server: McpServer, actor: Actor, services: ToolServices) {
  // Where the dashboard is: the issuer, which serves it even when this
  // instance answers `/mcp` and nothing else.
  const dashboardOrigin = services.config.get().mcp.issuerUrl
  const urlOf = (at: Required<Address>) => dashboardDocumentUrl(dashboardOrigin, at)

  defineTool(server, actor, {
    name: 'search',
    title: 'Search all content',
    description:
      'Search every project and environment you can read for documents whose key, title ' +
      'or preview label contains `query`, ignoring case — drafts included. A simple text ' +
      `match, not ranked: at most ${MAX_RESULTS} results, ${PER_ENVIRONMENT} per environment, ` +
      `across your first ${MAX_PROJECTS} projects. Read one with \`fetch\` and its \`id\`. ` +
      'With a project and environment in mind, `search_documents` narrows further.',
    scope: 'content:read',
    readOnly: true,
    input: {
      query: z
        .string()
        .min(1, 'Enter something to search for.')
        .max(MAX_SEARCH_QUERY, `Use at most ${MAX_SEARCH_QUERY} characters.`)
        .describe('Text to look for in keys, titles and preview labels. Not a pattern.'),
    },
    output: {
      results: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })),
    },
    run: async ({ query }, who) => {
      if (who.kind !== 'user') return { results: [] }
      const results: { id: string; title: string; url: string }[] = []
      const memberships = (await services.projects.listFor(who.userId)).slice(0, MAX_PROJECTS)
      for (const { project } of memberships) {
        // Authorised as `list_documents` would be. A project this connection
        // may not read — a scope it lacks, a role too low — is one the person
        // cannot search with it, so it is passed over rather than failing the
        // whole search; anything other than a refusal is a fault, and is not.
        let contexts
        try {
          contexts = await services.context.everyEnvironment(who, project.slug, READ_CONTENT)
        } catch (err) {
          if (err instanceof HttpException) continue
          throw err
        }
        // One environment at a time, so a search that has its twenty stops
        // asking — the common case is a handful of projects and one hit.
        for (const ctx of contexts) {
          const hits = await services.queries.search(ctx, { q: query, limit: PER_ENVIRONMENT })
          for (const hit of hits) {
            const at = {
              project: ctx.project.slug,
              environment: ctx.environment.key,
              key: hit.key,
              locale: hit.locale,
            }
            results.push({ id: documentId(at), title: titleOf(hit), url: urlOf(at) })
            if (results.length >= MAX_RESULTS) return { results }
          }
        }
      }
      return { results }
    },
  })

  defineTool(server, actor, {
    name: 'fetch',
    title: 'Read one search result',
    description:
      'The full text of one document by the `id` `search` gave it ' +
      '(`project/environment/key?locale=…`): a JSON document pretty-printed, a Markdown or ' +
      'text document as written — its current draft, which may not be published yet. ' +
      '`metadata.status` says: `draft`, `published`, or `changed` since it was published.',
    scope: 'content:read',
    readOnly: true,
    input: {
      id: z
        .string()
        .describe('An `id` from `search`, such as `acme/prod/docs/intro?locale=en-US`.'),
    },
    output: {
      id: z.string(),
      title: z.string(),
      text: z.string(),
      url: z.string(),
      metadata: z.object({
        project: z.string(),
        environment: z.string(),
        key: z.string(),
        locale: z.string(),
        type: z.string(),
        status: z.enum(STATUSES),
      }),
    },
    // `get_document`'s path: the same resolver, the same need, the same read —
    // so an id in a project the caller cannot see is `No such project.`,
    // exactly as a project nobody holds is.
    run: async ({ id }, who) => {
      const address = parseDocumentId(id)
      if (!address) throw new McpToolError(BAD_FETCH_ID)
      const ctx = await services.context.content(
        who,
        address.project,
        address.environment,
        READ_CONTENT,
      )
      const document = await services.queries.get(ctx, address.key, address.locale)
      // The canonical names, not the ones asked with: a renamed project's old
      // slug still finds it, and the id answered is the one to cite.
      const at = {
        project: ctx.project.slug,
        environment: ctx.environment.key,
        key: document.key,
        locale: document.locale,
      }
      return {
        id: documentId(at),
        title: titleOf(document),
        text: textOf(document.content),
        url: urlOf(at),
        metadata: { ...at, type: document.type, status: statusOf(document) },
      }
    },
  })
}
