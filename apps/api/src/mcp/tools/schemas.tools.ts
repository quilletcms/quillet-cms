import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { NotFoundException } from '@nestjs/common'
import { z } from 'zod'
import type { Actor } from '../../auth/actor'
import { FieldValidationException } from '../../common/errors/field-error'
import { resolveLocale } from '../../documents/inputs'
import type { Need } from '../../projects/guards/authorise'
import { BAD_SCHEMA_NAME, brokenSchema, isValidSchemaName } from '../../schemas/schema-key'
import { COULD_NOT_VALIDATE, NO_SUCH_SCHEMA } from '../../schemas/schema-validation.service'
import { newSchemaBatchCache } from '../../schemas/schemas.service'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'
import { McpToolError } from './tool-context'

/** `schemas.list` and `schemas.validate`: `@RequireRole('viewer')`, `@RequireScope('content:read')`. */
const READ_SCHEMAS: Need = { role: 'viewer', scopes: ['content:read'] }

/** The heading on a refused check of one body, beside the report's own for many. */
const COULD_NOT_VALIDATE_BODY = 'Could not validate the document.'

const schemaName = z.string().describe('The schema’s name, as `list_content_types` names it.')

/** The content types of an environment: what they are, and what a body must look like. */
export function registerSchemaTools(server: McpServer, actor: Actor, services: ToolServices) {
  defineTool(server, actor, {
    name: 'list_content_types',
    title: 'List content types',
    description:
      'The content types (schemas) of an environment, by name: each one’s title, how many ' +
      'fields it declares, how many documents use it, which components it embeds, whether ' +
      'it is a singleton or a page, and whether its draft is ahead of what is published. ' +
      'Read one in full with `get_schema`.',
    scope: 'content:read',
    readOnly: true,
    input: { project: fields.project, environment: fields.environment },
    // `SchemasController.list`: the same service call, the same `SchemasView`.
    run: async ({ project, environment }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_SCHEMAS)
      return services.schemaValidation.list(ctx)
    },
  })

  defineTool(server, actor, {
    name: 'get_schema',
    title: 'Read a content type',
    description:
      'One content type’s JSON Schema as it is being edited (the draft), which is what a ' +
      'save is checked against. Read it before writing a document of that type: it says ' +
      'which fields exist, which are required, and what each must hold.',
    scope: 'content:read',
    readOnly: true,
    input: { project: fields.project, environment: fields.environment, name: schemaName },
    run: async ({ project, environment, name }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_SCHEMAS)
      // `null` covers no such schema and a deleted one, which are one thing to
      // a caller — the sentence the validate route gives a name it lacks.
      const stored = await services.schemas.schemaOf(ctx, name, 'current')
      if (!stored) throw new McpToolError(NO_SUCH_SCHEMA)
      return { name, schema: stored.content }
    },
  })

  defineTool(server, actor, {
    name: 'validate_document',
    title: 'Check content against a content type',
    description:
      'Checks without saving anything. With `content`, checks that body against the named ' +
      'content type’s draft and answers `{ valid, fields }`, where `fields` names each ' +
      'problem by path (`content.title`): use it before saving. A plural field is checked ' +
      'against the forms of `locale`, the project’s default when it is left out, as a save ' +
      'in that locale is. Without `content`, reports ' +
      'every document already stored under that type, at most 500, each with its own ' +
      '`valid` and `fields` — what changing the type would cost.',
    scope: 'content:read',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      schema: schemaName,
      // `.optional()` although `unknown` admits `undefined`: the SDK builds the
      // object with zod's mini flavour, which requires every key not marked.
      content: z
        .unknown()
        .optional()
        .describe('The body to check, as it would be saved. Leave it out to check stored ones.'),
      locale: fields.locale,
    },
    run: async ({ project, environment, schema, content, locale }, who) => {
      const ctx = await services.context.content(who, project, environment, READ_SCHEMAS)
      // The check `SchemasController.validate` makes of its path segment.
      if (!isValidSchemaName(schema)) {
        throw new FieldValidationException(
          { schema: BAD_SCHEMA_NAME },
          content === undefined ? COULD_NOT_VALIDATE : COULD_NOT_VALIDATE_BODY,
        )
      }
      // No body: the route itself, in its default mode — the drafts, which is
      // what an assistant about to write is working against.
      if (content === undefined) {
        return services.schemaValidation.validateAll(ctx, schema, 'current')
      }

      // The locale a save of this body would be in, refused as that save's is.
      const inLocale = resolveLocale(ctx.project, locale, COULD_NOT_VALIDATE_BODY)
      // A body: the schema check a save makes, measured against the same
      // draft. A failure is the report, not a refusal — the call did what it
      // was asked — so only a schema that cannot be used at all is an error.
      // One batch cache for both reads, so the schema is read once.
      const cache = newSchemaBatchCache()
      const check = await services.schemas.check(ctx, schema, 'current', content, { cache })
      // And the widget rules a save adds, on the body as given and in its
      // locale: there is no stored row to merge it over.
      const widgets =
        check.outcome === 'ok' || check.outcome === 'invalid'
          ? await services.schemas.checkWidgets(
              ctx,
              schema,
              'current',
              { merged: content, stored: content, locale: inLocale },
              { cache },
            )
          : {}
      switch (check.outcome) {
        case 'ok':
          return Object.keys(widgets).length > 0
            ? { valid: false, fields: widgets }
            : { valid: true, fields: {} }
        case 'invalid':
          return { valid: false, fields: { ...widgets, ...check.fields } }
        case 'missing':
          throw new NotFoundException(NO_SUCH_SCHEMA)
        case 'broken':
          throw new FieldValidationException(
            { schema: brokenSchema(schema) },
            COULD_NOT_VALIDATE_BODY,
          )
      }
    },
  })
}
