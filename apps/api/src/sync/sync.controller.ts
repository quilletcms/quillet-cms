import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import type { ZodType } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { bulkSchema, COULD_NOT_DIFF, COULD_NOT_PUSH, diffSchema } from './inputs'
import { SyncService, type BulkResult, type DiffResult } from './sync.service'

/** What a compare answers: one entry per document, either side has. */
export type DiffResponse = { results: DiffResult[] }

/** What a push answers: one entry per document and per deletion asked for. */
export type BulkResponse = { results: BulkResult[] }

/**
 * The two routes only the CLI calls.
 *
 * Under `sync/` rather than as `documents:diff` and `documents:bulk`: Express 5
 * reads a `:` in a path as the start of a parameter name, so the verb-suffixed
 * form the original design used cannot be registered at all. A folder of its
 * own also keeps the surface honest — neither of these is an operation on the
 * `documents` resource, one is a comparison and the other is a batch.
 *
 * `diff` needs only `content:read`, because it reads: a CI job checking whether
 * a branch is in sync should not need permission to change anything. `bulk`
 * needs `content:write`, and nothing more — a push produces drafts, and
 * publishing stays a separate call with a separate scope.
 *
 * Note the body size: Nest's JSON parser accepts 100kB by default, so a push of
 * five hundred real documents will need that limit raised before it fits. The
 * batch limit here is about transaction size, not about what the transport can
 * carry.
 */
@Controller('api/v1/projects/:project/envs/:env/sync')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post('diff')
  // 200 rather than Nest's default 201: nothing was created, and nothing could
  // have been — this route only reads.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'sync.diff',
    summary: 'Compare a working copy',
    description:
      'Send the scope this checkout manages — folders, each optionally narrowed ' +
      'to some locales — and the hash of every file in it; the answer says which ' +
      'way each document has moved. Read-only, so it needs only `content:read` — ' +
      'a CI job checking whether a branch is in sync should not need permission ' +
      'to change anything.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: diffSchema,
    status: 200,
    response: view('DiffResponse'),
    responseDescription: 'One entry per document, whichever side holds it.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async diff(@Req() req: Request, @Body() body: unknown): Promise<DiffResponse> {
    const input = parse(diffSchema, body, COULD_NOT_DIFF)
    return { results: await this.sync.diff(contextOf(req), input) }
  }

  @Post('bulk')
  // 200 as well: some of the batch may have been created and some updated, and
  // the body says which — a single status code cannot.
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'sync.bulk',
    summary: 'Push a working copy',
    description:
      'Up to 500 documents and deletions together, in one transaction. A push ' +
      'produces drafts and never publishes. An optional `scope` makes the server ' +
      'refuse any entry outside it, so a mis-configured checkout cannot push past ' +
      'its own config. Any entry may carry `baseHash` — the head the lock file ' +
      'recorded, or `null` for "must not exist yet"; one stale base refuses the ' +
      'whole batch with 409 `base_mismatch`. On a deletion the same three states ' +
      'read as: a hash deletes only that head, `null` asserts there is nothing to ' +
      'delete and so is a no-op answering `not-found`, and leaving it out deletes ' +
      'whatever is there. A deletion of a document live content still references ' +
      'refuses the whole batch with 409 `in_use`. A document named twice in the same ' +
      'half of a call is refused with 422 on the second entry: two entries for one ' +
      'document are two answers to one question. Note the transport: the body ceiling ' +
      'is `JSON_BODY_LIMIT` — 10MB by default — and a batch over it comes back as ' +
      'a 413 rather than being truncated. A write that brings a deleted key back ' +
      'reports `updated` even when the bytes are unchanged and no version is appended: ' +
      'the key is serving again, and `unchanged` would have a lock file record nothing ' +
      'about a change the push had just made. ' +
      'A schema binds a *key* rather than one locale: a translation that sends no ' +
      '`schema:` is bound by the default locale’s row — sanitised, validated and ' +
      'reference-checked against it, on save and on publish alike — and a folder’s ' +
      '`defaultSchema` fills the gap only where no row for the key names one. ' +
      '`schema: null` clears this row’s own binding, and is refused with 422 on `schema` ' +
      'where nothing else is left to bind the document: a write always carries a body, ' +
      'and an unbound body is stored and served exactly as it was sent, so unbinding ' +
      'and supplying content in one call is one request from sanitised to raw on the ' +
      'delivery API. It stays legal wherever nothing is unbound by it — a document the ' +
      'folder’s default still binds, and one that never had a binding. Delete the ' +
      'document to write a body without one. ' +
      'Deleting that row does not unbind the key: its component is read from that row ' +
      'whether or not the row is deleted, so every translation stays bound to it, ' +
      'including one written after the delete. The remaining translations are given ' +
      'that component explicitly as well, in the same transaction; a key with more ' +
      'than 100 of them refuses the batch with 409 `in_use` instead. ' +
      'A field marked `x-quillet.translatable: false` is shared across locales: it ' +
      'exists in the default locale only, and a body for another locale that holds ' +
      'one is refused at that path rather than having it dropped — so a push never ' +
      'silently loses what a file says. Every merge takes the default locale’s value ' +
      'there, and it is not listed in `_meta.fallbacks`: it is not untranslated, it is ' +
      'shared. Inside a list or a block list the flag is inert, because an array is ' +
      'merged whole. ' +
      'A rich text field — `x-quillet.widget: "richtext"` — is sanitised before the body ' +
      'is validated or hashed: the tags `p br strong em u s a h1–h6 ul ol li blockquote ' +
      'pre code hr`, `href` and `title` on a link, and the schemes `http https mailto tel`. ' +
      'Everything else is dropped and its text kept, `maxLength` is measured afterwards, ' +
      'and sanitising is idempotent — so a pull after a push converges. A link field ' +
      'holds `{ label?, href }` or `{ label?, ref }`, exactly one of the two; a `ref` ' +
      'names a live json document, joins `refs[]` and is served exactly as written. ' +
      'A template field — `x-quillet.widget: "template"` on a string, with ' +
      '`x-quillet.placeholders` listing up to 20 names such as `count` or `user.name`, ' +
      'each at most 64 characters — holds text whose `{{ name }}` placeholders are ' +
      'exactly the declared ones: each at ' +
      'least once, in any order and any number of times, and no others. `\\{{` is an ' +
      'escape and names nothing. Text that differs is refused at its path with "Use ' +
      'exactly these placeholders: {{ count }}, {{ user.name }}." (the declared order), ' +
      'or "This text takes no placeholders." where none are declared. A translation is ' +
      'checked on the body it resolves to, so one that inherits the default locale’s text ' +
      'is accepted. ' +
      'A plural field — `x-quillet.widget: "plural"` on an object with no `properties`, ' +
      '`required` or `additionalProperties`, and `placeholders` as a template has them — ' +
      'holds one text per CLDR plural form of the row’s own locale: exactly those keys, ' +
      '`one` and `other` for `en-US`, `one`, `few`, `many` and `other` for `uk-UA`. Other ' +
      'keys are refused at the field with "Give exactly these forms for uk-UA: one, few, ' +
      'many, other.", and a form that is empty or not text, or whose placeholders differ, ' +
      'at `content.<path>.<form>`. A plural is checked on the row as written, in its ' +
      'locale; a translation that leaves it out is not checked and inherits the default ' +
      'locale’s plural whole, never some forms of each, and `_meta.fallbacks` names the ' +
      'field once. A plural takes no `default`. ' +
      'A `{ "$asset": "<id>" }` pointer is extracted into the document’s `assets[]` ' +
      'exactly as a `$ref` is: distinct and sorted, never settable, empty for a schema ' +
      'document. That list is what an asset’s `…/references` reads and what refuses its ' +
      'deletion with 409 `in_use`, and both are asked of the **project** rather than of ' +
      'one environment — an asset is project-scoped and the documents pointing at it are ' +
      'not, so a pointer in `staging` keeps the file alive for `main` and each referrer ' +
      'is named with its `env`. An id outside the grammar is 422 `content.<path>`: "Not ' +
      'an asset id.", wherever it sits, because it can never resolve; a pointer inside a ' +
      'schema document is "A schema cannot hold an asset." Where the schema marks the ' +
      'slot — `x-quillet.widget` `image`, `video` or `file` — the target is checked, one ' +
      'sentence per way it can be wrong: `No asset "…".`, `"logo.pdf" is not an image.` ' +
      'or `is not a video.` for the family a widget insists on, `"logo.pdf" is not one ' +
      'of: image/png, image/svg+xml.` for an `accept`, and `"hero.png" is 30 MB; this ' +
      'field allows at most 10 MB.` for a `maxBytes`. A pointer in a slot the schema ' +
      'never marked, or in a document with no schema, is extracted and guarded but not ' +
      'checked — the permissive rule an unmarked `$ref` gets. ' +
      'A block of a list that names two or more components must say which one it is, ' +
      'with `_component`: which component a block is decides whose rules it is under. ' +
      'A list naming one component leaves it optional. So a list that gains a second ' +
      'component needs `_component` added to the blocks already stored under it — until ' +
      'then a push carrying them is refused, one message per block, and nothing stored ' +
      'is changed or lost. ' +
      'Every write here also derives the document’s `preview` — the value of the ' +
      'component’s `x-quillet.preview` field in the body being written, trimmed and cut ' +
      'to 120 characters — from the schema version the write was measured against. It ' +
      'is what labels an instance in a listing, a picker and a validate report, so a ' +
      'push relabels what it writes and nothing else. ' +
      '`_singletons/` is an ordinary content prefix here — `_singletons/<name>` holds ' +
      'the one instance of the component `<name>`, is bound to it by its key whether or ' +
      'not that component still carries the flag, and is ' +
      'covered by the whole-environment scope or by naming the folder. Pushing a ' +
      'second instance of a singleton component, at any other key, is refused at that ' +
      'entry, and so is an `_index` in an ordinary folder naming one as its ' +
      '`defaultSchema` — as is the ' +
      'component itself, if the flag goes on while documents are instances of it or an ' +
      '`_index` defaults to it. ' +
      'Deleting a component (`_schemas/<name>`) is refused with 409 `in_use` and the ' +
      'message `This component is in use.` while anything is bound to it — a live json ' +
      'document by its own `schema`, by the default locale’s row for its key, by a ' +
      'folder’s `defaultSchema` or by being its singleton, or another component that ' +
      'embeds or references it; `usedBy` names the ' +
      'first 50, sorted by key then locale. Documents and components deleted in the same ' +
      'batch do not count, so a push may stop using a component and remove it at once. ' +
      'Deleting a folder’s `_index` in the default locale is refused the same way, with ' +
      'the message `This folder binds documents to a component.`, while its ' +
      '`defaultSchema` is what binds live documents under it — `usedBy` names them, and ' +
      'documents deleted in the same batch do not count. Pushing that same `_index` ' +
      '*without* a `defaultSchema` is refused identically, because it takes the same ' +
      'binding away — the writes of a batch are applied before its deletions, so ' +
      'emptying a folder and deleting the documents it binds are two pushes. No ' +
      'operation may leave a ' +
      'document whose stored body was written under a binding without that binding: an ' +
      'unbound body is stored and served exactly as it was sent. An `_index` in any ' +
      'other locale binds nothing and is never refused for this.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: bulkSchema,
    status: 200,
    response: view('BulkResponse'),
    responseDescription: 'One entry per document and per deletion asked for.',
    // `baseMismatch` rather than `conflict` or `inUse`: one key per status, and
    // this route's 409 is any of the three envelopes — the key documents all.
    errors: ['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'validation'],
  })
  async bulk(@Req() req: Request, @Body() body: unknown): Promise<BulkResponse> {
    const input = parse(bulkSchema, body, COULD_NOT_PUSH)
    return { results: await this.sync.bulk(contextOf(req), input) }
  }
}

/** The body as the schema says it is, or a 422 under the route's heading. */
function parse<T>(schema: ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data
}
