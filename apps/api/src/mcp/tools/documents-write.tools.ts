import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Actor } from '../../auth/actor'
import { FieldValidationException, zodToFields } from '../../common/errors/field-error'
import { WRITE_MODES } from '../../documents/documents.service'
import { DOCUMENT_TYPES } from '../../documents/folder-settings'
import { COULD_NOT_SAVE, documentBodySchema } from '../../documents/inputs'
import type { Need } from '../../projects/guards/authorise'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'

/** `documents.put` and `documents.delete`: `@RequireRole('editor')`, `@RequireScope('content:write')`. */
const WRITE_CONTENT: Need = { role: 'editor', scopes: ['content:write'] }

/**
 * Changing content: saving a draft and deleting a document. Neither publishes
 * anything — that is `publish_documents`, a separate step and a separate scope.
 */
export function registerDocumentWriteTools(
  server: McpServer,
  actor: Actor,
  services: ToolServices,
) {
  defineTool(server, actor, {
    name: 'put_document',
    title: 'Save a document',
    description:
      'Saves a document’s draft in one locale and answers it as it now stands. Saving does ' +
      'not publish: readers see the change only once `publish_documents` runs. The one ' +
      'exception is a save to a deleted document that had been published, which brings ' +
      'back its published version for readers at once. Say what you meant ' +
      'with `mode` — `create` refuses a key that already holds a document, `update` ' +
      'refuses one that does not, and `upsert` (the default) does either. A body equal to ' +
      'the current draft saves no new version. For a json document bound to a content ' +
      'type, read the type with `get_schema` first and check the body with ' +
      '`validate_document`: a body the schema refuses is not saved, and the answer names ' +
      'each field that is wrong.',
    scope: 'content:write',
    readOnly: false,
    // A new version beside the old ones, never in place of them: the history
    // keeps every body a save replaced, so nothing is lost. Said outright,
    // because MCP reads a write tool that says nothing as destructive.
    destructive: false,
    // The same call twice changes nothing the second time, in every mode: an
    // upsert or update of the body the draft already holds appends nothing and
    // re-applies the same metadata, and a repeated create is refused.
    idempotent: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
      mode: z
        .enum(WRITE_MODES, `Choose one of: ${WRITE_MODES.join(', ')}.`)
        .optional()
        .describe(
          '`create`: only if the key holds no document. `update`: only if it does. ' +
            '`upsert` (the default): either.',
        ),
      type: z
        .enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`)
        .describe(
          'How the body is stored: `json` for an object, `md` or `text` for a string. An ' +
            'existing document keeps the type it has.',
        ),
      content: z
        .unknown()
        .describe('The body: an object for `json`, a string for `md` and `text`.'),
      title: z
        .string()
        .nullable()
        .optional()
        .describe('The title shown in lists, at most 200 characters. `null` clears it.'),
      order: z
        .number()
        .int('Enter a whole number.')
        .optional()
        .describe('Where it sorts among its siblings, lowest first.'),
      tags: z
        .array(z.string())
        .optional()
        .describe('Labels such as `news`: lowercase letters, numbers and hyphens, at most 32.'),
      searchable: z
        .boolean()
        .nullable()
        .optional()
        .describe('Whether delivery search finds it. `null` goes back to its folder’s setting.'),
      schema: z
        .string()
        .nullable()
        .optional()
        .describe(
          'The content type to bind it to, as `list_content_types` names it. Left out, the ' +
            'binding it has stays; `null` goes back to its folder’s default.',
        ),
      message: z
        .string()
        .optional()
        .describe('A note on what changed, kept with the version, at most 500 characters.'),
    },
    // `DocumentsController.put`: the body through `documentBodySchema`, refused
    // in its words, then the same service call. Parsed here rather than by
    // the shape above so a tag is lowercased, a title trimmed and a field over
    // its length refused exactly as the dashboard's save would be — the shape
    // only types the input for the model reading it.
    run: async ({ project, environment, key, locale, mode, ...body }, who) => {
      const ctx = await services.context.content(who, project, environment, WRITE_CONTENT)
      const parsed = documentBodySchema.safeParse(body)
      if (!parsed.success) {
        throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
      }
      return services.documents.upsert(ctx, { ...parsed.data, key, locale, mode })
    },
  })

  defineTool(server, actor, {
    name: 'delete_document',
    title: 'Delete a document',
    description:
      'Deletes a document in one locale: delivery stops serving it at once, published or ' +
      'not. Its history is kept, and saving to the key again brings it back. Refused while ' +
      'other documents reference it — the answer names them; `get_references` lists them ' +
      'beforehand.',
    scope: 'content:write',
    readOnly: false,
    // A published document stops being served the moment this answers.
    destructive: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
    },
    // `DocumentsController.remove`, which answers 204 and nothing else; the
    // tool says which document went, because a tool result has to say
    // something.
    run: async ({ project, environment, key, locale }, who) => {
      const ctx = await services.context.content(who, project, environment, WRITE_CONTENT)
      await services.documents.remove(ctx, key, locale)
      return { key, locale: locale || ctx.project.defaultLocale, deleted: true }
    },
  })
}
