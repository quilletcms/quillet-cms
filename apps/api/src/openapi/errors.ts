import type { ReferenceObject, SchemaObject } from '@nestjs/swagger'
import { z } from 'zod'
import { ASSET_VISIBILITIES } from '../assets/visibility'
import { OAUTH_ERROR_CODES } from '../auth/oauth-server/oauth-error'
import { RESPONSE_VIEWS } from './components'
import { namedComponents } from './zod-to-openapi'

/** One human-readable message per input, keyed by the input's path. */
const fields = z.record(z.string(), z.string())

/**
 * Every error envelope this API can answer with, as reusable components.
 *
 * Reusable rather than inlined per route because they are a contract of their
 * own: a generated client writes one `ValidationError` type and one branch that
 * renders it, and would write twenty-two identical anonymous ones from a
 * document that repeated the shape at every status code.
 *
 * The keys are the component names, and the schemas are the exact bodies
 * `FieldValidationException`, `WriteConflictException`, `BaseMismatchException`,
 * `RateLimitGuard`, `SyncService` and `FieldErrorFilter` construct. Every one of them is
 * `{ error: <snake_case code>, message, ...extras }`: `error` is the field a
 * generated client branches on, so it means the same thing in all of them.
 */
export const ERROR_SCHEMAS = {
  ValidationError: z
    .object({
      error: z.literal('validation_failed'),
      message: z.string(),
      /** Keyed by input path — `locale`, or `documents.7.content` in a batch. */
      fields,
    })
    .meta({
      description:
        'Input the API refused, with one message per offending field. The keys are ' +
        'dotted paths into the request, so a form can place every message under the ' +
        'input that caused it. The one key that is not a path is `_form`: a problem ' +
        'with the body as a whole — an array that is empty, a scalar where an object ' +
        'belongs — has no field to sit under and belongs in the banner.',
    }),
  ForbiddenBatch: z
    .object({
      error: z.literal('batch_forbidden'),
      message: z.string(),
      /** Keyed by document key rather than by form field. */
      fields,
    })
    .meta({
      description:
        'A batch refused entry by entry, keyed by document key. Answered by the CLI ' +
        'push route, so one call tells a working copy about every folder it may not ' +
        'write. Its code is `batch_forbidden` rather than `forbidden`, because a guard ' +
        'turning the actor away outright shares the same status and is a different answer.',
    }),
  Conflict: z.object({ error: z.literal('conflict'), message: z.string() }).meta({
    description:
      'Two writers reached the same document at once and this one lost every ' +
      'attempt it was allowed. Nothing is broken: read again and retry.',
  }),
  NotRevoked: z.object({ error: z.literal('not_revoked'), message: z.string() }).meta({
    description:
      'A credential that still works cannot be removed. Revoke it first — a live key or ' +
      'token is evidence of what can reach the project until somebody has decided it ' +
      'should not.',
  }),
  GroupInUse: z.object({ error: z.literal('group_in_use'), message: z.string() }).meta({
    description:
      'An access group a key that is not revoked belongs to, or a limit names, cannot be ' +
      'deleted: it would change what those keys read without anybody choosing it. Move the ' +
      'keys and the limits to another group first.',
  }),
  BaseMismatch: z
    .object({
      error: z.literal('base_mismatch'),
      message: z.string(),
      conflicts: z.array(
        z.object({
          key: z.string(),
          locale: z.string(),
          remoteVersion: z.number().nullable(),
          remoteHash: z.string().nullable(),
        }),
      ),
    })
    .meta({
      description:
        'A push named a base for some documents and the server has moved past it. ' +
        'Nothing was applied. `conflicts` lists each one with the head it has now; ' +
        'pull, resolve, and push again.',
    }),
  InUse: z
    .object({
      error: z.literal('in_use'),
      message: z.string(),
      usedBy: z.array(z.object({ key: z.string(), locale: z.string() })),
    })
    .meta({
      description:
        'The document is still referenced by live content, so it was not deleted and ' +
        'a batch containing the deletion applied nothing. `usedBy` names the first 50 ' +
        'referrers; the references route lists them in full, with the path of each. ' +
        'A component is refused with the same code and its own sentence, ' +
        '`This component is in use.`, while a live json document is bound to it — by ' +
        'its own `schema`, by the default locale’s row for its key, by a folder’s ' +
        '`defaultSchema`, or by being its singleton — or another component embeds or ' +
        'references it. Documents and components being ' +
        'deleted in the same batch do not count. A folder’s `_index` is refused with ' +
        'the same code and its own sentence, `This folder binds documents to a ' +
        'component.`, while its `defaultSchema` is what binds live documents under it — ' +
        'and so is a *save* of that `_index` that leaves the `defaultSchema` out, which ' +
        'takes the same binding away through the same reader: ' +
        'no operation may leave a document whose stored body was written under a ' +
        'binding without that binding.',
    }),
  LocaleInUse: z
    .object({
      error: z.literal('in_use'),
      message: z.string(),
      usedBy: z.array(z.object({ env: z.string(), key: z.string() })),
    })
    .meta({
      description:
        'A locale being removed from the project still has live documents, so the update ' +
        'applied nothing. A document here is what the document listing lists — live rows, ' +
        'folder `_index` metadata excluded — so every key named is one a client can reach. ' +
        'The message counts them per locale; `usedBy` names the first 50 ' +
        'keys that hold one, once per environment however many removed locales it is in, ' +
        'environments in key order then keys. Not the document `InUse` body: `usedBy` here ' +
        'is `{ env, key }`, not `{ key, locale }`. Remove or move those documents, then try again. ' +
        'The same body answers a **default locale being moved** while a binding is read ' +
        'from it: every binding is read from the row at the project default locale — a ' +
        'key from its default-locale row, a folder from its default-locale `_index`, a ' +
        'component from `_schemas/<name>`, which exists only in the default locale — so ' +
        'moving it would unbind content, and an unbound body is stored and served exactly ' +
        'as it was sent. `usedBy` names the rows a binding is read from rather than the ' +
        'documents bound by them, because those are the rows that would have to move.',
    }),
  AssetInUse: z
    .object({
      error: z.literal('in_use'),
      message: z.string(),
      usedBy: z.array(z.object({ env: z.string(), key: z.string(), locale: z.string() })),
    })
    .meta({
      description:
        'The file is still named by live content, so it was not deleted. Not the document ' +
        '`InUse` body: an asset is shared by every environment of a project, so each referrer ' +
        'says which environment it is in. `usedBy` names the first 50, sorted by environment, ' +
        'key and locale; the references route lists them in full, with the path of each.',
    }),
  QuotaExceeded: z
    .object({
      error: z.literal('quota_exceeded'),
      message: z.string(),
      usedBytes: z.number(),
      quotaBytes: z.number(),
    })
    .meta({
      description:
        'The project has filled `ASSET_PROJECT_QUOTA_BYTES` and the upload was not stored. ' +
        'The two numbers are on the body as well as in the sentence, so a dashboard can draw ' +
        'the bar without parsing prose. Delete something and try again.',
    }),
  VisibilityMismatch: z
    .object({
      error: z.literal('visibility_mismatch'),
      message: z.string(),
      requestedVisibility: z.enum(ASSET_VISIBILITIES),
      asset: RESPONSE_VIEWS.AssetView,
    })
    .meta({
      description:
        'The same bytes are already in the project with the other visibility, and the upload ' +
        'named the one it wanted. Nothing was stored and the existing file is unchanged — not ' +
        'even its visibility; `asset` is that file, so a client can offer it as it stands ' +
        'without a second request. An upload that sent no `visibility` part expressed no ' +
        'preference and is answered 200 with the existing asset instead.',
    }),
  StorageUnavailable: z.object({ error: z.literal('unavailable'), message: z.string() }).meta({
    description:
      'The asset store was reachable at boot and is not now, so the bytes were neither ' +
      'written nor removed. Nothing was half-applied. Transient.',
  }),
  NotEmpty: z
    .object({
      error: z.literal('not_empty'),
      message: z.string(),
      environments: z.array(z.object({ env: z.string(), documents: z.number() })),
    })
    .meta({
      description:
        'An import names a target environment that already holds documents — deleted ' +
        'ones included, because a deleted row still owns its key. Nothing was staged. ' +
        'A restore reproduces a state; merging one into live content is what promotion ' +
        'is for. Create a fresh environment and import into that.',
    }),
  AssetConflict: z
    .object({
      error: z.literal('asset_conflict'),
      message: z.string(),
      assets: z.array(z.object({ id: z.string(), reason: z.string() })),
    })
    .meta({
      description:
        'The project cannot take some of the archive’s assets under the ids the archive ' +
        'gives them: it already holds that id with different bytes — every pointer in ' +
        'the archive would then resolve to the wrong file — or it already holds those ' +
        'bytes under a different id, which the dedup index would refuse mid-commit, or ' +
        'another project on this instance holds that id, because an asset id is the ' +
        'primary key of the whole collection. Nothing was staged; the reason is given ' +
        'per id.',
    }),
  AssetsMissing: z
    .object({
      error: z.literal('assets_missing'),
      message: z.string(),
      assets: z.array(z.string()),
    })
    .meta({
      description:
        'A commit was asked for while some of the import’s asset bytes had not arrived. ' +
        'Nothing was written. `assets` names the ids still to upload, exactly as ' +
        '`GET …/import/{importId}` does.',
    }),
  PayloadTooLarge: z.object({ error: z.literal('payload_too_large'), message: z.string() }).meta({
    description:
      'The request body is bigger than `JSON_BODY_LIMIT`, or `ASSET_MAX_BYTES` on an upload. ' +
      'Mechanically actionable, which is why it has an envelope of its own: a client that ' +
      'reads this splits its batch and pushes again.',
  }),
  OAuthError: z
    .object({
      error: z.enum(OAUTH_ERROR_CODES),
      /** RFC 6749 §5.2: the sentence an OAuth client shows. */
      error_description: z.string(),
      /** The same sentence, where every other envelope here keeps it. */
      message: z.string(),
    })
    .meta({
      description:
        'A refusal from the token or revocation endpoint, in RFC 6749’s own shape, which ' +
        'is what an OAuth client reads. `invalid_request`: the request is malformed — not ' +
        'a form, a field missing or repeated — and nothing was spent, so it can be ' +
        'corrected and sent again. `unsupported_grant_type`: only `authorization_code` ' +
        'exists. `invalid_grant`: the code is unknown, expired or used, or was issued for ' +
        'another client, another redirect URI or another verifier; the code is spent ' +
        'either way, so sign in again. `invalid_client`: the client’s registration is gone.',
    }),
  RateLimited: z
    .object({ error: z.literal('rate_limited'), message: z.string() })
    .meta({ description: 'The caller has spent its budget for the current window.' }),
  ServiceUnavailable: z
    .object({ error: z.literal('rate_limit_unavailable'), message: z.string() })
    .meta({
      description:
        'The rate limit counter could not be reached, so the request was refused ' +
        'rather than admitted uncounted. Transient.',
    }),
  Internal: z
    .object({ error: z.literal('internal'), message: z.string() })
    .meta({ description: 'Something failed for a reason that is not the caller’s.' }),
  ApiError: z
    .object({
      error: z.string(),
      message: z.string(),
    })
    .meta({
      description:
        'The envelope used where the answer is about the request as a whole rather ' +
        'than about a field: 401, plain 403, and 404. `error` is a machine code in ' +
        'every envelope this API serves — `unauthorized`, `forbidden`, `not_found`, ' +
        'or `http_<status>` for a status none of them names — and never a human ' +
        'reason phrase. `message` is the sentence to show somebody.',
    }),
} as const

export type ErrorComponent = keyof typeof ERROR_SCHEMAS

/**
 * The views an envelope embeds, converted with the envelopes rather than after
 * them, so the embedded shape comes out as a `$ref` to the component
 * `components.ts` already publishes instead of a second copy of it. Only the
 * envelopes are kept; the view's own component comes from `viewComponents`.
 */
const EMBEDDED_VIEWS = { AssetView: RESPONSE_VIEWS.AssetView } as const

/** The `components.schemas` entry for every envelope above. */
export function errorComponents(): Record<string, SchemaObject> {
  const converted = namedComponents({ ...EMBEDDED_VIEWS, ...ERROR_SCHEMAS })
  return Object.fromEntries(Object.keys(ERROR_SCHEMAS).map((name) => [name, converted[name]]))
}

/** A reference to one of them, for a route's `responses`. */
export function errorRef(name: ErrorComponent): ReferenceObject {
  return { $ref: `#/components/schemas/${name}` }
}

/** One documented failure: the status it arrives with, and the body it carries. */
export type ErrorResponse = {
  status: number
  description: string
  schema: SchemaObject & Partial<ReferenceObject>
}

/**
 * The failures a route may declare, by the name the route calls them.
 *
 * Named by cause rather than by status because two different bodies share 403:
 * a guard turning an actor away answers `forbidden`, and a CLI push refusing
 * half a batch answers `batch_forbidden` with a `fields` map keyed by document.
 * Which of the two it is, is the `error` code — never the status.
 */
export const ERROR_RESPONSES = {
  unauthorized: {
    status: 401,
    description: 'No credential was sent, or the one that was is not recognised.',
    schema: errorRef('ApiError'),
  },
  forbidden: {
    status: 403,
    description: 'The credential is real but is not allowed to do this.',
    schema: errorRef('ApiError'),
  },
  forbiddenBatch: {
    status: 403,
    description:
      'Refused: either the actor may not use this route at all, or it named ' +
      'documents in folders it may not change — the second names every one.',
    schema: { oneOf: [errorRef('ApiError'), errorRef('ForbiddenBatch')] },
  },
  notFound: {
    status: 404,
    description:
      'No such resource, or none this credential is allowed to know about. On the ' +
      'public bytes route there is no credential at all, so it is also the answer to ' +
      'an id that is not one, to an asset in another project and to a project that ' +
      'does not exist — one answer, because telling them apart would tell a stranger ' +
      'which ids are worth guessing. It carries `Cache-Control: no-store`, so a miss ' +
      'is never the copy a CDN keeps.',
    schema: errorRef('ApiError'),
  },
  conflict: {
    status: 409,
    description: 'Another writer changed the same document first. Read again and retry.',
    schema: errorRef('Conflict'),
  },
  notRevoked: {
    status: 409,
    description: 'The credential has not been revoked. Revoke it first, then remove it.',
    schema: errorRef('NotRevoked'),
  },
  groupInUse: {
    status: 409,
    description:
      'A key that is not revoked belongs to the group, or a limit names it (`group_in_use`); ' +
      'nothing was deleted.',
    schema: errorRef('GroupInUse'),
  },
  inUse: {
    status: 409,
    description:
      'Either a lost race (`conflict` — retry as you are) or a document that live ' +
      'content still references (`in_use` — remove those references first); the body ' +
      'says which.',
    schema: { oneOf: [errorRef('Conflict'), errorRef('InUse')] },
  },
  localeInUse: {
    status: 409,
    description:
      'A locale being removed still has documents, or a default locale being moved still ' +
      'has bindings read from it (`in_use` — fix those first); nothing was changed.',
    schema: errorRef('LocaleInUse'),
  },
  baseMismatch: {
    status: 409,
    description:
      'A lost race (`conflict` — retry as you are), a stale base (`base_mismatch` — ' +
      'pull first), or a deletion of something still referenced (`in_use` — nothing ' +
      'was applied); the body says which. One key rather than three, because a route ' +
      'documents one body per status and these three share 409.',
    schema: { oneOf: [errorRef('Conflict'), errorRef('BaseMismatch'), errorRef('InUse')] },
  },
  assetInUse: {
    status: 409,
    description:
      'Live content still names this file (`in_use` — remove it from those documents first); ' +
      'nothing was deleted.',
    schema: errorRef('AssetInUse'),
  },
  uploadConflict: {
    status: 409,
    description:
      'Either the project has no room left for this file (`quota_exceeded`), or the same bytes ' +
      'are already in it with the other visibility and the upload named the one it wanted ' +
      '(`visibility_mismatch` — `asset` is that file). Nothing was stored either way; the body ' +
      'says which. One key rather than two, because a route documents one body per status.',
    schema: { oneOf: [errorRef('QuotaExceeded'), errorRef('VisibilityMismatch')] },
  },
  importConflict: {
    status: 409,
    description:
      'A target environment already holds documents (`not_empty`), the project cannot ' +
      'take an archived asset under its archived id (`asset_conflict`), or the archive ' +
      'does not fit the project’s quota (`quota_exceeded`); the body says which. ' +
      'Nothing was staged either way.',
    schema: {
      oneOf: [errorRef('NotEmpty'), errorRef('AssetConflict'), errorRef('QuotaExceeded')],
    },
  },
  importBusy: {
    status: 409,
    description:
      'A commit of this project is in flight — this import’s own, or a sibling’s — and ' +
      'the rows and objects an abort would delete are the ones that commit is working ' +
      'from. Nothing was deleted. Retry once it has finished; if the process behind it ' +
      'died, abort that import instead and this one will go through.',
    schema: errorRef('Conflict'),
  },
  importNotReady: {
    status: 409,
    description:
      'The commit cannot run yet: some asset bytes have not arrived (`assets_missing`), ' +
      'or a commit of this project is already in flight (`conflict`). An id a row now ' +
      'holds with different bytes is `asset_conflict`, which waiting does not clear: it ' +
      'is what staging would have said had the row existed then. Nothing was written. ' +
      'One key rather than three, because a route documents one body per status.',
    schema: {
      oneOf: [errorRef('AssetsMissing'), errorRef('Conflict'), errorRef('AssetConflict')],
    },
  },
  oauthError: {
    status: 400,
    description: 'Refused, as RFC 6749 §5.2 shapes it: `error` and `error_description`.',
    schema: errorRef('OAuthError'),
  },
  validation: {
    status: 422,
    description: 'The request was understood and refused, field by field.',
    schema: errorRef('ValidationError'),
  },
  payloadTooLarge: {
    status: 413,
    description:
      'The body is larger than the server accepts. The limit is `JSON_BODY_LIMIT`, ' +
      '10MB by default, or `ASSET_MAX_BYTES` on an upload; split the request — or ' +
      'shrink the file — and send it again.',
    schema: errorRef('PayloadTooLarge'),
  },
  rateLimited: {
    status: 429,
    description: 'Too many requests in the current window.',
    schema: errorRef('RateLimited'),
  },
  internal: {
    status: 500,
    description: 'Something went wrong on our side.',
    schema: errorRef('Internal'),
  },
  unavailable: {
    status: 503,
    description: 'The rate limit counter is unreachable. Retry shortly.',
    schema: errorRef('ServiceUnavailable'),
  },
  storageUnavailable: {
    status: 503,
    description:
      'The asset store cannot be reached, or the image transform queue is full. Retry shortly.',
    schema: errorRef('StorageUnavailable'),
  },
} as const satisfies Record<string, ErrorResponse>

export type ErrorName = keyof typeof ERROR_RESPONSES
