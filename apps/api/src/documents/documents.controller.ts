import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { contextOf } from './context'
import {
  DocumentsQueryService,
  type DocumentPage,
  type VersionPage,
} from './documents-query.service'
import { DocumentsService } from './documents.service'
import { EnvironmentParamGuard } from './environment-param'
import { DOCUMENT_TYPES } from './folder-settings'
import { COULD_NOT_SAVE, documentBodySchema, joinKey } from './inputs'
import { COULD_NOT_REVIEW, TranslationsService } from './translations.service'
import type { DocumentView, ReferencesView, TranslationsView, WorkQueuePage } from './views'
import { WORK_QUEUE_VIEWS } from './views'
import {
  COULD_NOT_LIST_WORK,
  QUEUE_DEFAULT_LIMIT,
  QUEUE_MAX_LIMIT,
  WorkQueueService,
} from './work-queue.service'

const MAX_LIMIT = 500
export const DEFAULT_LIMIT = 100

/**
 * How many versions one page may carry.
 *
 * Smaller than a document listing's 500 because every entry may carry a body:
 * `bodies=1` over a hundred versions of a long page is already a large
 * response, and the panel that reads this shows a dozen at a time.
 */
export const MAX_VERSIONS = 100
export const DEFAULT_VERSIONS = 50

const listQuerySchema = z.object({
  prefix: z.string().optional(),
  locale: z.string().optional(),
  type: z.enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`).optional(),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_LIMIT : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT,
      `Ask for between 1 and ${MAX_LIMIT} documents.`,
    ),
  cursor: z.string().optional(),
  includeIndex: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')
    .meta({
      description:
        'When `true`, folder `_index` documents are listed as rows of their own. A backup ' +
        'needs this to find a folder that holds nothing else; a tree does not.',
    }),
})

const versionsQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'One of the project’s locales. Defaults to the project’s default.' }),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_VERSIONS : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_VERSIONS,
      `Ask for between 1 and ${MAX_VERSIONS} versions.`,
    )
    .meta({
      description: `How many versions to return: 1 to ${MAX_VERSIONS}. Defaults to ${DEFAULT_VERSIONS}.`,
    }),
  cursor: z
    .string()
    .optional()
    .meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
  bodies: z
    .enum(['0', '1'])
    .optional()
    .meta({ description: '`1` includes each version’s body. Omitted by default.' }),
})

/**
 * What the work queue was asked for.
 *
 * `view` is required and has no default: the four views are four different
 * questions, and guessing one would be answering something nobody asked. The
 * three filters are all optional and all in the URL, so a page of unfinished
 * work is a link somebody can send.
 */
const workQueueQuerySchema = z.object({
  view: z
    .enum(WORK_QUEUE_VIEWS, `Choose one of: ${WORK_QUEUE_VIEWS.join(', ')}.`)
    .meta({ description: 'Which kind of unfinished work to list.' }),
  prefix: z
    .string()
    .optional()
    .meta({ description: 'A folder path ending in a slash, such as `docs/guides/`.' }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'One of the project’s locales. Left out, every locale is listed.' }),
  schema: z.string().optional().meta({
    description:
      'The component in force for the key — the content type. Left out, every type is listed.',
  }),
  limit: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value === '' ? QUEUE_DEFAULT_LIMIT : Number(value),
    )
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= QUEUE_MAX_LIMIT,
      `Ask for between 1 and ${QUEUE_MAX_LIMIT} rows.`,
    )
    .meta({
      description: `How many rows to return: 1 to ${QUEUE_MAX_LIMIT}. Defaults to ${QUEUE_DEFAULT_LIMIT}.`,
    }),
  cursor: z
    .string()
    .optional()
    .meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
})

/**
 * What a review claims it was taken against.
 *
 * Both numbers are required, and `strictObject` so a client that sent a hash
 * or a timestamp instead is told rather than silently reviewing against
 * whatever is current — which is the one thing this route exists to prevent.
 */
const reviewBodySchema = z.strictObject({
  sourceVersion: z
    .number('Send the source version you reviewed against.')
    .int('Send the source version you reviewed against.')
    .positive('Send the source version you reviewed against.')
    .meta({
      description: 'The source’s current version number, as the translations view gave it.',
    }),
  version: z
    .number('Send the translation version you reviewed.')
    .int('Send the translation version you reviewed.')
    .positive('Send the translation version you reviewed.')
    .meta({ description: 'This translation’s current version number.' }),
})

/**
 * The one parameter every single-document route takes.
 *
 * Its value is settled by `resolveLocale` against the project rather than by a
 * schema — a locale the project does not declare is a 422, and only the project
 * knows which those are — so this describes the shape and nothing more.
 */
export const localeQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'One of the project’s locales. Defaults to the project’s default.' }),
})

/**
 * The management API's content routes: read, write, delete, history.
 *
 * The key is a wildcard because it is a path — `docs/guides/intro` is one key
 * and not three segments to be walked. History lives under `/versions/*key`
 * rather than `/documents/*key/versions` for the same reason, and the
 * references of a document under `/references/*key`: a suffix would be
 * ambiguous with the perfectly legal keys `docs/versions` and `docs/references`.
 *
 * Reads need `content:read` and a viewer's role; writes need `content:write`
 * and an editor's. `EnvironmentParamGuard` runs last of the three, so a caller
 * who may not see the project never learns which environments it has.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('documents')
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly queries: DocumentsQueryService,
    private readonly translationsService: TranslationsService,
    private readonly workQueue: WorkQueueService,
  ) {}

  @Get('documents')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.list',
    connectedApp: true,
    summary: 'List documents',
    description:
      'Drafts included, bodies excluded: a page of a hundred documents would ' +
      'otherwise carry a hundred bodies to draw a tree. Page with `cursor`, which is ' +
      'opaque and encodes both the key and the locale it stopped at. Folder ' +
      '`_index` documents are not content and appear only under `includeIndex=true`. ' +
      '`preview` is the value of the component’s `x-quillet.preview` field in this ' +
      'document’s current body, trimmed and cut to 120 characters, or `null`. It is ' +
      'derived on every save from the schema version the save was measured against: ' +
      'changing a component’s preview field relabels an instance on its next save, not ' +
      'on the change. The dashboard labels an instance `preview ?? title ?? key`. ' +
      '`_singletons/<name>` holds the one instance of a singleton component — a ' +
      'component whose body carries `x-quillet.singleton: true`. Its `effectiveSchema` ' +
      'is that component whatever the row or the folder says — and whether or not the ' +
      'component still carries the flag, because the key is the binding and the flag ' +
      'decides how many instances there may be rather than what one is bound to — and ' +
      '`schemaSource` is ' +
      '`singleton`; a `schema` on it is refused, and creating the component’s instance ' +
      'anywhere else is too. Unlike `_schemas/`, the folder is served and listed by ' +
      'delivery.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: listQuerySchema,
    status: 200,
    response: view('DocumentPage'),
    responseDescription: 'One page of documents.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<DocumentPage> {
    const parsed = listQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not list the documents.')
    }
    return this.queries.list(contextOf(req), parsed.data)
  }

  @Get('documents/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.get',
    connectedApp: true,
    summary: 'Read a document',
    description:
      'The draft head, body included — what the dashboard edits. ' +
      '`preview` is the value of the component’s `x-quillet.preview` field in this ' +
      'document’s current body, trimmed and cut to 120 characters, or `null`. It is ' +
      'derived on every save from the schema version the save was measured against: ' +
      'changing a component’s preview field relabels an instance on its next save, not ' +
      'on the change. The dashboard labels an instance `preview ?? title ?? key`. ' +
      '`_singletons/<name>` holds the one instance of a singleton component — a ' +
      'component whose body carries `x-quillet.singleton: true`. Its `effectiveSchema` ' +
      'is that component whatever the row or the folder says — and whether or not the ' +
      'component still carries the flag, because the key is the binding and the flag ' +
      'decides how many instances there may be rather than what one is bound to — and ' +
      '`schemaSource` is ' +
      '`singleton`; a `schema` on it is refused, and creating the component’s instance ' +
      'anywhere else is too. Unlike `_schemas/`, the folder is served and listed by ' +
      'delivery.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('DocumentView'),
    responseDescription: 'The document, with its content.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async get(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    return this.queries.get(contextOf(req), joinKey(key), locale)
  }

  @Put('documents/*key')
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'documents.put',
    connectedApp: true,
    summary: 'Create or update a document',
    description:
      'Appends a version and moves the draft head. It never publishes: what ' +
      'delivery serves only changes when `publish` says so. ' +
      'Sending content equal to the head is a no-op rather than an empty version, and ' +
      'a `message` sent with it is discarded along with it: a commit message describes ' +
      'a version, and a no-op save has no version for it to sit on. Metadata in the ' +
      'same request is still applied. Send `If-Match: W/"<contentHash>"` to make the ' +
      'save conditional on the version you were editing. ' +
      'A translation is measured against the body a reader will get: this locale’s ' +
      'fields merged over the default locale’s current draft, which is how delivery ' +
      'resolves it. So an empty translation of a page with a required field is ' +
      'accepted, and one that sets that field to the wrong type is not. ' +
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
      'Saving a folder’s `_index` in the default locale *without* a `defaultSchema` is ' +
      'the same removal made from the other side, and is refused the same way the ' +
      'deletion of that `_index` is: 409 `in_use` with the message `This folder binds ' +
      'documents to a component.` and `usedBy` naming the live documents its ' +
      '`defaultSchema` binds. It is decided on the settings as parsed, so a ' +
      '`defaultSchema` of the wrong type or of a name no key could hold is a removal ' +
      'like any other — those fields are dropped rather than refused. Naming a ' +
      '*different* component is not a removal: the documents move to it and none of ' +
      'them is left bound to nothing. An `_index` in any other locale binds nothing and ' +
      'is never refused for this. ' +
      'A field marked `x-quillet.translatable: false` is shared across locales: it ' +
      'exists in the default locale only, and a body for another locale that holds ' +
      'one is refused at that path rather than having it dropped — so a push never ' +
      'silently loses what a file says. Every merge takes the default locale’s value ' +
      'there, and it is not listed in `_meta.fallbacks`: it is not untranslated, it is ' +
      'shared. Inside a list or a block list the flag is inert, because an array is ' +
      'merged whole. ' +
      '`_component` is reserved. When the API compiles a schema it adds ' +
      '`properties._component: { "const": "<the schema’s own name>" }` to the compiled ' +
      'copy — first, so the generated interface leads with it; never in `required`, so a ' +
      'body may omit it; on every schema it loads, not only the one being compiled. ' +
      'Stored bodies are untouched and `additionalProperties: false` is unaffected, ' +
      'because the property is in `properties`. A body that carries it must name the ' +
      'schema it is being checked against. That is what makes a block list’s `oneOf` ' +
      'decidable where two components have the same shape, and what gives the generated ' +
      'types a discriminant. An embedded component’s body may carry it; a *group* — an ' +
      'inline object with `properties` of its own — may not, because a group is not a ' +
      'component and has no name, which is how a reader tells the two apart. ' +
      'A `_component` on a group is refused whether or not the group closes itself. ' +
      'In a block list that names two or more components it is **required**: which ' +
      'component a block is decides whose rules that block is under, so a block that ' +
      'leaves it out is refused with "Say which component this block is." at the block’s ' +
      'own path. A list that names one component keeps it optional — every block in it is ' +
      'that component — so a list that *gains* a second component needs `_component` ' +
      'added to the blocks already stored under it: until then those bodies are refused ' +
      'by this route and by `publish`, one message per block, and nothing about them is ' +
      'changed or lost. ' +
      'A rich text field — `x-quillet.widget: "richtext"` — is sanitised before the body ' +
      'is validated or hashed: the tags `p br strong em u s a h1–h6 ul ol li blockquote ' +
      'pre code hr`, `href` and `title` on a link, and the schemes `http https mailto tel`. ' +
      'Everything else is dropped and its text kept, `maxLength` is measured afterwards, ' +
      'and sanitising is idempotent — so the answer carries the stored body and a pull ' +
      'after a push converges. A link field holds `{ label?, href }` or `{ label?, ref }`, ' +
      'exactly one of the two; a `ref` names a live json document, joins `refs[]` and is ' +
      'served exactly as written. ' +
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
      'Which is why a schema document — a body under `_schemas/` — is refused when it ' +
      'uses a shape those rules cannot be applied through: `anyOf`, `allOf`, `not`, ' +
      '`if`/`then`/`else`, `contains`, `dependentSchemas`, `dependentRequired`, ' +
      '`propertyNames`, `patternProperties`, `unevaluatedProperties`, ' +
      '`unevaluatedItems`, an anchor keyword, an `additionalProperties` other than ' +
      '`false`, or a `$ref` to a pointer (`#/…`). Each of them can put a field where the ' +
      'walk that finds rich text, links, references and groups cannot report it, so the ' +
      'shape is refused rather than stored and half-enforced; one schema points at ' +
      'another by name, and §3.7 already calls all of these uneditable as a form. ' +
      '`preview` is the value of the component’s `x-quillet.preview` field in this ' +
      'document’s current body, trimmed and cut to 120 characters, or `null`. It is ' +
      'derived on every save from the schema version the save was measured against: ' +
      'changing a component’s preview field relabels an instance on its next save, not ' +
      'on the change. The dashboard labels an instance `preview ?? title ?? key`. ' +
      '`_singletons/<name>` holds the one instance of a singleton component — a ' +
      'component whose body carries `x-quillet.singleton: true`. Its `effectiveSchema` ' +
      'is that component whatever the row or the folder says — and whether or not the ' +
      'component still carries the flag, because the key is the binding and the flag ' +
      'decides how many instances there may be rather than what one is bound to — and ' +
      '`schemaSource` is ' +
      '`singleton`; a `schema` on it is refused, and creating the component’s instance ' +
      'anywhere else is too — including through a folder, so an `_index` in an ordinary ' +
      'folder may not name a singleton as its `defaultSchema`. The flag itself is refused in the other ' +
      'direction for the same reason: a component cannot become a singleton while ' +
      'documents are instances of it or an `_index` defaults to it, so neither value is ' +
      'ever left contradicting the other. Unlike `_schemas/`, the folder is served and ' +
      'listed by delivery.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    headers: [
      {
        name: 'If-Match',
        description:
          'The `contentHash` of the version the editor was holding, quoted as ' +
          '`W/"<contentHash>"`. When present and no longer the head, the save is ' +
          'refused with 409 `conflict` and nothing is written — a document that does ' +
          'not exist is never the head, so any header at all refuses one, and a deleted ' +
          'document does not exist: its last hash will not revive it. A header ' +
          'this API could not have issued (`*`, a list, anything but a quoted 64-character ' +
          'lowercase-hex hash) is a 422 `validation_failed` on `_form` instead, because it ' +
          'is a request to fix rather than a race to retry. Absent, the save overwrites ' +
          'whatever is there, which is what a CLI push and every client written before ' +
          'this header existed do.',
      },
    ],
    body: documentBodySchema,
    status: 200,
    response: view('DocumentView'),
    responseDescription: 'The document as it now stands.',
    // `inUse` rather than `conflict`: one key per status, and this route's 409
    // is either envelope — a lost race, or an `_index` save that would unbind
    // the documents under its folder.
    errors: ['forbidden', 'notFound', 'inUse', 'payloadTooLarge', 'validation'],
  })
  async put(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Body() body: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    const parsed = documentBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
    }
    const ifMatch = req.headers['if-match']
    return this.documents.upsert(contextOf(req), {
      ...parsed.data,
      key: joinKey(key),
      locale,
      // Express lowercases header names and may hand back an array for a
      // repeated one; a repeated `If-Match` is not a question a save asks, so
      // the first is taken and the service refuses it if it does not parse.
      ifMatch: Array.isArray(ifMatch) ? ifMatch[0] : ifMatch,
    })
  }

  /**
   * Soft, and 204: the document stops being served, its history stays, and a
   * later write to the same key brings it back where it left off.
   */
  @Delete('documents/*key')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'documents.delete',
    connectedApp: true,
    summary: 'Delete a document',
    description:
      'Soft: the document stops being served, its history stays, and a later write ' +
      'to the same key brings it back where it left off. Refused with 409 `in_use` ' +
      'while live content still references the key — the references route says what. ' +
      'Deleting a component (`_schemas/<name>`) is refused with 409 `in_use` and the ' +
      'message `This component is in use.` while anything is bound to it — a live json ' +
      'document by its own `schema`, by the default locale’s row for its key, by a ' +
      'folder’s `defaultSchema` or by being its singleton, or another component that ' +
      'embeds or references it; `usedBy` names the ' +
      'first 50, sorted by key then locale. ' +
      'Deleting the default locale’s row of a key does not unbind the key: its component ' +
      'is read from that row whether or not the row is deleted, so every translation ' +
      'stays bound to it, including one written after the delete. The remaining ' +
      'translations are given that component explicitly as well, in the same ' +
      'transaction; a key with more than 100 of them is refused with 409 `in_use` ' +
      'instead. ' +
      'Deleting a folder’s `_index` in the default locale is refused the same way, with ' +
      'the message `This folder binds documents to a component.`, while its ' +
      '`defaultSchema` is what binds live documents under it — `usedBy` names them. No ' +
      'operation may leave a document whose stored body was written under a binding ' +
      'without that binding: an unbound body is stored and served exactly as it was ' +
      'sent. Delete those documents, or bind them directly, and the folder goes. An ' +
      '`_index` in any other locale binds nothing and is never refused for this. ' +
      'The folder’s `syncSource` is decided before the document is looked for, so an ' +
      'actor the folder refuses hears the same 403 whether or not the key exists: the ' +
      '404 is not an existence oracle for a folder the caller may not read.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 204,
    responseDescription: 'The document is no longer served.',
    // `inUse` rather than `conflict`: one key per status, and this route's 409
    // is either envelope — the key documents both.
    errors: ['forbidden', 'notFound', 'inUse', 'validation'],
  })
  async remove(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<void> {
    await this.documents.remove(contextOf(req), joinKey(key), locale)
  }

  @Get('references/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.references',
    connectedApp: true,
    summary: 'List what references a document',
    description:
      'Every live document in the environment whose current version points at this ' +
      'key, once per place it does. This is what the dashboard’s “Used by” panel ' +
      'reads, and what makes a refused delete actionable. A key that holds nothing ' +
      'still answers: the question is about the referrers. Under `references/` ' +
      'rather than `documents/{key}/references`, for the reason `versions/` is: a ' +
      'suffix after a wildcard key is ambiguous with the perfectly legal key ' +
      '`docs/references`. ' +
      'A link’s `ref` is reported here too, at the link’s own path. ' +
      '`preview` is the value of the component’s `x-quillet.preview` field in the ' +
      '*referrer’s* current body, trimmed and cut to 120 characters, or `null`. It is ' +
      'derived on every save from the schema version the save was measured against: ' +
      'changing a component’s preview field relabels an instance on its next save, not ' +
      'on the change. The dashboard labels an instance `preview ?? title ?? key`.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('ReferencesView'),
    responseDescription: 'Every place the document is referenced from, capped at 200.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async references(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<ReferencesView> {
    return this.queries.references(contextOf(req), joinKey(key), locale)
  }

  @Get('translations/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.translations',
    connectedApp: true,
    summary: 'How complete each locale of a document is',
    description:
      'Every project locale, in the project’s order, and whether this key exists in it ' +
      'and what it still inherits — measured on the *current* versions with the same ' +
      'merge a save and a publish use, so this, the editor’s inherited-fields panel and ' +
      'a publish’s refusal cannot disagree. Fields the component shares across locales ' +
      'are never counted as missing. Under `translations/` rather than ' +
      '`documents/{key}/translations`, for the reason `versions/` is. 404 when the key ' +
      'has no document in any locale, and for a data lake (`_lakes/<name>`), which exists ' +
      'only in the default locale.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    status: 200,
    response: view('TranslationsView'),
    responseDescription: 'One entry per project locale.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async translations(@Req() req: Request, @Param('key') key: unknown): Promise<TranslationsView> {
    return this.translationsService.translations(contextOf(req), joinKey(key))
  }

  @Post('translations/*key/review')
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'documents.review',
    summary: 'Record that a translation was reviewed against its source',
    description:
      'Completeness says what a translation still inherits; it says nothing about ' +
      'whether the source moved on since somebody last looked. This records which ' +
      'source version, and which version of the translation itself, an editor actually ' +
      'read — verified inside the write’s own transaction, so a save landing in between ' +
      'refuses the review with a 409 rather than recording a state nobody looked at. ' +
      'The source locale is not reviewable: it *is* what translations are reviewed ' +
      'against. Nothing is published and no version is appended; the whole translations ' +
      'view comes back so the caller need not read it again. Measured on drafts, like ' +
      'the completeness beside it.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    body: reviewBodySchema,
    status: 200,
    response: view('TranslationsView'),
    responseDescription: 'Every project locale, with the review recorded.',
    errors: ['forbidden', 'notFound', 'conflict', 'validation'],
  })
  async review(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale: string | undefined,
    @Body() body: unknown,
  ): Promise<TranslationsView> {
    const parsed = reviewBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_REVIEW)
    }
    return this.translationsService.review(contextOf(req), joinKey(key), locale, parsed.data)
  }

  @Get('work-queue')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.workQueue',
    connectedApp: true,
    summary: 'Find unfinished work across an environment',
    description:
      'One view at a time — rows with unpublished changes, locales with no translation, ' +
      'partial translations, and translations whose source has moved on since they were ' +
      'reviewed — filtered on the server rather than on a page a client already has. ' +
      'Keys are scanned in order in bounded batches: a request looks at a limited number ' +
      'of distinct keys, says how many in `scanned`, and hands back where the *scan* ' +
      'stopped, so a view that matches almost nothing still ends. Keep following ' +
      '`nextCursor` until it is null; a page with no items and a cursor is normal. ' +
      'Every row carries completeness, review and publication as separate facts. ' +
      'Measured on drafts, like the translations view it is computed with. Folder ' +
      '`_index` documents, `_schemas/` components and `_lakes/` data lakes never appear: ' +
      'none is content an editor finishes.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: workQueueQuerySchema,
    status: 200,
    response: view('WorkQueuePage'),
    responseDescription: 'One page of unfinished work.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async workQueuePage(@Req() req: Request, @Query() query: unknown): Promise<WorkQueuePage> {
    const parsed = workQueueQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST_WORK)
    }
    return this.workQueue.page(contextOf(req), parsed.data)
  }

  @Get('versions/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.versions',
    connectedApp: true,
    summary: 'Read a document’s history',
    description:
      'Under `versions/` rather than `documents/{key}/versions`, because a suffix ' +
      'would be ambiguous with the perfectly legal key `docs/versions`. Newest first, ' +
      'paged with `cursor` — opaque, and keyed on the version number — and without ' +
      'bodies unless `bodies=1`: a document edited daily for a year would otherwise ' +
      'answer a year of bodies to draw a list of dates. A deleted document still has ' +
      'a history; the versions are what a restore would be made of.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: versionsQuerySchema,
    status: 200,
    response: view('VersionPage'),
    responseDescription: 'One page of the document’s history, in this locale.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async versions(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query() query: unknown,
  ): Promise<VersionPage> {
    const parsed = versionsQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not read the document.')
    }
    return this.queries.history(contextOf(req), joinKey(key), {
      ...parsed.data,
      bodies: parsed.data.bodies === '1',
    })
  }
}
