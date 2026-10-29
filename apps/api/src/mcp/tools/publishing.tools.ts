import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Actor } from '../../auth/actor'
import {
  MAX_DOCUMENTS,
  publishSchema,
  unpublishSchema,
} from '../../documents/publishing.controller'
import type { Need } from '../../projects/guards/authorise'
import { defineTool, fields } from './define'
import type { ToolServices } from './index'

/**
 * `publishing.publish`, `.unpublish` and `.impact`: `@RequireRole('viewer')`
 * with `@RequireScope('content:publish')` carrying the weight, as on the
 * routes. A person still needs `editor`, because `SCOPE_MIN_ROLE` says so for
 * that scope; `viewer` is only the floor a CI key's role check would have been.
 */
const PUBLISH: Need = { role: 'viewer', scopes: ['content:publish'] }

/**
 * What delivery serves: putting drafts live, taking them down, and asking
 * what putting one live would do. Its own scope, separate from saving, so a
 * connection may be allowed to draft without being allowed to release.
 */
export function registerPublishingTools(server: McpServer, actor: Actor, services: ToolServices) {
  defineTool(server, actor, {
    name: 'publish_documents',
    title: 'Publish documents',
    description:
      'Makes the current drafts of up to ' +
      `${MAX_DOCUMENTS} documents live for readers, all or none: one refusal publishes ` +
      'nothing. Answers one result per document — `published`, or `unchanged` when that ' +
      'draft was already live. Give an entry the `version` you reviewed to have it refused ' +
      'if the draft has moved on since. `get_publish_impact` says beforehand what a ' +
      'publish of one document would change.',
    scope: 'content:publish',
    readOnly: false,
    // It replaces what readers see, but the version it replaces stays in the
    // history and publishing it again brings it back; MCP reads a write tool
    // that says nothing here as destructive, so it is said.
    destructive: false,
    // The same call twice publishes nothing the second time: each entry
    // answers `unchanged`, and nothing moves or is announced.
    idempotent: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      // The route's own schema, so the batch is held to the route's bound in
      // the route's words — and the `version` precondition is the route's.
      documents: publishSchema.shape.documents.describe(
        'The documents to publish: each a `key`, optionally its `locale` (left out, the ' +
          'project’s default) and the `version` you reviewed.',
      ),
    },
    run: async ({ project, environment, documents }, who) => {
      const ctx = await services.context.content(who, project, environment, PUBLISH)
      return { results: await services.publishing.publish(ctx, documents) }
    },
  })

  defineTool(server, actor, {
    name: 'unpublish_documents',
    title: 'Unpublish documents',
    description:
      `Takes up to ${MAX_DOCUMENTS} documents down: readers stop seeing them at once, ` +
      'while each draft stays as it was. All or none. Answers one result per document — ' +
      '`unpublished`, or `unchanged` when nothing of it was live.',
    scope: 'content:publish',
    readOnly: false,
    // Readers lose the page the moment this answers.
    destructive: true,
    idempotent: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      documents: unpublishSchema.shape.documents.describe(
        'The documents to unpublish: each a `key` and optionally its `locale` (left out, ' +
          'the project’s default).',
      ),
    },
    run: async ({ project, environment, documents }, who) => {
      const ctx = await services.context.content(who, project, environment, PUBLISH)
      return { results: await services.publishing.unpublish(ctx, documents) }
    },
  })

  defineTool(server, actor, {
    name: 'get_publish_impact',
    title: 'Preview a publish',
    description:
      'What publishing one document’s current draft would do, without doing it: the ' +
      'version that would go live, the live documents that show it through a reference, ' +
      'the locales that would fall back to it, and — in `problems` and `blockers` — why ' +
      'the publish would be refused, if it would.',
    scope: 'content:publish',
    readOnly: true,
    input: {
      project: fields.project,
      environment: fields.environment,
      key: fields.key,
      locale: fields.locale,
    },
    run: async ({ project, environment, key, locale }, who) => {
      const ctx = await services.context.content(who, project, environment, PUBLISH)
      return services.impacts.impact(ctx, key, locale)
    },
  })
}
