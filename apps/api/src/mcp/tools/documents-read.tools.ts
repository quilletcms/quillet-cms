import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Actor } from '../../auth/actor'
import { DEFAULT_LIMIT, DEFAULT_VERSIONS, MAX_VERSIONS } from '../../documents/documents.controller'
import { DOCUMENT_TYPES } from '../../documents/folder-settings'
import { WORK_QUEUE_VIEWS } from '../../documents/views'
import { QUEUE_DEFAULT_LIMIT, QUEUE_MAX_LIMIT } from '../../documents/work-queue.service'
import type { Need } from '../../projects/guards/authorise'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'

/**
 * Every route these tools mirror — `documents.list`, `.get`, `.versions`,
 * `.references`, `.translations` and `.workQueue` — is guarded by
 * `@RequireRole('viewer')` and `@RequireScope('content:read')`.
 */
const READ_CONTENT: Need = { role: 'viewer', scopes: ['content:read'] }

/**
 * A page of `list_documents`: at most 100, where the HTTP route allows 500.
 *
 * Smaller because the reader is a model, whose context every row is paid for
 * in; the route's own default is 100 already, so a call that names no limit
 * gets the page the dashboard would.
 */
const MAX_DOCUMENTS = 100

/** Reading content: listings, one document, its history, its users, unfinished work. */
export function registerDocumentReadTools(server: McpServer, actor: Actor, services: ToolServices) {
  defineTool(server, actor, {
    name: 'list_documents',
    title: 'List documents',
    description:
      'Documents of an environment in key order, drafts included and bodies left out: each ' +
      'row’s key, locale, type, title, preview label, content type and versions (`version` is ' +
      'the draft, `publishedVersion` what readers see). Narrow with `prefix` (a folder such ' +
      'as `docs/`), `type` and `locale`; page with `cursor`. Read a body with `get_document`.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      prefix: z
        .string()
        .optional()
        .describe('Only keys under this folder, written with its trailing slash: `docs/`.'),
      type: z
        .enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`)
        .optional()
        .describe('Only documents of this storage type.'),
      locale: z
        .string()
        .optional()
        .describe('Only this locale, such as `en-US`. Left out, every locale is listed.'),
      limit: fields.limit(MAX_DOCUMENTS, DEFAULT_LIMIT, 'documents'),
      cursor: fields.cursor,
    },
    // `DocumentsController.list`, with the query its zod schema would have
    // produced: the limit defaulted, and `_index` rows left out.
    run: async ({ project, environment, limit, ...query }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_CONTENT)
      return services.queries.list(ctx, { ...query, limit: limit ?? DEFAULT_LIMIT })
    },
  })

  defineTool(server, actor, {
    name: 'get_document',
    title: 'Read a document',
    description:
      'One document’s current draft in one locale, body (`content`) included, with its ' +
      'versions — `version` is the draft, `publishedVersion` what readers see, so a gap ' +
      'between them is an unpublished change. With `translations: true`, also how complete ' +
      'every locale of it is.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
      translations: z
        .boolean()
        .optional()
        .describe(
          'Also report, for every project locale, whether this key exists and what it lacks.',
        ),
    },
    run: async ({ project, environment, key, locale, translations }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_CONTENT)
      const document = await services.queries.get(ctx, key, locale)
      if (!translations) return document
      // `documents.translations` as a second read, as the dashboard makes it;
      // its route has the same guard, so nothing more is asked of the caller.
      return { ...document, translations: await services.translations.translations(ctx, key) }
    },
  })

  defineTool(server, actor, {
    name: 'get_document_versions',
    title: 'Read a document’s history',
    description:
      'Every saved version of a document in one locale, newest first, with who saved it, ' +
      'when, and its message. Bodies are left out unless `bodies: true`. A deleted document ' +
      'still has its history.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
      limit: fields.limit(MAX_VERSIONS, DEFAULT_VERSIONS, 'versions'),
      cursor: fields.cursor,
      bodies: z.boolean().optional().describe('Include each version’s body.'),
    },
    run: async ({ project, environment, key, locale, limit, cursor, bodies }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_CONTENT)
      return services.queries.history(ctx, key, {
        locale,
        limit: limit ?? DEFAULT_VERSIONS,
        cursor,
        bodies: bodies ?? false,
      })
    },
  })

  defineTool(server, actor, {
    name: 'get_references',
    title: 'List what references a document',
    description:
      'Every live document whose current draft points at this key, once per place it does, ' +
      'at most 200. Check it before deleting or renaming a document: these are what would ' +
      'be left pointing at nothing.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
    },
    run: async ({ project, environment, key, locale }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_CONTENT)
      return services.queries.references(ctx, key, locale)
    },
  })

  defineTool(server, actor, {
    name: 'get_work_queue',
    title: 'Find unfinished work',
    description:
      'Unfinished work across an environment, one `view` at a time: `unpublished` (drafts ' +
      'ahead of what is live), `missing` (locales with no translation), `partial` ' +
      '(translations that still inherit fields) or `needs-review` (translations whose source ' +
      'changed since they were reviewed). Scans keys in bounded batches, so a page may be ' +
      'empty with a `nextCursor`: keep following it until it is null.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      view: z
        .enum(WORK_QUEUE_VIEWS, `Choose one of: ${WORK_QUEUE_VIEWS.join(', ')}.`)
        .describe('Which kind of unfinished work to list.'),
      prefix: z
        .string()
        .optional()
        .describe('Only keys under this folder, written with its trailing slash: `docs/`.'),
      locale: z.string().optional().describe('Only this locale. Left out, every locale is listed.'),
      schema: z.string().optional().describe('Only documents of this content type.'),
      limit: fields.limit(QUEUE_MAX_LIMIT, QUEUE_DEFAULT_LIMIT, 'rows'),
      cursor: fields.cursor,
    },
    run: async ({ project, environment, limit, ...query }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_CONTENT)
      return services.workQueue.page(ctx, { ...query, limit: limit ?? QUEUE_DEFAULT_LIMIT })
    },
  })
}
