import { http, HttpResponse, type RequestHandler } from 'msw'
import { decodeKey } from '@/api/encode'
import { formatBytes } from '@/lib/format-bytes'
import {
  INDEX_SEGMENT,
  isCopyKey,
  isIndexKey,
  isLakeKey,
  isSchemaKey,
  isValidLakeName,
  isValidPrefix,
  lakeKeyOf,
} from '@/lib/key'
import { readLakeBody } from '@/lib/lakes'
import {
  deliveryId,
  fx,
  hash,
  INDEX_KEY,
  NOW,
  schemaBindingOf,
  SCHEMAS_PREFIX,
  singletonNameOf,
  SINGLETONS_PREFIX,
  webhookId,
  type ApproveBody,
  type AssetPage,
  type AssetReferences,
  type AssetView,
  type CompareItem,
  type CompareResponse,
  type DeliveryDetailView,
  type DeliveryView,
  type DocumentPage,
  type DocumentView,
  type EnvironmentView,
  type FolderView,
  type InUse,
  type AccessLimitView,
  type AccessView,
  type KeyView,
  type LakeFieldsView,
  type MemberView,
  type MintedKeyView,
  type MintedPersonalTokenView,
  type PersonalTokenView,
  type ProjectView,
  type PromoteResponse,
  type PromoteResult,
  type PromotionPage,
  type PromotionSummaryView,
  type PromotionView,
  type PublishImpactView,
  type PublishResponse,
  type PublishResult,
  type ReferencesView,
  type SchemasView,
  type StoredAsset,
  type TranslationsView,
  type TranslationStatus,
  type UserView,
  type ValidateResponse,
  type ValidateResult,
  type VersionPage,
  type VersionView,
  type WebhookView,
  type WorkQueueItem,
  type WorkQueuePage,
  withoutBodies,
} from './fixtures'
import { attributeInherited, deepMergeWithFallbacks, NO_SHARED_PATHS } from '@/lib/merge'
import { placeholderProblem } from '@/lib/placeholders'
import { PLURAL_FORM_IS_TEXT, pluralCategories, pluralFormsDiffer } from '@/lib/plural-categories'
import { bareRefNames } from '@/lib/schema-refs'
import { sharedPathsOf, wholePathsOf } from '@/lib/shared-paths'
import { SUBSCRIBABLE_EVENTS, type SubscribableEvent } from '@/lib/webhook-events'
import { documentId, state, type DocumentId, type Role } from './state'

/** The password every account starts with — `state.password`, until a change replaces it. */
export const PASSWORD = 'correct horse battery'

const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 }

/** The API's own sentences, so a test asserting on one asserts on the real text. */
const NOT_SIGNED_IN = 'Sign in to continue.'
const BAD_CREDENTIALS = 'That email and password do not match.'
const NO_SUCH_PROJECT = 'No such project.'
const NO_SUCH_DOCUMENT = 'No such document.'
const NO_SUCH_KEY = 'No such API key.'
/** The access routes' sentences, as `access/inputs.ts` and `group-in-use.ts` write them. */
const GROUP_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const GROUP_NAME_INVALID =
  'Use lowercase letters, numbers and dashes, starting with a letter or number.'
const GROUP_NAME_TAKEN = 'This project already has a group with that name.'
const GROUP_IN_USE = 'Move its keys and its limits to another group first.'
const noSuchGroup = (name: string) => `No such access group: ${name}.`
const COULD_NOT_CREATE_GROUP = 'Could not create the access group.'
const COULD_NOT_RENAME_GROUP = 'Could not rename the access group.'
const COULD_NOT_SET_LIMIT = 'Could not change who reads this.'
const COULD_NOT_MOVE_KEY = 'Could not change the key’s access group.'
const LIST_THE_GROUPS = 'List the groups that may read it, or none for no key at all.'
const PUBLIC_TAKES_NO_GROUPS = 'Public content is not limited to groups.'
const BAD_LAKE_LIMIT = 'Use a data lake’s name, such as checkout-errors.'
const BAD_FOLDER_LIMIT =
  'Use a folder path ending in a slash whose segments start with a lowercase letter or a ' +
  'digit and hold only lowercase letters, digits, dots, dashes and underscores, such as ' +
  'email/receipts/.'
const LIMIT_A_LAKE_BY_NAME = 'Limit a data lake by its name, with kind "lake".'
const SCHEMAS_ARE_NOT_CONTENT = 'Components are not content, and are not limited.'
const MAX_LIMITS = 200
const MAX_LIMIT_GROUPS = 20
const TOO_MANY_LIMITS = `A project has at most ${MAX_LIMITS} limits.`
const limitsCannotNest = (other: string) =>
  `"${other}" is already limited. Limits cannot be nested; change that one instead.`
const NO_SUCH_TOKEN = 'No such token.'
/** The scopes a token can be limited to, as the API's `SCOPES` lists them. */
const TOKEN_SCOPES: NonNullable<PersonalTokenView['scopes']> = [
  'content:read',
  'content:write',
  'content:publish',
  'assets:private',
]
const COULD_NOT_CREATE_TOKEN = 'Could not create the token.'
const COULD_NOT_CHANGE_PASSWORD = 'Could not change the password.'
/** The API's heading over a refused authorization request; the fields say what was wrong. */
const REQUEST_REFUSED = 'This sign-in request cannot be approved.'
/** The scopes an approval page offers, in the one order the API keeps them in. */
const USER_SCOPES = ['read', 'write', 'publish'] as const
const NOT_YOUR_PASSWORD = 'That is not your current password.'
/** Far enough ahead to read as a live token, and fixed so a test can name it. */
const EXPIRES = '2026-12-09T00:00:00.000Z'
const NO_SUCH_ENVIRONMENT = 'No such environment.'
const COULD_NOT_DELETE_ENVIRONMENT = 'Could not delete the environment.'
const DEFAULT_CANNOT_BE_DELETED = 'The default environment cannot be deleted.'
/** The API's sentence for a key the project already has, wherever it is written. */
const ENVIRONMENT_KEY_TAKEN = 'This project already has an environment with that key.'
const NO_SUCH_SCHEMA = 'No such schema.'
/** The 422 headings §10 gives the three promotion routes, verbatim. */
const COULD_NOT_COMPARE = 'Could not compare the environments.'
const COULD_NOT_PROMOTE = 'Could not promote.'
const COULD_NOT_CREATE_ENVIRONMENT = 'Could not create the environment.'
/** The scope and cursor sentences of §4.1, and the prefix grammar's own. */
const SAME_ENVIRONMENT = 'Choose a different environment to compare with.'
const FOREIGN_CURSOR = 'Start again from the first page.'
const BAD_PREFIX = 'Use a folder path ending in a slash, such as docs/guides/.'
/** What a promotion says when the target moved under it (§5.4). */
const BASE_MISMATCH = 'Another writer changed these documents; compare again and retry.'
const CLONE_FIRST = 'Choose an environment to clone first.'
/**
 * The two keys this double refuses to promote, so §9.6's refusals are
 * reachable from a test without a second handler.
 *
 * Neither is in the seeded report: a test that wants one of these refusals
 * seeds the row it is about into `state.compare` and then selects it, which is
 * what keeps every other test's table the six rows §4.3 needs.
 */
const LOCKED_PREFIX = 'locked/'
const IN_USE_KEY = 'notes/in-use'
const NO_SUCH_PROMOTION = 'No such promotion.'
/** The promotions listing's bound (§10), and the page it serves unasked. */
const MAX_PROMOTIONS = 50
const DEFAULT_PROMOTIONS = 10
/** Compare's own bounds (§10). */
const MAX_COMPARE = 500
const DEFAULT_COMPARE = 200
/** `MAX_BATCH_ENTRIES`, which promote reuses (§10). */
const MAX_BATCH_ENTRIES = 500
const COMPONENT_IN_USE = 'This component is in use.'
const SINGLETON_IS_BOUND = 'A singleton is bound to its component.'
const LINK_NEEDS_ONE = 'A link needs either `href` or `ref`.'
const LINK_SCHEME = 'Use an http, https, mailto or tel address.'
/** The schemes a link's `href` may use (§8.4), and the ones a link may keep. */
const LINK_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:']
const COULD_NOT_VALIDATE = 'Could not validate the documents.'
const COULD_NOT_LIST_REFERENCES = 'Could not list the references.'
const COULD_NOT_PUBLISH = 'Could not publish.'
const IN_USE = 'This document is referenced by other documents; remove those references first.'
const LAST_OWNER = 'A project must keep at least one owner. Add another owner first.'
const COULD_NOT_CHANGE_MEMBERS = 'Could not change the project members.'
const COULD_NOT_SAVE = 'Could not save the document.'
/**
 * Why `schema: null` is refused where nothing is left to bind the document
 * (spec §8.5), as `unbindsDocument` words it.
 *
 * A write always carries a body, so unbinding and supplying content is one call
 * from bound-and-sanitised to raw-on-delivery. Deleting is the way out, and the
 * sentence says so, because it is the thing the caller can actually do.
 */
const unbindsDocument = (name: string): string =>
  `This document is bound to \`${name}\`; delete it to write a body without one.`
const COULD_NOT_READ = 'Could not read the document.'
const COULD_NOT_READ_LAKE = 'Could not read the data lake.'
/** The API's `BAD_LAKE_NAME`, for a name no key under `_lakes/` could have. */
const BAD_LAKE_NAME =
  'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.'
/** The API's `BAD_LAKE_PATH`, for a lake field whose name has a segment the grammar refuses. */
const BAD_LAKE_PATH =
  'Use letters, numbers, dashes and underscores, in segments joined by dots — such as errors.card-declined.'
/** The API's `RESERVED_PATH_SEGMENT`. */
const RESERVED_PATH_SEGMENT = '"__proto__" is reserved; choose another name for that segment.'
/** The API's `LAKE_PATH_TOO_DEEP`. */
const LAKE_PATH_TOO_DEEP = 'A path has at most 8 segments.'
/** The API's `LAKE_PATH_TOO_LONG`. */
const LAKE_PATH_TOO_LONG = 'A path is at most 256 characters.'
/** The API's `lakePathInsideCopy`, for a path below another entry, which is a copy. */
const lakePathInsideCopy = (path: string, copy: string): string =>
  `"${path}" is inside "${copy}", which is already a copy. A path is a copy or a group, not both.`
const COULD_NOT_LIST = 'Could not list the documents.'
const BAD_CURSOR = 'Use the cursor from the previous page, or leave it out to start again.'
const COULD_NOT_CREATE_PROJECT = 'Could not create the project.'
const COULD_NOT_UPDATE_PROJECT = 'Could not update the project.'
const DEFAULT_NOT_LISTED = 'Choose one of the project locales as the default.'
const CHOOSE_FROM_LIST = 'Choose a locale from the list.'
const HEAD_MOVED =
  'This document has changed since you opened it. Reload it and apply your change again.'
const NO_SUCH_ASSET = 'No such asset.'
const COULD_NOT_UPLOAD = 'Could not upload the file.'
const COULD_NOT_LIST_ASSETS = 'Could not list the files.'
/**
 * The asset PATCH's own sentence, as `assets.controller.ts` and
 * `assets.service.ts` both spell it: `COULD_NOT_SAVE`, not the "update" the
 * double used to say. Task 8 renders this refusal to a person, so a double
 * that said something else would have the screen's copy tested against a
 * sentence the server never sends.
 */
const COULD_NOT_SAVE_ASSET = 'Could not save the file.'
/** The API's own sentences for the folder routes (`assets/folders/inputs.ts`), verbatim. */
const NO_SUCH_FOLDER = 'No such folder.'
const COULD_NOT_CREATE_FOLDER = 'Could not create the folder.'
const COULD_NOT_SAVE_FOLDER = 'Could not save the folder.'
const DUPLICATE_FOLDER_NAME = 'A folder of that name is already here.'
/** `MAX_FOLDER_DEPTH` in `assets/folders/folder-name.ts`; a root folder is depth 1. */
const MAX_FOLDER_DEPTH = 5
const FOLDER_TOO_DEEP = `Folders cannot nest more than ${MAX_FOLDER_DEPTH} deep.`
const FOLDER_WOULD_CYCLE = 'A folder cannot be moved inside itself.'
const FOLDER_NOT_EMPTY = 'This folder is not empty.'
/**
 * What `zodToFields` files an `unrecognized_keys` issue under, one key at a
 * time (`common/errors/field-error.ts`). Not the API's *other* unknown-field
 * sentence — `humanise.ts`'s backtick-quoted one — which belongs to a JSON
 * schema's `additionalProperties`, not to a strict request body.
 */
const UNKNOWN_FIELD = 'Unknown field.'
const FOLDER_NAME_REQUIRED = 'Enter a name.'
const FOLDER_NAME_HAS_SLASH = 'A folder name cannot contain a slash.'
const MAX_FOLDER_NAME_LENGTH = 200
const CHOOSE_A_FILE = 'Choose a file.'
const ONE_FILE = 'Upload one file per request.'
const NOT_RECOGNISED = 'This file type is not recognised.'
const SVG_UNSAFE =
  'This SVG contains scripts, event handlers or external references; remove them first.'
const ASSET_IN_USE = 'This file is used by documents; remove it from them first.'
const BAD_MIME = 'Use a type like image/png, or a family like image/*.'
/**
 * The API's own 429 sentence, word for word (`rate-limit.guard.ts`).
 *
 * The screen replaces it outright with §9.2's, so nothing on a page ever
 * renders this — which is exactly why it had drifted into a sentence of its
 * own. A double that lies is one the next reader will believe.
 */
const RATE_LIMITED = 'Too many attempts. Try again in a minute.'
/** A visibility as the API's own refusal spells it, mid-sentence: capitalised. */
const label = (visibility: 'public' | 'private') => (visibility === 'public' ? 'Public' : 'Private')
/** §5.2's default allow-list, verbatim. */
const ALLOWLIST = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'font/woff2',
])
const ASSET_ID = /^[a-z2-7]{26}$/
const MIME_PARAM = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/

const BAD_IF_MATCH =
  'Send If-Match as W/"<contentHash>", quoting a contentHash this API gave you. ' +
  'Leave the header off to save over whatever is there.'

/**
 * The key a refusal of the body as a whole arrives under — a header with no
 * input to sit under, a request body that is not an object at all. Not a field
 * name any request has, so it can never collide with one.
 */
const FORM_FIELD = '_form'

/** The webhook routes' own sentences (`apps/api/src/webhooks/inputs.ts`), verbatim. */
const NO_SUCH_WEBHOOK = 'No such webhook.'
const NO_SUCH_DELIVERY = 'No such delivery.'
const COULD_NOT_SAVE_WEBHOOK = 'Could not save the webhook.'
const COULD_NOT_LIST_DELIVERIES = 'Could not list the deliveries.'
const COULD_NOT_SEND_TEST = 'Could not send the test event.'
const COULD_NOT_REDELIVER = 'Could not redeliver.'
const MAX_WEBHOOKS = 20
const TOO_MANY_WEBHOOKS = `A project may have at most ${MAX_WEBHOOKS} webhooks.`
const TURN_ON_TO_TEST = 'Turn the webhook on to send a test event.'
const TURN_ON_TO_REDELIVER = 'Turn the webhook on to redeliver.'
/** `CANCELLED_OFF` in `apps/api/src/webhooks/runner.ts`, verbatim (§6.5). */
const CANCELLED_OFF = 'Cancelled: the subscription was turned off.'
/**
 * The webhook form's refusal of an environment key, which is not the
 * environment *route's* `No such environment.` above: one is about a key
 * written into a body, the other about an address that names nothing.
 */
const ENVIRONMENT_NOT_IN_PROJECT = 'This project has no environment with that key.'
const BAD_WEBHOOK_CURSOR = 'This cursor is not one the API issued.'
const PRIVATE_ADDRESS = 'This host resolves to a private address, which webhooks cannot reach.'
const CHOOSE_AN_ENVIRONMENT =
  'Choose at least one environment, or leave the list out for all of them.'
const DELIVERY_STATUSES = ['pending', 'delivering', 'delivered', 'failed'] as const
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/
const MAX_WEBHOOK_URL = 2048
/** What the double pages by; the API defaults to 50 and caps at 100. */
const DELIVERY_PAGE = 2

/** The preview routes' own sentences (`apps/api/src/preview/inputs.ts`), verbatim. */
const COULD_NOT_SAVE_ENVIRONMENT = 'Could not save the environment.'
const COULD_NOT_OPEN_PREVIEW = 'Could not open the preview.'
const NO_PREVIEW_URL = 'Set a website preview URL for this environment first.'
/** `environmentName` in `apps/api/src/environments/environment-key.ts`. */
const MAX_ENVIRONMENT_NAME = 200
// The mint's fourth sentence — `This needs a person: sign in or use a personal
// token.` — is deliberately not a constant here: this double has no API-key
// actor to say it to, because every request it serves is the seeded session.
// That refusal is proved against the real API, in
// `apps/api/test/preview-mint.e2e-spec.ts`.

/**
 * The content hash inside an `If-Match`, or `null` for a header this API could
 * not have issued — `*`, a list, a lowercase `w/`, anything unquoted.
 *
 * As `ifMatchHash` in `apps/api/src/common/http/if-match.ts`, with one
 * relaxation: the API insists on the 64 hex characters of a real content hash,
 * and the double's `hash()` is shorter — so the rule here is "quoted lowercase
 * hex", which refuses the same *kinds* of header and accepts the hashes this
 * double actually hands out.
 */
function ifMatchHash(header: string): string | null {
  const trimmed = header.trim()
  const quoted = trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed
  if (!quoted.startsWith('"') || !quoted.endsWith('"')) return null
  const value = quoted.slice(1, -1)
  return /^[0-9a-f]+$/.test(value) ? value : null
}

/** What zod calls a value that is not the object it expected. */
function kindOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** The work-queue route's own words, and the four views it answers about. */
const COULD_NOT_LIST_WORK = 'Could not list the unfinished work.'
const WORK_QUEUE_VIEWS = ['unpublished', 'missing', 'partial', 'needs-review'] as const
type WorkQueueView = (typeof WORK_QUEUE_VIEWS)[number]

/** Whether one locale of one key belongs in the view asked for; the API's rule. */
function matchesQueueView(view: WorkQueueView, status: TranslationStatus): boolean {
  switch (view) {
    case 'unpublished':
      return status.version !== null && status.version !== status.publishedVersion
    case 'missing':
      return status.state === 'missing'
    case 'partial':
      return status.state === 'partial'
    case 'needs-review':
      return status.review?.needed === true
  }
}

/** The review route's own words, the API's verbatim. */
const COULD_NOT_REVIEW = 'Could not record the review.'
const SOURCE_NOT_REVIEWED = 'The source locale is not reviewed; translations are.'
const SOURCE_MOVED = 'The source changed while you were reviewing. Refresh and look again.'
const TRANSLATION_MOVED =
  'This translation changed while you were reviewing. Refresh and look again.'

/** Why `name` cannot name a new group, or `null`. */
function groupNameProblem(name: string): string | null {
  if (name === '') return 'Enter a name.'
  if (name.length > 64) return 'Use at most 64 characters.'
  if (!GROUP_NAME.test(name)) return GROUP_NAME_INVALID
  if (state.access.groups.some((group) => group.name === name)) return GROUP_NAME_TAKEN
  return null
}

/**
 * Why `path` cannot be limited as `kind`, or `null` — `access/inputs.ts`'s
 * `pathProblem`. A folder is slash-terminated and not the root, nor under
 * `_schemas/` or `_lakes/`; a lake is its name. Neither has to exist.
 */
function limitPathProblem(kind: AccessLimitView['kind'], path: string): string | null {
  if (kind === 'lake') return isValidLakeName(path) ? null : BAD_LAKE_LIMIT
  const reserved = path === SCHEMAS_PREFIX || path === SINGLETONS_PREFIX || path === '_lakes/'
  if (path === '' || !(reserved || isValidPrefix(path))) return BAD_FOLDER_LIMIT
  if (path.startsWith(SCHEMAS_PREFIX)) return SCHEMAS_ARE_NOT_CONTENT
  if (path.startsWith('_lakes/')) return LIMIT_A_LAKE_BY_NAME
  return null
}

/** The limited folder `folder` sits inside or above, as the API's refusal names it, or `null`. */
function nestedIn(folder: string): string | null {
  const other = state.access.limits.find(
    (limit) =>
      limit.kind === 'folder' &&
      limit.path !== folder &&
      (limit.path.startsWith(folder) || folder.startsWith(limit.path)),
  )
  return other ? limitsCannotNest(other.path) : null
}

/** The API's order for groups and limits: by code unit, whatever the machine's locale. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function byName(a: { name: string }, b: { name: string }): number {
  return byCodeUnit(a.name, b.name)
}

function envelope(status: number, error: string, message: string) {
  return HttpResponse.json({ error, message }, { status })
}

function invalid(fields: Record<string, string>, message: string) {
  return HttpResponse.json({ error: 'validation_failed', message, fields }, { status: 422 })
}

/**
 * The guard chain every project route runs, as one call.
 *
 * Returns a `Response` when the request should not proceed and `null` when it
 * should — the same three refusals the API makes, in the same order: no
 * session is a 401, a project the caller cannot see is a 404 (never a 403,
 * which would confirm it exists), and too small a role is a 403.
 */
/** Whether `slug` reaches this project: its own, or an old one it still answers to. */
function answersTo(project: ProjectView, slug: string): boolean {
  return project.slug === slug || project.previousSlugs.includes(slug)
}

function refuse(slug: string, required: Role): Response | null {
  if (!state.me) return envelope(401, 'unauthorized', NOT_SIGNED_IN)
  if (!state.projects.some((project) => answersTo(project, slug))) {
    return envelope(404, 'not_found', NO_SUCH_PROJECT)
  }
  if (RANK[state.role] < RANK[required]) {
    return envelope(403, 'forbidden', `This needs the ${required} role.`)
  }
  return null
}

/**
 * What one environment holds, as the API's detail route counts it.
 *
 * `documents` is what this API elsewhere calls a document: live rows, and no
 * folder `_index` — the same rule the document listing applies, so the
 * sentence in a confirmation agrees with the tree behind it. The keys are the
 * ones still bound to the environment and not yet revoked.
 */
function environmentCounts(env: string): { documents: number; keys: number } {
  const documents =
    env === 'main'
      ? [...state.documents.values()].filter((document) => !INDEX_KEY.test(document.key)).length
      : (state.environmentDocuments.get(env) ?? 0)
  const keys = state.keys.filter((key) => key.env === env && key.revokedAt === null).length
  return { documents, keys }
}

/** The catalogue rule, as the API applies it: only tags not in `known` are checked. */
function offCatalogue(
  locales: string[],
  defaultLocale: string,
  known: ReadonlySet<string>,
): Record<string, string> {
  const tags = new Set(fx.locales.map((locale) => locale.tag))
  const fields: Record<string, string> = {}
  locales.forEach((locale, index) => {
    if (!known.has(locale) && !tags.has(locale)) fields[`locales.${index}`] = CHOOSE_FROM_LIST
  })
  if (!known.has(defaultLocale) && !tags.has(defaultLocale)) fields.defaultLocale = CHOOSE_FROM_LIST
  return fields
}

/**
 * "Remove the 12 documents in de first." — the API's own wording, one clause
 * per locale. Character-for-character `localeInUseMessage` in
 * `apps/api/src/projects/locale-in-use.ts`, which a dashboard test cannot
 * import: change one and change this.
 */
function localeInUseMessage(uses: { locale: string; documents: number }[]): string {
  const clauses = uses.map(
    ({ locale, documents }) =>
      `the ${documents} ${documents === 1 ? 'document' : 'documents'} in ${locale}`,
  )
  const joined =
    clauses.length <= 1
      ? clauses.join('')
      : `${clauses.slice(0, -1).join(', ')} and ${clauses[clauses.length - 1]}`
  return `Remove ${joined} first.`
}

/**
 * The locales the seeded project has now — `state`'s, not `fx`'s.
 *
 * Read off the state so a test that changes them (`seedLakeWorld` adds
 * `uk-UA`; a project PATCH replaces them) gets the same answer from every
 * route: the project query, the translations view, the review, references,
 * the work queue, publish-impact and preview tokens. The fixture is the
 * fallback for a test that removed the project altogether.
 */
function projectLocales(): string[] {
  return (
    state.projects.find((project) => project.id === fx.project.id)?.locales ?? fx.project.locales
  )
}

/** The signed-in person, or the 401 the API answers when there is nobody. */
function session(): UserView | Response {
  return state.me ?? envelope(401, 'unauthorized', NOT_SIGNED_IN)
}

/**
 * One document as one environment holds it.
 *
 * `main` is the seeded map and everything else is `state.sourceDocuments`
 * falling back to it: the double has one environment's worth of content and a
 * handful of rows that say how a second differs, which is exactly what a row
 * diff reads.
 */
function documentIn(env: string, key: string, locale: string): DocumentView | undefined {
  const id = documentId(key, locale)
  if (env === fx.environments[0].key) return state.documents.get(id)
  return state.sourceDocuments.get(id) ?? state.documents.get(id)
}

/** Whether a report row is under any entry of a scope; an empty scope is all of it. */
function inScope(item: CompareItem, scope: { prefix?: string; locales?: string[] }[]): boolean {
  if (scope.length === 0) return true
  return scope.some(
    (entry) =>
      item.key.startsWith(entry.prefix ?? '') &&
      (entry.locales === undefined || entry.locales.includes(item.locale)),
  )
}

/** The counts over a whole scope, which §4.2 puts on the first page only. */
function summaryOf(rows: CompareItem[]): CompareResponse['summary'] {
  const summary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
  for (const row of rows) summary[row.status] += 1
  return summary
}

/** The report row a promotion entry is about, if the report has one. */
function rowOf(key: string, locale: string | undefined): CompareItem | undefined {
  return state.compare.find(
    (item) => item.key === key && item.locale === (locale ?? fx.project.defaultLocale),
  )
}

/** What a promotion's results add up to, in the record's own spelling. */
function countsOf(results: PromoteResult[]): PromotionView['counts'] {
  return {
    created: results.filter((result) => result.status === 'created').length,
    updated: results.filter((result) => result.status === 'updated').length,
    unchanged: results.filter((result) => result.status === 'unchanged').length,
    deleted: results.filter((result) => result.status === 'deleted').length,
    notFound: results.filter((result) => result.status === 'not-found').length,
    published: results.filter((result) => result.publishStatus === 'published').length,
  }
}

/** A record as the listing serves it: everything but the entries. */
function summaryOfPromotion(record: PromotionView): PromotionSummaryView {
  return {
    id: record.id,
    kind: record.kind,
    from: record.from,
    to: record.to,
    actor: record.actor,
    at: record.at,
    scope: record.scope,
    publish: record.publish,
    message: record.message,
    counts: record.counts,
  }
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response
}

/** The locale the request named, or the project's default. */
function localeOf(request: Request): string {
  return new URL(request.url).searchParams.get('locale') ?? fx.project.defaultLocale
}

/**
 * Where the key starts in `/api/v1/projects/:project/envs/:env/<resource>/…`:
 * the eighth segment, counting the empty one before the leading slash.
 */
const KEY_SEGMENT = 8

/**
 * The document key from the tail of the path.
 *
 * Read off the URL rather than from a route parameter because a key is a slash
 * path — `docs/guides/intro` is one key and three segments — and a parameter
 * only ever holds one segment. Decoding here is what proves the client encoded
 * it the way the API expects.
 *
 * By position rather than by searching for `/documents/`: a project called
 * `documents` puts that word before the key and a key like
 * `docs/documents/intro` puts it inside, so neither the first occurrence nor
 * the last is the route's own. `resource` is checked rather than searched for,
 * so a handler mounted on the wrong pattern fails loudly here.
 */
function keyOf(
  request: Request,
  resource: 'documents' | 'versions' | 'references' | 'publish-impact' | 'translations',
): string {
  const segments = new URL(request.url).pathname.split('/')
  if (segments[KEY_SEGMENT - 1] !== resource) {
    throw new Error(`Expected /${resource}/ before the key in ${request.url}`)
  }
  return decodeKey(segments.slice(KEY_SEGMENT).join('/'))
}

/**
 * A stored document as a *view* of it.
 *
 * The binding is derived here rather than read off the row, exactly as the API
 * derives it: `effectiveSchema` depends on a folder's `defaultSchema`, which
 * lives in another document, so a folder that changes its default has to change
 * what every document under it reports without any of them being written.
 */
function viewOf(document: DocumentView): DocumentView {
  return { ...document, ...schemaBindingOf(document) }
}

/**
 * A stored project as the caller sees it: with the caller's own role, which
 * is a fact about the session rather than the row. One spelling for every
 * read, so a test that lowers `state.role` lowers what every view reports.
 */
function projectView(project: ProjectView): ProjectView {
  // `limits` is read back off the state rather than the row, so a test that
  // lowers the cap lowers what the upload form pre-flights against too (§5.6).
  return { ...project, role: state.role, limits: { assetMaxBytes: state.assetMaxBytes } }
}

/** A listing row: the API sends no bodies in a page of documents. */
function withoutContent(document: DocumentView): DocumentView {
  const row = viewOf(document)
  delete row.content
  return row
}

/** The row a minted token leaves behind: everything about it but the secret. */
function withoutTokenSecret(minted: MintedPersonalTokenView): PersonalTokenView {
  const row: Omit<MintedPersonalTokenView, 'secret'> & { secret?: string } = { ...minted }
  delete row.secret
  return row
}

/** The row a minted key leaves behind: everything about it but the secret. */
function withoutSecret(minted: MintedKeyView): KeyView {
  const row: Omit<MintedKeyView, 'secret'> & { secret?: string } = { ...minted }
  delete row.secret
  return row
}

type PutBody = {
  type?: DocumentView['type']
  content?: unknown
  title?: string | null
  order?: number
  tags?: string[]
  searchable?: boolean | null
  schema?: string | null
  message?: string
}

/**
 * The API's `applyMetadata` (`apps/api/src/documents/documents.service.ts`),
 * which runs on every `PUT` — including the one that appends no version.
 *
 * `undefined` is "this request said nothing about the field" and is the only
 * thing that leaves it alone; `null` is a value, and for `searchable` it is the
 * one that hands the decision back to the folder.
 */
function applyMetadata(document: DocumentView, body: PutBody): DocumentView {
  return {
    ...document,
    ...(body.title !== undefined ? { title: body.title } : {}),
    ...(body.order !== undefined ? { order: body.order } : {}),
    ...(body.tags !== undefined ? { tags: body.tags } : {}),
    ...(body.searchable !== undefined
      ? {
          searchable: body.searchable ?? true,
          searchableSource: body.searchable === null ? ('folder' as const) : ('document' as const),
        }
      : {}),
    // `schema` is stored as written and nothing else: `effectiveSchema` and
    // `schemaSource` are derived in `viewOf`, so `null` here is "inherit" and
    // the folder gets its say on the way out.
    ...(body.schema !== undefined ? { schema: body.schema } : {}),
  }
}

/**
 * A folder's settings body, applied to what its documents inherit.
 *
 * The API keeps this in the `_index` document and resolves it per read; the
 * double keeps the resolved answer in `state.folderDefaults`, so writing an
 * `_index` has to keep the two agreeing — which is what makes "change the
 * folder default and the documents under it rebind" testable at all.
 */
/**
 * A key's own binding, applied to what its *translations* inherit.
 *
 * The mirror of `rememberFolderDefault` one level down: a schema binds a key
 * rather than one locale, so the default locale's row is where the answer lives
 * and writing that row is how a key rebinds. Only that row is read — a
 * translation's own `schema` binds nothing but itself (§8.5).
 *
 * Never cleared by a delete, and that is the rule rather than an omission:
 * deleting the default locale's row does not unbind the key, so its
 * translations stay bound to what they were written under, including one
 * written after the delete.
 */
function rememberKeyBinding(key: string, locale: string, schema: string | null): void {
  if (locale !== fx.project.defaultLocale) return
  if (schema === null) state.keyBindings.delete(key)
  else state.keyBindings.set(key, schema)
}

function rememberFolderDefault(key: string, content: unknown): void {
  const folder = key.slice(0, key.length - INDEX_SEGMENT.length)
  const settings = (typeof content === 'object' && content !== null ? content : {}) as {
    defaultSchema?: unknown
  }
  if (typeof settings.defaultSchema === 'string') {
    state.folderDefaults.set(folder, settings.defaultSchema)
  } else {
    state.folderDefaults.delete(folder)
  }
}

/** The API's own bounds on a page of documents, and on a page of history. */
const DEFAULT_DOCUMENTS = 100
const MAX_DOCUMENTS = 500
const DEFAULT_VERSIONS = 50
const MAX_VERSIONS = 100

/**
 * A page size as the API's query schema coerces it: absent *or empty* is the
 * default, anything else goes through `Number()` and has to come out an
 * integer within bounds — so `+1`, `1.0`, `1e0` and ` 1` are accepted there
 * and here, and `ten`, `0` and one past the cap are refused with `undefined`.
 */
function limitOf(raw: string | null, fallback: number, max: number): number | undefined {
  if (raw === null || raw === '') return fallback
  const limit = Number(raw)
  return Number.isInteger(limit) && limit >= 1 && limit <= max ? limit : undefined
}

/** Base64url, as every cursor this API mints travels in a query string. */
function base64url(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** The inverse, or `undefined` for bytes that were never base64url at all. */
function fromBase64url(raw: string): string | undefined {
  try {
    const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
  } catch {
    return undefined
  }
}

/** Where a page of the listing stopped: the last row's key *and* locale. */
type ListCursor = { key: string; locale: string }

/**
 * A listing cursor as `encodeCursor` in `apps/api/src/documents/inputs.ts`
 * mints one: the pair as a JSON array, base64url-encoded. Both halves, because
 * one key holds every translation of a document, and a cursor that remembered
 * only the key would skip whichever locales of it fell past the page boundary.
 */
function encodeListCursor(cursor: ListCursor): string {
  return base64url(JSON.stringify([cursor.key, cursor.locale]))
}

/**
 * The inverse: `null` for no cursor at all, `undefined` for one this API
 * never handed out — which is a refusal, not a fresh start.
 */
function decodeListCursor(raw: string | null): ListCursor | null | undefined {
  if (raw === null || raw === '') return null
  const text = fromBase64url(raw)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { key: parsed[0], locale: parsed[1] }
    }
  } catch {
    // Not JSON: not a cursor either.
  }
  return undefined
}

/** The one spelling a version cursor decodes to: a bare decimal number. */
const VERSION_CURSOR = /^[1-9][0-9]{0,15}$/

/**
 * A version cursor as the API mints one: the number, base64url-encoded, so it
 * is opaque on the wire and a client that parsed it would be relying on
 * something the contract never promised.
 */
function encodeVersionCursor(number: number): string {
  return base64url(String(number))
}

/** As above: `null` for no cursor, `undefined` for one this API never issued. */
function decodeVersionCursor(raw: string | null): number | null | undefined {
  if (raw === null || raw === '') return null
  const decoded = fromBase64url(raw)
  return decoded !== undefined && VERSION_CURSOR.test(decoded) ? Number(decoded) : undefined
}

/**
 * Key then locale, in *byte* order: the listing pages a Mongo index, and an
 * index compares code units rather than letters — `Z` before `a`, `-` before
 * `_`. `localeCompare` would hand back the dictionary order a person expects,
 * which is not the order the cursor has to agree with.
 */
function byKeyThenLocale(a: DocumentView, b: DocumentView): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  if (a.locale !== b.locale) return a.locale < b.locale ? -1 : 1
  return 0
}

/**
 * The component this write would leave the document without, or `null`.
 *
 * Only a row's own `schema: null` can take a binding away in one write: the
 * folder's default, the key's default-locale row and the reserved singleton key
 * are all written down somewhere this request is not. So the question is asked
 * of one field, and answered by resolving the binding twice — with the stored
 * name and without it — rather than by a second reading of the rules.
 */
function unbinds(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): string | null {
  // A document that does not exist yet has no stored body written under
  // anything, so nothing of its is left unbound by this write.
  if (!existing || body.schema !== null) return null
  const type = body.type ?? existing.type
  const before = schemaBindingOf({ key, locale, type, schema: existing.schema })
  if (before.effectiveSchema === null) return null
  const after = schemaBindingOf({ key, locale, type, schema: null })
  return after.effectiveSchema === null ? before.effectiveSchema : null
}

/**
 * What `DocumentsService.assertBodyValid` would refuse this write for, or
 * `null` when nothing would.
 *
 * Only a json body bound to a schema this environment holds is measured; a
 * schema document, a folder's `_index` and an md page have no binding
 * (`schemaBindingOf`). The document's own `schema` — the one in this request,
 * or the one already stored — wins over the folder's default, exactly as the
 * binding does for a read.
 *
 * A translation is measured on the merge over the default locale's *current*
 * draft (§4.9): the two locales of a page move together, and a required field
 * the default locale carries is not something a translator has to repeat. So
 * an empty translation of a whole page is accepted, and a refusal of a field
 * the translation did not set is worded `Inherited from <default>: …` — the
 * fix is in another editor, and that is the one thing the sentence has to say.
 */
function measure(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): Record<string, string> | null {
  const type = body.type ?? existing?.type ?? 'json'
  const schema = body.schema !== undefined ? body.schema : (existing?.schema ?? null)
  const { effectiveSchema } = schemaBindingOf({ key, locale, type, schema })
  if (effectiveSchema === null) return null
  // A name this environment has never held is stored rather than refused, as
  // the gap below says; there is nothing to measure against.
  const rules = schemaDocumentOf(effectiveSchema)
  if (!rules) return null

  const base =
    locale === fx.project.defaultLocale
      ? undefined
      : state.documents.get(documentId(key, fx.project.defaultLocale))
  // A plural falls back whole, as the API merges it.
  const whole = wholePathsOf(rules.content, schemaClosure())
  const resolved = base
    ? deepMergeWithFallbacks(base.content, body.content, '', NO_SHARED_PATHS, whole)
    : null
  const fields = checkAgainst(rules.content, resolved ? resolved.merged : body.content)
  for (const [path, message] of Object.entries(
    checkWidgets(rules.content, resolved ? resolved.merged : body.content, body.content, locale),
  )) {
    if (!(path in fields)) fields[path] = message
  }
  if (Object.keys(fields).length === 0) return null
  if (!resolved) return fields

  // The dashboard's own attribution, so the double cannot drift from the
  // sentence the browser writes for the same field.
  const attributed = attributeInherited(
    Object.entries(fields).map(([path, message]) => ({ path, message })),
    body.content,
    resolved.fallbacks,
    fx.project.defaultLocale,
  )
  return Object.fromEntries(attributed.map(({ path, message }) => [path, message]))
}

type Target = { key: string; locale?: string; version?: number }

/**
 * Whether a translation still reflects the source it was reviewed against —
 * the API's `reviewVerdict`, in the shape the handlers can answer it.
 *
 * Duplicated here rather than imported because the dashboard has no access to
 * the API's source; the rule is short and the reasons are pinned by the API's
 * own unit tests. Precedence runs most fundamental first, as it does there.
 */
function verdict(
  row: DocumentView,
  source: DocumentView | undefined,
): NonNullable<TranslationStatus['review']> {
  const review = state.reviews.get(documentId(row.key, row.locale)) ?? null
  const reviewed = {
    reviewedSourceVersion: review?.sourceVersion ?? null,
    reviewedVersion: review?.version ?? null,
    reviewedBy: review?.reviewedBy ?? null,
    reviewedAt: review?.reviewedAt ?? null,
    sourceVersion: source?.version ?? null,
  }
  const needs = (reason: NonNullable<TranslationStatus['review']>['reason']) => ({
    ...reviewed,
    needed: true,
    reason,
  })
  if (review === null) return needs('never')
  if (source === undefined) return needs('source-removed')
  if (review.sourceLocale !== fx.project.defaultLocale) return needs('source-locale-changed')
  if (review.sourceVersion !== source.version) return needs('source-changed')
  if (review.version !== row.version) return needs('translation-changed')
  return { ...reviewed, needed: false, reason: null }
}

/**
 * Every project locale of one key, exactly as the API composes it: completeness
 * from the same merge, review from the same verdict rules. Shared by the read
 * route and by the review route, which answers with the whole view.
 */
function translationsViewOf(key: string) {
  const locales = translationStatesOf(key)
  // A key no locale holds is the route addressing nothing, not an empty answer.
  if (locales === null) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
  const view: TranslationsView = { key, defaultLocale: fx.project.defaultLocale, locales }
  return HttpResponse.json(view)
}

/**
 * What the lake fields route answers for `_lakes/<name>`, or the 404 the API
 * answers when the lake has no default-locale row (§7).
 *
 * The lake is read at its current version — the draft head — and each copy
 * published-side, in the four states and the order of precedence the API's
 * `localeOf` uses: this locale's own published version; a row without one,
 * served the default locale's published version if there is one; no row at
 * all, served that same version; and nothing to serve. Entries are read with
 * the dashboard's own `readLakeBody`, so a malformed one is left out (§16.2).
 */
function lakeFieldsViewOf(slug: string, name: string): Response {
  const project = state.projects.find((candidate) => answersTo(candidate, slug)) ?? fx.project
  const { defaultLocale, locales } = project
  const lake = state.documents.get(documentId(lakeKeyOf(name), defaultLocale))
  if (!lake) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)

  const rows = rowsInKeyOrder()
  const fields = readLakeBody(lake.content).map(({ name: field, key }) => {
    // A key a lake cannot hold — one that does not parse, an `_index`, a schema
    // or another lake — is reported as no copy without being looked up, as the
    // API's `usable: false` is.
    const byLocale = new Map(
      isCopyKey(key)
        ? rows.filter((row) => row.key === key).map((row) => [row.locale, row] as const)
        : [],
    )
    const source = byLocale.get(defaultLocale) ?? byLocale.values().next().value
    if (!source) {
      return { name: field, key, exists: false, type: null, title: null, locales: {} }
    }
    const fallback = byLocale.get(defaultLocale)
    const served = (row: DocumentView | undefined) =>
      row && row.publishedVersion !== null ? row : undefined
    // A json copy is an object, not a label, so it has no excerpt to give.
    const withPreview = (
      kind: 'published' | 'draft' | 'inherited',
      row: DocumentView | undefined,
    ) => {
      const body = source.type === 'json' || !row ? undefined : publishedBodyOf(row).content
      const preview = typeof body === 'string' ? excerptOf(body) : null
      return preview === null ? { state: kind } : { state: kind, preview }
    }
    const perLocale = Object.fromEntries(
      locales.map((locale) => {
        const row = byLocale.get(locale)
        if (served(row)) return [locale, withPreview('published', row)]
        if (row) return [locale, withPreview('draft', served(fallback))]
        if (locale !== defaultLocale && served(fallback)) {
          return [locale, withPreview('inherited', fallback)]
        }
        return [locale, { state: 'missing' as const }]
      }),
    )
    return {
      name: field,
      key,
      exists: true,
      type: source.type,
      title: source.title,
      locales: perLocale,
    }
  })
  const view: LakeFieldsView = {
    name,
    version: lake.version ?? 0,
    publishedVersion: lake.publishedVersion,
    fields,
  }
  return HttpResponse.json(view)
}

/** The API's `excerptOf`: trimmed, cut to 120 characters, and `null` when nothing is left. */
function excerptOf(text: string): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const characters = [...trimmed]
  return characters.length > 120 ? characters.slice(0, 120).join('') : trimmed
}

/**
 * How complete and how fresh each locale of one key is, as the API computes it.
 *
 * Its own function because two routes ask it — the translations view and the
 * work queue — exactly as the API has one `statesFor` behind both. `null` for a
 * key no locale holds.
 */
function translationStatesOf(key: string): TranslationStatus[] | null {
  const rows = rowsInKeyOrder().filter((row) => row.key === key)
  if (rows.length === 0) return null
  const byLocale = new Map(rows.map((row) => [row.locale, row]))
  const source = byLocale.get(fx.project.defaultLocale)
  // The shared paths of the schema in force, read the way the editor reads
  // them: derived off the row rather than trusted from it, since the binding
  // of a translation lives on another document.
  const schemaName = viewOf(source ?? rows[0]).effectiveSchema
  const bodies = schemaClosure()
  const body = schemaName === null ? undefined : bodies[schemaName]
  const shared = body === undefined ? new Set<string>() : sharedPathsOf(body, bodies)

  const locales: TranslationStatus[] = projectLocales().map((locale) => {
    const row = byLocale.get(locale)
    if (!row) {
      return {
        locale,
        state: 'missing',
        fallbacks: [],
        version: null,
        publishedVersion: null,
        review: null,
      }
    }
    const numbers = { version: row.version, publishedVersion: row.publishedVersion }
    if (locale === fx.project.defaultLocale) {
      return { locale, state: 'source', fallbacks: [], ...numbers, review: null }
    }
    const review = verdict(row, source)
    // md and text are merged whole, so a locale that holds one is either
    // there or not — never half of it.
    if (row.type !== 'json') {
      return { locale, state: 'translated', fallbacks: [], ...numbers, review }
    }
    const whole = body === undefined ? new Set<string>() : wholePathsOf(body, bodies)
    const fallbacks =
      source === undefined
        ? []
        : deepMergeWithFallbacks(source.content, row.content, '', shared, whole).fallbacks
    return {
      locale,
      state: fallbacks.length > 0 ? 'partial' : 'translated',
      fallbacks,
      ...numbers,
      review,
    }
  })
  return locales
}

export const handlers: RequestHandler[] = [
  // ── auth ──────────────────────────────────────────────────────────────────
  http.get('/api/v1/auth/me', () => {
    const me = session()
    // Always a person on a session: the route answers for an API key too, but
    // there is nowhere in this application to type one — which is also why the
    // token routes can refuse everything that is not a session.
    return isResponse(me)
      ? me
      : HttpResponse.json({ kind: 'user', ...me, via: 'session', hasPassword: state.hasPassword })
  }),

  http.get('/api/v1/auth/options', () => HttpResponse.json(state.authOptions)),

  // Behind a session, as the real route is: `me` is what says whether there is one.
  http.get('/api/v1/about', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json(state.about)
  }),

  http.post('/api/v1/auth/login', async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string }
    const fields: Record<string, string> = {}
    if (!body.email) fields.email = 'Enter your email address.'
    if (!body.password) fields.password = 'Enter your password.'
    if (Object.keys(fields).length > 0) return invalid(fields, 'Could not sign you in.')

    const account = state.accounts.find((user) => user.email === body.email)
    if (!account || body.password !== state.password) {
      return envelope(401, 'unauthorized', BAD_CREDENTIALS)
    }
    state.me = account
    return HttpResponse.json(account)
  }),

  http.post('/api/v1/auth/logout', () => {
    state.me = null
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('/api/v1/auth/register', async ({ request }) => {
    const body = (await request.json()) as { email?: string; password?: string; name?: string }
    const fields: Record<string, string> = {}
    if (!body.email?.includes('@')) fields.email = 'Enter a valid email address.'
    if ((body.password ?? '').length < 12) {
      fields.password = 'Use at least 12 characters.'
    }
    if (!body.name) fields.name = 'Enter your name.'
    if (state.accounts.some((user) => user.email === body.email)) {
      fields.email = 'This email is already registered.'
    }
    if (Object.keys(fields).length > 0) return invalid(fields, 'Could not create the account.')

    const account: UserView = {
      id: `u${state.accounts.length + 1}`,
      email: body.email ?? '',
      name: body.name ?? '',
    }
    state.accounts.push(account)
    state.me = account
    return HttpResponse.json(account, { status: 201 })
  }),

  http.post('/api/v1/auth/password', async ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    const body = (await request.json()) as { currentPassword?: string; newPassword?: string }
    const fields: Record<string, string> = {}
    // The current password is asked for only once there is one; an account a
    // provider sign-in created sets its first without, and anything it sends
    // as a current password is ignored, as the API ignores it.
    if (state.hasPassword && typeof body.currentPassword !== 'string') {
      fields.currentPassword = 'Enter your current password.'
    }
    if ((body.newPassword ?? '').length < 12) fields.newPassword = 'Use at least 12 characters.'
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_CHANGE_PASSWORD)
    // Verified after the shape, as the API does it: a wrong one is a field
    // error under the input, never a 401 for somebody who is signed in.
    if (state.hasPassword && body.currentPassword !== state.password) {
      return invalid({ currentPassword: NOT_YOUR_PASSWORD }, COULD_NOT_CHANGE_PASSWORD)
    }
    state.password = body.newPassword ?? state.password
    state.hasPassword = true
    return new HttpResponse(null, { status: 204 })
  }),

  // ── the authorization server's approval page ─────────────────────────────
  // Session only, as both real routes are. What the request is checked
  // against — the registered client, the exact redirect URI, PKCE — is the
  // API's to test; here a test states the outcome with
  // `state.oauthRequestProblem`, and both routes answer it as the 422 the API
  // would.
  http.get('/api/v1/oauth/authorize', ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    if (state.oauthRequestProblem) return invalid(state.oauthRequestProblem, REQUEST_REFUSED)
    // The scopes to pre-tick are the ones `scope` names that Quillet knows,
    // and read alone when that leaves nothing — the API's `parseScopeParam`.
    const asked = (new URL(request.url).searchParams.get('scope') ?? '').split(/\s+/)
    const scopes = USER_SCOPES.filter((scope) => asked.includes(scope))
    return HttpResponse.json({
      ...fx.authorizeRequest,
      scopes: scopes.length > 0 ? scopes : ['read'],
    })
  }),

  http.post('/api/v1/oauth/authorize', async ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    if (state.oauthRequestProblem) return invalid(state.oauthRequestProblem, REQUEST_REFUSED)
    const body = (await request.json()) as ApproveBody
    if (!Array.isArray(body.scopes) || body.scopes.length === 0) {
      return invalid({ scopes: 'Tick at least one scope.' }, REQUEST_REFUSED)
    }
    state.oauthApprovals.push(body)
    return HttpResponse.json({ redirectTo: fx.redirectTo })
  }),

  // ── personal access tokens ────────────────────────────────────────────────
  http.get('/api/v1/auth/tokens', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json(state.tokens)
  }),

  http.post('/api/v1/auth/tokens', async ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    const body = (await request.json()) as {
      name?: string
      expiresIn?: string | null
      app?: string | null
      scopes?: string[] | null
    }
    if (!body.name?.trim()) return invalid({ name: 'Enter a name.' }, COULD_NOT_CREATE_TOKEN)
    // Free text, as the API takes it, up to the same 64 characters.
    if (body.app != null && body.app.trim().length > 64) {
      return invalid({ app: 'Use at most 64 characters.' }, COULD_NOT_CREATE_TOKEN)
    }
    // The API's rules for a scope list, refused under the one field as it does:
    // known scopes only, at least one, each once.
    const scopes = body.scopes ?? null
    if (scopes !== null) {
      const known = (scope: string): scope is (typeof TOKEN_SCOPES)[number] =>
        (TOKEN_SCOPES as string[]).includes(scope)
      if (!scopes.every(known)) {
        return invalid(
          { scopes: `Choose from: ${TOKEN_SCOPES.join(', ')}.` },
          COULD_NOT_CREATE_TOKEN,
        )
      }
      if (scopes.length === 0) {
        return invalid(
          { scopes: `Choose at least one of: ${TOKEN_SCOPES.join(', ')}.` },
          COULD_NOT_CREATE_TOKEN,
        )
      }
      if (new Set(scopes).size !== scopes.length) {
        return invalid({ scopes: 'Name each scope once.' }, COULD_NOT_CREATE_TOKEN)
      }
    }

    const minted: MintedPersonalTokenView = {
      ...fx.mintedToken,
      id: `t${state.tokens.length + 1}`,
      name: body.name,
      app: body.app?.trim() ?? null,
      scopes: scopes as PersonalTokenView['scopes'],
      // The API computes the instant from the choice; the double only has to
      // answer something that is a date when one was asked for, so that the
      // Expires column has both cases to draw.
      expiresAt: body.expiresIn ? EXPIRES : null,
    }
    // Newest first, as the API sorts them.
    state.tokens.unshift(withoutTokenSecret(minted))
    return HttpResponse.json(minted, { status: 201 })
  }),

  http.delete('/api/v1/auth/tokens/:id', ({ params }) => {
    const me = session()
    if (isResponse(me)) return me
    const token = state.tokens.find((row) => row.id === String(params.id))
    // Somebody else's id and one that never existed are the same answer here,
    // as they are in the API.
    if (!token) return envelope(404, 'not_found', NO_SUCH_TOKEN)
    // Idempotent: revoking twice keeps the moment it first stopped working.
    token.revokedAt ??= NOW
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('/api/v1/auth/tokens/:id/remove', ({ params }) => {
    const me = session()
    if (isResponse(me)) return me
    const at = state.tokens.findIndex((row) => row.id === String(params.id))
    if (at === -1) return envelope(404, 'not_found', NO_SUCH_TOKEN)
    // The second step of two: a token that still works is not removed.
    if (state.tokens[at].revokedAt === null) {
      return envelope(409, 'not_revoked', 'Revoke the token before removing it.')
    }
    state.tokens.splice(at, 1)
    return new HttpResponse(null, { status: 204 })
  }),

  // ── locales ───────────────────────────────────────────────────────────────
  http.get('/api/v1/locales', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json({ items: fx.locales })
  }),

  // ── projects ──────────────────────────────────────────────────────────────
  http.get('/api/v1/projects', () => {
    const me = session()
    return isResponse(me) ? me : HttpResponse.json(state.projects.map(projectView))
  }),

  http.post('/api/v1/projects', async ({ request }) => {
    const me = session()
    if (isResponse(me)) return me
    const body = (await request.json()) as Partial<ProjectView> & {
      environments?: { key: string; name?: string }[]
      defaultEnvironment?: string
    }
    const locales = body.locales ?? ['en-US']
    const defaultLocale = body.defaultLocale ?? 'en-US'
    const off = offCatalogue(locales, defaultLocale, new Set())
    if (Object.keys(off).length > 0) return invalid(off, COULD_NOT_CREATE_PROJECT)
    // Before the slug, as in the API: a rule the caller can fix by editing the
    // form is checked before anything that costs a write.
    if (!locales.includes(defaultLocale)) {
      return invalid({ defaultLocale: DEFAULT_NOT_LISTED }, COULD_NOT_CREATE_PROJECT)
    }
    // The environments the project asked for, checked the way the API checks
    // them: a repeated key at the row that repeats it, then the relation
    // between the list and the default. Faithful on purpose — a double that
    // accepted anything would let the form send a shape the API refuses.
    const requested = body.environments ?? [{ key: 'prod' }]
    const keys = requested.map((environment) => environment.key)
    const repeated = keys.findIndex((key, index) => keys.indexOf(key) !== index)
    if (repeated !== -1) {
      return invalid(
        { [`environments.${repeated}.key`]: ENVIRONMENT_KEY_TAKEN },
        COULD_NOT_CREATE_PROJECT,
      )
    }
    const defaultEnvironment = body.defaultEnvironment ?? keys[0]
    if (!keys.includes(defaultEnvironment)) {
      return invalid(
        { defaultEnvironment: 'Choose one of the project environments as the default.' },
        COULD_NOT_CREATE_PROJECT,
      )
    }
    if (state.projects.some((project) => answersTo(project, body.slug ?? ''))) {
      return invalid({ slug: 'That slug is already taken.' }, COULD_NOT_CREATE_PROJECT)
    }
    const project: ProjectView = {
      id: `p${state.projects.length + 1}`,
      slug: body.slug ?? '',
      previousSlugs: [],
      name: body.name ?? '',
      defaultLocale,
      locales,
      settings: body.settings ?? {},
      createdAt: NOW,
      // Whoever creates a project owns it.
      role: 'owner',
      limits: { assetMaxBytes: fx.project.limits.assetMaxBytes },
    }
    state.projects.push(project)
    // The created environments are deliberately *not* added to
    // `state.environments`: that list belongs to the fixture project, and
    // `GET …/environments` answers with it whole. What a test about this form
    // needs is what the form sent, which it reads off the request.
    return HttpResponse.json(project, { status: 201 })
  }),

  http.get('/api/v1/projects/:project', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'viewer')
    if (denied) return denied
    const project = state.projects.find((candidate) => answersTo(candidate, slug))
    return HttpResponse.json(project && projectView(project))
  }),

  http.delete('/api/v1/projects/:project', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    state.projects = state.projects.filter((project) => !answersTo(project, slug))
    return new HttpResponse(null, { status: 204 })
  }),

  http.delete('/api/v1/projects/:project/previous-slugs/:slug', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    const index = state.projects.findIndex((project) => answersTo(project, slug))
    const previous = state.projects[index]
    const old = String(params.slug)
    if (!previous.previousSlugs.includes(old)) {
      return envelope(404, 'not_found', 'That is not one of this project’s old slugs.')
    }
    state.projects[index] = {
      ...previous,
      previousSlugs: previous.previousSlugs.filter((one) => one !== old),
    }
    return HttpResponse.json(projectView(state.projects[index]))
  }),

  http.patch('/api/v1/projects/:project', async ({ params, request }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    const body = (await request.json()) as Partial<ProjectView>
    const index = state.projects.findIndex((project) => answersTo(project, slug))
    const previous = state.projects[index]
    // A rename keeps the old slug as an alias, and taking an old one back
    // stops it being one — as `ProjectsService.update` does.
    const nextSlug = body.slug ?? previous.slug
    if (
      nextSlug !== previous.slug &&
      state.projects.some((project, i) => i !== index && answersTo(project, nextSlug))
    ) {
      return invalid({ slug: 'That slug is already taken.' }, COULD_NOT_UPDATE_PROJECT)
    }
    const updated: ProjectView = {
      ...previous,
      ...body,
      slug: nextSlug,
      previousSlugs:
        nextSlug === previous.slug
          ? previous.previousSlugs
          : [...previous.previousSlugs.filter((one) => one !== nextSlug), previous.slug],
    }
    const off = offCatalogue(updated.locales, updated.defaultLocale, new Set(previous.locales))
    if (Object.keys(off).length > 0) return invalid(off, COULD_NOT_UPDATE_PROJECT)
    // The message goes on the field the caller was moving: naming a default
    // outside the list is a mistake about the default, while dropping a locale
    // the existing default needs is a mistake about the list.
    if (!updated.locales.includes(updated.defaultLocale)) {
      const fields: Record<string, string> =
        body.defaultLocale === undefined
          ? {
              locales: `Keep ${updated.defaultLocale}: it is the project's default locale. Change the default locale first.`,
            }
          : { defaultLocale: DEFAULT_NOT_LISTED }
      return invalid(fields, COULD_NOT_UPDATE_PROJECT)
    }
    // A locale with live documents stays. The double has one environment's
    // worth of documents, all of them in `main`. Folder `_index` rows do not
    // count, by the rule `environmentCounts` above applies and for the same
    // reason: "document" means one thing across this API.
    const removed = previous.locales.filter((locale) => !updated.locales.includes(locale))
    const live = [...state.documents.values()].filter(
      (document) => removed.includes(document.locale) && !INDEX_KEY.test(document.key),
    )
    if (live.length > 0) {
      const counts = new Map<string, number>()
      for (const document of live) {
        counts.set(document.locale, (counts.get(document.locale) ?? 0) + 1)
      }
      const uses = [...counts]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([locale, documents]) => ({ locale, documents }))
      // One entry per environment and key, environments in key order then
      // keys, then the same fifty-entry cap — as `ProjectsService` groups and
      // orders them, so a reader that depends on that order can be caught here.
      const referrers = new Map<string, { env: string; key: string }>()
      for (const document of live) {
        referrers.set(`main/${document.key}`, { env: 'main', key: document.key })
      }
      const usedBy = [...referrers.values()]
        .sort((a, b) => {
          const first = a.env < b.env ? -1 : a.env > b.env ? 1 : 0
          return first !== 0 ? first : a.key < b.key ? -1 : a.key > b.key ? 1 : 0
        })
        .slice(0, 50)
      return HttpResponse.json(
        { error: 'in_use', message: localeInUseMessage(uses), usedBy },
        { status: 409 },
      )
    }
    state.projects[index] = updated
    return HttpResponse.json(projectView(updated))
  }),

  // ── environments ──────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/environments', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    return denied ?? HttpResponse.json(state.environments)
  }),

  /**
   * A new environment, empty or cloned (§6).
   *
   * One route and two answers, as the API has it: `cloneFrom` turns the create
   * into a copy of that environment and leaves a `kind: 'clone'` record behind,
   * which is what the promotions listing then shows. `includeDrafts` without it
   * is the one refusal that is about the pair rather than either field.
   */
  http.post('/api/v1/projects/:project/environments', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as {
      key?: string
      name?: string
      cloneFrom?: string
      includeDrafts?: boolean
    }
    if (body.cloneFrom === undefined && body.includeDrafts === true) {
      return invalid({ includeDrafts: CLONE_FIRST }, COULD_NOT_CREATE_ENVIRONMENT)
    }
    // The source before the key, as the API has it: a clone resolves its
    // source in the handler and only then starts a copy whose last write is
    // the environment row the key belongs to. Asking about the key first would
    // answer a typed source with a complaint about the other field.
    const source =
      body.cloneFrom === undefined
        ? null
        : state.environments.find((env) => env.key === body.cloneFrom)
    if (body.cloneFrom !== undefined && !source) {
      return invalid({ cloneFrom: NO_SUCH_ENVIRONMENT }, COULD_NOT_CREATE_ENVIRONMENT)
    }
    if (state.environments.some((env) => env.key === body.key)) {
      return invalid({ key: ENVIRONMENT_KEY_TAKEN }, COULD_NOT_CREATE_ENVIRONMENT)
    }
    const environment: EnvironmentView = {
      id: `e${state.environments.length + 1}`,
      key: body.key ?? '',
      name: body.name ?? '',
      isDefault: false,
      previewUrl: null,
      createdAt: NOW,
    }
    state.environments.push(environment)
    if (source) {
      const copied = state.documents.size
      state.environmentDocuments.set(environment.key, copied)
      state.promotions.unshift({
        id: `pr${state.promotions.length + 1}`,
        kind: 'clone',
        from: source.key,
        to: environment.key,
        actor: `user:${state.me?.id ?? 'u1'}`,
        at: NOW,
        scope: null,
        publish: false,
        message: `Cloned from ${source.key}`,
        counts: {
          created: copied,
          updated: 0,
          unchanged: 0,
          deleted: 0,
          notFound: 0,
          published: copied,
        },
        entries: [],
      })
    }
    return HttpResponse.json(environment, { status: 201 })
  }),

  http.get('/api/v1/projects/:project/environments/:env', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    return HttpResponse.json({ ...environment, ...environmentCounts(environment.key) })
  }),

  http.patch('/api/v1/projects/:project/environments/:env', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    const body = (await request.json()) as { name?: string; previewUrl?: string | null }

    if (body.name !== undefined) {
      const name = body.name.trim()
      if (name === '') return invalid({ name: 'Enter a name.' }, COULD_NOT_SAVE_ENVIRONMENT)
      if (name.length > MAX_ENVIRONMENT_NAME) {
        return invalid(
          { name: `Use at most ${MAX_ENVIRONMENT_NAME} characters.` },
          COULD_NOT_SAVE_ENVIRONMENT,
        )
      }
      environment.name = name
    }
    if (body.previewUrl !== undefined) {
      // The API's own rule, as much of it as a double can hold: the scheme, the
      // userinfo, the length and a private literal are decidable here, and the
      // DNS half is not — `webhook-egress.e2e-spec.ts` is where that is proved.
      // `badWebhookUrl` rather than a second copy of the table, because the API
      // holds a preview URL to the webhooks' own egress guard, sentence for
      // sentence (§5).
      if (body.previewUrl !== null) {
        const sentence = badWebhookUrl(body.previewUrl)
        if (sentence) return invalid({ previewUrl: sentence }, COULD_NOT_SAVE_ENVIRONMENT)
      }
      environment.previewUrl = body.previewUrl === null ? null : body.previewUrl.trim()
    }
    return HttpResponse.json(environment)
  }),

  http.post('/api/v1/projects/:project/envs/:env/search/reindex', ({ params }) => {
    const slug = String(params.project)
    const denied = refuse(slug, 'owner')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    // Before anything else, because `SearchReindexRateLimitGuard` is a guard:
    // the API's order is actor → role → environment → limiter → handler.
    if (state.reindexLeft <= 0) {
      return HttpResponse.json(
        { error: 'rate_limited', message: RATE_LIMITED },
        { status: 429, headers: { 'retry-after': '3600' } },
      )
    }
    state.reindexLeft -= 1
    const project = state.projects.find((candidate) => candidate.slug === slug)
    if (
      (project?.settings as { search?: { enabled?: boolean } } | undefined)?.search?.enabled ===
      false
    ) {
      return invalid(
        { [FORM_FIELD]: 'Turn search on for this project first.' },
        'Could not rebuild the search index.',
      )
    }
    return HttpResponse.json(state.reindexed)
  }),

  http.post('/api/v1/projects/:project/envs/:env/preview-tokens', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const environment = state.environments.find((env) => env.key === String(params.env))
    if (!environment) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    // Before anything the body says, because `PreviewMintRateLimitGuard` is a
    // guard: the API's order is actor → role → environment → limiter → handler,
    // so a caller past the minute's thirty is told so even when the request it
    // was about to make would have been refused for a reason of its own.
    if (state.previewMintsLeft <= 0) {
      return HttpResponse.json(
        { error: 'rate_limited', message: RATE_LIMITED },
        { status: 429, headers: { 'retry-after': '60' } },
      )
    }
    state.previewMintsLeft -= 1
    // Then the handler's own order: the missing preview URL is named before a
    // locale the project does not have, and both before a key that does not
    // exist.
    if (environment.previewUrl === null) {
      return invalid({ [FORM_FIELD]: NO_PREVIEW_URL }, COULD_NOT_OPEN_PREVIEW)
    }
    const body = (await request.json()) as { key?: string; locale?: string }
    const key = body.key ?? ''
    const locale = body.locale ?? fx.project.defaultLocale
    if (!projectLocales().includes(locale)) {
      return invalid(
        { locale: `This project does not have a ${locale} locale.` },
        COULD_NOT_OPEN_PREVIEW,
      )
    }
    if (!state.documents.has(documentId(key, locale))) {
      return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    }
    // A token shaped like the real one — `qp_` and two base64url halves — so a
    // test asserting on the opened URL asserts on the shape the API answers.
    const token = `qp_${btoa(`${key}.${locale}`).replace(/[+/=]/g, '')}.c2lnbmF0dXJl`
    const url = new URL(environment.previewUrl)
    url.searchParams.set('token', token)
    url.searchParams.set('key', key)
    url.searchParams.set('locale', locale)
    return HttpResponse.json({ token, expiresAt: EXPIRES, url: url.toString() }, { status: 201 })
  }),

  http.delete('/api/v1/projects/:project/environments/:env', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const key = String(params.env)
    const index = state.environments.findIndex((env) => env.key === key)
    if (index === -1) return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    if (state.environments[index].isDefault) {
      return invalid({ env: DEFAULT_CANNOT_BE_DELETED }, COULD_NOT_DELETE_ENVIRONMENT)
    }
    const { documents } = environmentCounts(key)
    let keys = 0
    for (const apiKey of state.keys) {
      if (apiKey.env !== key || apiKey.revokedAt !== null) continue
      // As the API leaves them: revoked, and no longer naming an environment —
      // but still knowing it had one, which is what `envDeleted` carries.
      apiKey.revokedAt = fx.project.createdAt
      apiKey.env = null
      apiKey.envDeleted = true
      keys += 1
    }
    state.environments.splice(index, 1)
    state.environmentDocuments.delete(key)
    // The API's own `deleted.documents` counts every row it removed — the
    // soft-deleted and the folder `_index` included — and its `versions` are
    // counted in their own right, so both can exceed what the `GET` above
    // reported. Here they are the same number only because a second
    // environment's documents are a figure in `state` rather than rows to
    // count; nothing reads them yet, and a screen that does should not learn
    // its arithmetic from this handler.
    return HttpResponse.json({ deleted: { documents, versions: documents, keys } })
  }),

  // ── documents ─────────────────────────────────────────────────────────────
  // Before the `{key}` routes below: a key is a path, so their patterns end in
  // a wildcard that would otherwise swallow the listing's own URL.
  // ── promotion ─────────────────────────────────────────────────────────────

  /**
   * One page of a comparison (§4).
   *
   * The guard order is the API's: the session and the role, the target
   * environment, then the body — the source, the scope, and the cursor last,
   * because a foreign cursor is only foreign once there is a report to be
   * foreign to. `summary` is on the first page and `null` on every later one,
   * which is what makes draining a report cost the report's size rather than
   * its square.
   */
  http.post('/api/v1/projects/:project/envs/:env/compare', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const to = String(params.env)
    if (!state.environments.some((environment) => environment.key === to)) {
      return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    }
    const body = (await request.json()) as {
      from?: string
      scope?: { prefix?: string; locales?: string[] }[]
      limit?: number
      cursor?: string | null
    }
    const from = body.from ?? ''
    if (from === to) return invalid({ from: SAME_ENVIRONMENT }, COULD_NOT_COMPARE)
    if (!state.environments.some((environment) => environment.key === from)) {
      return invalid({ from: NO_SUCH_ENVIRONMENT }, COULD_NOT_COMPARE)
    }
    const scope = body.scope ?? []
    for (const [index, entry] of scope.entries()) {
      if (!isValidPrefix(entry.prefix ?? '')) {
        return invalid({ [`scope.${index}.prefix`]: BAD_PREFIX }, COULD_NOT_COMPARE)
      }
    }
    const limit = limitOf(
      body.limit === undefined ? null : String(body.limit),
      DEFAULT_COMPARE,
      MAX_COMPARE,
    )
    if (limit === undefined) {
      return invalid({ limit: `Ask for between 1 and ${MAX_COMPARE} rows.` }, COULD_NOT_COMPARE)
    }
    const after = decodeListCursor(body.cursor ?? null)
    if (after === undefined) return invalid({ cursor: FOREIGN_CURSOR }, COULD_NOT_COMPARE)

    const rows = state.compare.filter((item) => inScope(item, scope))
    const page = rows.filter(
      (item) =>
        after === null ||
        item.key > after.key ||
        (item.key === after.key && item.locale > after.locale),
    )
    const items = page.slice(0, limit)
    const last = items.at(-1)
    const response: CompareResponse = {
      from,
      to,
      // The counts are over the whole scope and only on the first page (§4.2).
      summary: after === null ? summaryOf(rows) : null,
      items,
      nextCursor:
        page.length > items.length && last
          ? encodeListCursor({ key: last.key, locale: last.locale })
          : null,
    }
    return HttpResponse.json(response)
  }),

  /**
   * A promotion (§5), as far as a dashboard can tell one apart from its
   * refusals.
   *
   * Nothing here writes a document: the screens this double serves read the
   * report and the record, and a second implementation of §5.2's write order
   * would only be a second thing to keep in step. What it does implement is
   * every answer the screen has to render — the base check against the report's
   * own `targetHash`, the three refusal envelopes, and the record the audit
   * list then holds.
   */
  http.post('/api/v1/projects/:project/envs/:env/promote', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const to = String(params.env)
    if (!state.environments.some((environment) => environment.key === to)) {
      return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    }
    const body = (await request.json()) as {
      from?: string
      entries?: { key: string; locale?: string; baseHash?: string | null }[]
      publish?: boolean
      message?: string
      scope?: { prefix: string; locales?: string[] }[]
    }
    const from = body.from ?? ''
    if (from === to) return invalid({ from: SAME_ENVIRONMENT }, COULD_NOT_PROMOTE)
    if (!state.environments.some((environment) => environment.key === from)) {
      return invalid({ from: NO_SUCH_ENVIRONMENT }, COULD_NOT_PROMOTE)
    }
    const entries = body.entries ?? []
    // Two sentences, as the API has two: an empty list and a list over the cap
    // are different mistakes, and `promoteSchema` words them differently.
    if (entries.length === 0) {
      return invalid({ entries: 'Name at least one document to promote.' }, COULD_NOT_PROMOTE)
    }
    if (entries.length > MAX_BATCH_ENTRIES) {
      return invalid(
        { entries: `Send at most ${MAX_BATCH_ENTRIES} entries in one call.` },
        COULD_NOT_PROMOTE,
      )
    }

    // A folder the actor may not change refuses the whole batch, keyed by the
    // entry it is about (§9.6).
    const forbidden: Record<string, string> = {}
    for (const entry of entries) {
      // Keyed by the document key, as `ForbiddenBatch` documents it and as
      // `checkMayWriteAll` builds it — not by the entry's position, which is
      // how a 422 keys its own sentences and is a different envelope.
      if (entry.key.startsWith(LOCKED_PREFIX) && !(entry.key in forbidden)) {
        forbidden[entry.key] = `Folder ${LOCKED_PREFIX} accepts changes only from the CLI.`
      }
    }
    if (Object.keys(forbidden).length > 0) {
      return HttpResponse.json(
        {
          error: 'batch_forbidden',
          message: 'Some of these documents are in folders this actor may not change.',
          fields: forbidden,
        },
        { status: 403 },
      )
    }

    // The base check, against the heads the report handed out: an entry whose
    // `baseHash` is not the row's `targetHash` any more is one somebody else
    // has written since the compare.
    const conflicts = entries
      .filter((entry) => entry.baseHash !== undefined)
      .map((entry) => ({ entry, row: rowOf(entry.key, entry.locale) }))
      .filter(({ entry, row }) => row !== undefined && row.targetHash !== entry.baseHash)
      .map(({ row }) => ({
        key: row!.key,
        locale: row!.locale,
        // The head the target holds now, in `BaseMismatch`'s own spelling —
        // which is what §9.6 marks the row with.
        remoteVersion: row!.targetVersion,
        remoteHash: row!.targetHash,
      }))
    if (conflicts.length > 0) {
      return HttpResponse.json(
        { error: 'base_mismatch', message: BASE_MISMATCH, conflicts },
        { status: 409 },
      )
    }

    const deleting = entries.filter((entry) => entry.key === IN_USE_KEY)
    if (deleting.length > 0) {
      return HttpResponse.json(
        {
          error: 'in_use',
          message:
            'Deselect the deletion, or promote a version of these documents that no longer references it.',
          usedBy: deleting.map((entry) => ({
            key: entry.key,
            locale: entry.locale ?? fx.project.defaultLocale,
          })),
        },
        { status: 409 },
      )
    }

    const publish = body.publish ?? false
    const results: PromoteResult[] = entries.map((entry) => {
      const locale = entry.locale ?? fx.project.defaultLocale
      const row = rowOf(entry.key, locale)
      const status: PromoteResult['status'] =
        row === undefined
          ? 'not-found'
          : row.status === 'added'
            ? 'created'
            : row.status === 'removed'
              ? 'deleted'
              : row.status === 'unchanged' && !row.metadataDiffers
                ? 'unchanged'
                : 'updated'
      return {
        key: entry.key,
        locale,
        status,
        version:
          status === 'deleted' || status === 'not-found' ? null : (row?.targetVersion ?? 0) + 1,
        publishStatus:
          !publish || status === 'deleted' || status === 'not-found' ? null : 'published',
      }
    })

    const record: PromotionView = {
      id: `pr${state.promotions.length + 1}`,
      kind: 'promote',
      from,
      to,
      actor: `user:${state.me?.id ?? 'u1'}`,
      at: NOW,
      scope: (body.scope ?? []).map((entry) => ({
        prefix: entry.prefix,
        locales: entry.locales ?? null,
      })),
      publish,
      message: body.message ?? `Promoted from ${from}`,
      counts: countsOf(results),
      // The record's own entry shape: `published` as a fact, rather than the
      // response's three-way `publishStatus` (§3.1 against §5.3).
      entries: results.map(({ key, locale, status, version, publishStatus }) => ({
        key,
        locale,
        status,
        version,
        published: publishStatus === 'published',
      })),
    }
    state.promotions.unshift(record)
    const response: PromoteResponse = { promotion: record.id, results }
    return HttpResponse.json(response)
  }),

  http.get('/api/v1/projects/:project/envs/:env/promotions', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const to = String(params.env)
    if (!state.environments.some((environment) => environment.key === to)) {
      return envelope(404, 'not_found', NO_SUCH_ENVIRONMENT)
    }
    const query = new URL(request.url).searchParams
    const limit = limitOf(query.get('limit'), DEFAULT_PROMOTIONS, MAX_PROMOTIONS)
    if (limit === undefined) {
      return invalid(
        // The API's own noun: `promotionsQuerySchema` says "records", and a
        // double that said "promotions" would be a sentence no screen could be
        // tested against.
        { limit: `Ask for between 1 and ${MAX_PROMOTIONS} records.` },
        'Could not list the promotions.',
      )
    }
    const cursor = query.get('cursor')
    const rows = state.promotions.filter((record) => record.to === to)
    const start = cursor === null ? 0 : rows.findIndex((record) => record.id === cursor) + 1
    const items = rows.slice(start, start + limit).map(summaryOfPromotion)
    const page: PromotionPage = {
      items,
      nextCursor: start + items.length < rows.length ? (items.at(-1)?.id ?? null) : null,
    }
    return HttpResponse.json(page)
  }),

  http.get('/api/v1/projects/:project/envs/:env/promotions/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const to = String(params.env)
    // A record in another environment is not this route's, which is the whole
    // reason the sentence is `No such promotion.` and not a 403.
    const record = state.promotions.find(
      (promotion) => promotion.id === String(params.id) && promotion.to === to,
    )
    if (!record) return envelope(404, 'not_found', NO_SUCH_PROMOTION)
    return HttpResponse.json(record)
  }),

  http.get('/api/v1/projects/:project/envs/:env/documents', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    // The query before the rows, as the API's pipe parses it before the route
    // runs.
    const limit = limitOf(query.get('limit'), DEFAULT_DOCUMENTS, MAX_DOCUMENTS)
    if (limit === undefined) {
      return invalid({ limit: `Ask for between 1 and ${MAX_DOCUMENTS} documents.` }, COULD_NOT_LIST)
    }
    const after = decodeListCursor(query.get('cursor'))
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST)

    const prefix = query.get('prefix')
    const locale = query.get('locale')
    const type = query.get('type')
    const rows = [...state.documents.values()]
      // A folder's own settings document is not content and never appears in a
      // listing; the API filters it out in the query itself.
      .filter((document) => !INDEX_KEY.test(document.key))
      .filter((document) => !prefix || document.key.startsWith(prefix))
      .filter((document) => !locale || document.locale === locale)
      .filter((document) => !type || document.type === type)
      // Keyset, as the API pages: strictly after the pair the cursor names.
      .filter(
        (document) =>
          after === null ||
          document.key > after.key ||
          (document.key === after.key && document.locale > after.locale),
      )
      // Key then locale, which is the index the API pages through. `order` is a
      // hint for a tree to render with, not the order rows arrive in.
      .sort(byKeyThenLocale)
    // One page, and whether there is another: a cursor is handed out only
    // when a row is known to be waiting behind it.
    const items = rows.slice(0, limit).map(withoutContent)
    const last = items.at(-1)
    const page: DocumentPage = {
      items,
      nextCursor:
        rows.length > items.length && last
          ? encodeListCursor({ key: last.key, locale: last.locale })
          : null,
    }
    return HttpResponse.json(page)
  }),

  http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const document = documentIn(String(params.env), keyOf(request, 'documents'), localeOf(request))
    if (!document) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    return HttpResponse.json(viewOf(document))
  }),

  http.put('/api/v1/projects/:project/envs/:env/documents/*', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const key = keyOf(request, 'documents')
    const locale = localeOf(request)
    const id = documentId(key, locale)
    const raw: unknown = await request.json()
    // Before anything else, as the API's validation pipe parses the body before
    // the controller runs: a request body that is not an object has no field
    // anything could be filed under, so the one message is about the whole of
    // it. Worded as zod words it, because that is who says it.
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return invalid(
        { [FORM_FIELD]: `Invalid input: expected object, received ${kindOf(raw)}` },
        COULD_NOT_SAVE,
      )
    }
    const body = raw as PutBody
    const existing = state.documents.get(id)

    // Next, as `prepareWrite` has it: a validator this API could never have
    // issued is a request to fix, not a race to retry, and it is answered
    // before anything about the body is — under `_form`, because a header has
    // no input to sit under.
    const ifMatch = request.headers.get('If-Match')
    const expected = ifMatch === null ? undefined : ifMatchHash(ifMatch)
    if (expected === null) return invalid({ [FORM_FIELD]: BAD_IF_MATCH }, COULD_NOT_SAVE)

    if (existing && body.type && existing.type !== body.type) {
      return invalid(
        {
          type: `This document is ${existing.type}. Delete it and create a new one to change its type.`,
        },
        COULD_NOT_SAVE,
      )
    }

    // Where the instance is, before anything about what is in it: a second
    // instance of a singleton, a `schema` on the key that *is* a binding, and a
    // key under `_singletons/` naming no singleton component (§6.6).
    const singleton = refuseSingleton(key, locale, body, existing)
    if (singleton) return invalid(singleton, COULD_NOT_SAVE)

    // Before the body is measured, as `assertStaysBound` runs before the
    // validation it would otherwise be measured *by*: a save that takes a
    // binding away from a document that has one is refused whatever the body
    // says, and the sentence names the component rather than the field.
    //
    // Measured as the binding *before* against the binding *after*, both
    // through `schemaBindingOf`, so the two answers cannot drift. It stays
    // legal wherever nothing is unbound by it — a document that does not exist
    // yet, one the folder's default or its key still binds (which is what the
    // dashboard's New instance sends), and one that never had a binding.
    const unbound = unbinds(key, locale, body, existing)
    if (unbound) return invalid({ schema: unbindsDocument(unbound) }, COULD_NOT_SAVE)

    // A field marked shared exists in the default locale only, and a
    // translation that carries one is refused at that path rather than having
    // it dropped — so a push never silently loses what a file says (§5).
    const shared = refuseShared(key, locale, body, existing)
    if (shared) return invalid(shared, COULD_NOT_SAVE)

    // A data lake's field names are paths, and a path is a copy or a group,
    // never both — refused at the path, the first fifty bad entries at once (§3).
    if (isLakeKey(key)) {
      const paths = lakeRefusal(body.content)
      if (paths) return invalid(paths, COULD_NOT_SAVE)
    }

    // Rich text is sanitised before the body is validated or hashed (§8.2), so
    // the answer carries the stored body, `maxLength` is measured after, and a
    // pull after a push converges. The request's own object is rewritten
    // because everything below — the measure, the hash, the preview, the stored
    // row — has to be looking at what was *stored* rather than at what arrived.
    body.content = sanitiseRichtext(rulesFor(key, locale, body, existing), body.content)

    // The body against the schema in force, resolved the way a reader will get
    // it: a translation is measured over the default locale's current draft,
    // and a refusal of a field it did not set is worded as inherited.
    const refused = measure(key, locale, body, existing)
    if (refused) return invalid(refused, COULD_NOT_SAVE)

    // After every 422 and before any write, as the API checks it inside the
    // transaction: the header asserts that a particular version is *there*, so
    // a document that does not exist is never the head, and any header at all
    // refuses one — a no-op body included, because the condition is about the
    // head and not about the bytes.
    if (expected !== undefined && existing?.contentHash !== expected) {
      return envelope(409, 'conflict', HEAD_MOVED)
    }

    const contentHash = hash(body.content)
    // Writing the same bytes twice appends no *version* — but the metadata in
    // the body is still applied and still saved, which is what makes a
    // title-only save through the editor a real save and not a 200 that
    // changed nothing.
    if (existing && existing.contentHash === contentHash) {
      const touched = applyMetadata(existing, body)
      state.documents.set(id, { ...touched, preview: previewFor(key, locale, body, existing) })
      rememberKeyBinding(key, locale, touched.schema)
      return HttpResponse.json(viewOf(state.documents.get(id) ?? touched))
    }

    const version = (existing?.version ?? 0) + 1
    const saved: DocumentView = {
      ...applyMetadata(existing ?? fx.documentView({ key, locale }), body),
      key,
      locale,
      type: body.type ?? existing?.type ?? 'json',
      version,
      contentHash,
      publishedVersion: existing?.publishedVersion ?? null,
      content: body.content,
      // Derived from the same body the version is taken from, as the API does
      // it beside `refs[]`.
      preview: previewFor(key, locale, body, existing),
      updatedAt: NOW,
    }
    state.documents.set(id, saved)
    // What the key's translations inherit, before the folder gets a say.
    rememberKeyBinding(key, locale, saved.schema)
    // A folder's settings are a document like any other, and writing one is how
    // its `defaultSchema` changes.
    if (INDEX_KEY.test(key) && locale === fx.project.defaultLocale) {
      rememberFolderDefault(key, body.content)
    }
    const history: VersionView[] = state.versions.get(id) ?? []
    history.unshift(
      fx.versionView({
        number: version,
        contentHash,
        message: body.message ?? null,
        content: body.content,
      }),
    )
    state.versions.set(id, history)
    return HttpResponse.json(viewOf(saved))
  }),

  http.delete('/api/v1/projects/:project/envs/:env/documents/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const key = keyOf(request, 'documents')
    const id = documentId(key, localeOf(request))
    if (!state.documents.has(id)) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)

    // After the 404 and before the write, as `DocumentsService.remove` does it:
    // a key nothing points at is deleted, and one live content still references
    // is refused with the referrers named. By key rather than by key and
    // locale — a reference carries no locale, so every translation of the
    // referrer is broken by the deletion of any translation of the target.
    // A component is refused for a different reason and with a different
    // sentence from a document: a `$ref` in a body is a *reference*, and what
    // keeps a component alive is everything bound to it (§8.5).
    const component = schemaNameOf(key)
    if (component !== null) {
      const boundTo = componentReferrersOf(component)
      if (boundTo.length > 0) {
        const refusal: InUse = { error: 'in_use', message: COMPONENT_IN_USE, usedBy: boundTo }
        return HttpResponse.json(refusal, { status: 409 })
      }
    }

    const usedBy = referrersOf(key)
    if (usedBy.length > 0) {
      const body: InUse = { error: 'in_use', message: IN_USE, usedBy }
      return HttpResponse.json(body, { status: 409 })
    }

    state.documents.delete(id)
    state.versions.delete(id)
    // The same guard the write has: a folder's settings live in the default
    // locale, so deleting some other locale's copy says nothing about them.
    if (INDEX_KEY.test(key) && localeOf(request) === fx.project.defaultLocale) {
      rememberFolderDefault(key, null)
    }
    return new HttpResponse(null, { status: 204 })
  }),

  http.get('/api/v1/projects/:project/envs/:env/versions/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    // The query before the document, as the API's pipe parses it before the
    // route runs: a limit or a cursor this API never handed out is refused
    // whether or not the key names anything.
    const limit = limitOf(query.get('limit'), DEFAULT_VERSIONS, MAX_VERSIONS)
    if (limit === undefined) {
      return invalid({ limit: `Ask for between 1 and ${MAX_VERSIONS} versions.` }, COULD_NOT_READ)
    }
    const after = decodeVersionCursor(query.get('cursor'))
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_READ)

    const id = documentId(keyOf(request, 'versions'), localeOf(request))
    if (!state.documents.has(id)) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)

    // Newest first and strictly below the cursor, which names the last entry
    // of the previous page. One more than the page is read, so the answer
    // knows whether there is a next page without handing out a cursor to an
    // empty one.
    const rows = (state.versions.get(id) ?? []).filter(
      (version) => after === null || version.number < after,
    )
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    const page: VersionPage = {
      items: query.get('bodies') === '1' ? items : withoutBodies(items),
      nextCursor: rows.length > items.length && last ? encodeVersionCursor(last.number) : null,
    }
    return HttpResponse.json(page)
  }),

  // ── schemas, references and types ─────────────────────────────────────────
  http.get('/api/v1/projects/:project/envs/:env/schemas', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const counts = countBySchema()
    const view: SchemasView = {
      items: schemaNames().map((name) => {
        const document = schemaDocumentOf(name)
        const body = document ? contentIn(document, 'current')?.value : undefined
        return {
          name,
          version: document?.version ?? null,
          publishedVersion: document?.publishedVersion ?? null,
          documents: counts.get(name) ?? 0,
          // The body's own title first, the document's metadata second, as
          // §8.3 orders them.
          title: rootTitleOf(body) ?? document?.title ?? null,
          fields: fieldCountOf(body),
          embeds: embedsOf(body),
          singleton: isSingletonSchema(body),
          page: isPageSchema(body),
        }
      }),
    }
    return HttpResponse.json(view)
  }),

  http.post('/api/v1/projects/:project/envs/:env/schemas/:name/validate', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const name = String(params.name)
    const mode = new URL(request.url).searchParams.get('mode') ?? 'current'
    if (mode !== 'current' && mode !== 'published') {
      return invalid({ mode: 'Choose one of: current, published.' }, COULD_NOT_VALIDATE)
    }

    const document = schemaDocumentOf(name)
    if (!document) return envelope(404, 'not_found', NO_SUCH_SCHEMA)
    const schema = contentIn(document, mode)
    // A draft that is not live yet is something the caller can act on; a name
    // this environment has never held is the route addressing nothing.
    if (!schema) {
      return invalid({ schema: `Publish the schema "${name}" first.` }, COULD_NOT_VALIDATE)
    }

    const results: ValidateResult[] = []
    for (const row of scan()) {
      if (results.length >= MAX_VALIDATED) break
      if (row.effectiveSchema !== name) continue
      const content = contentIn(row, mode)
      // Nothing live to check: `published` has no opinion about a draft.
      if (!content) continue
      const fields = checkAgainst(schema.value, content.value)
      results.push({
        key: row.key,
        locale: row.locale,
        valid: Object.keys(fields).length === 0,
        fields,
        // The stored label, read rather than recomputed: this route reports.
        preview: row.preview ?? null,
      })
    }
    const response: ValidateResponse = { results }
    return HttpResponse.json(response)
  }),

  http.get('/api/v1/projects/:project/envs/:env/references/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    // Validated and then not filtered by, exactly as `documents-query.service`
    // does it: a reference carries no locale, so the referrers come back in
    // every locale they exist in whatever this said.
    const locale = new URL(request.url).searchParams.get('locale')
    if (locale !== null && locale !== '' && !projectLocales().includes(locale)) {
      return invalid(
        { locale: `This project does not have a ${locale} locale.` },
        COULD_NOT_LIST_REFERENCES,
      )
    }
    const key = keyOf(request, 'references')
    const usedBy: ReferencesView['usedBy'] = []
    for (const document of rowsInKeyOrder()) {
      for (const reference of referencesIn(document)) {
        if (reference.key !== key || usedBy.length >= MAX_REFERENCES) continue
        usedBy.push({
          key: document.key,
          locale: document.locale,
          path: reference.path,
          preview: document.preview ?? null,
        })
      }
    }
    const view: ReferencesView = { usedBy }
    return HttpResponse.json(view)
  }),

  http.get('/api/v1/projects/:project/envs/:env/translations/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    return translationsViewOf(keyOf(request, 'translations'))
  }),

  http.get('/api/v1/projects/:project/envs/:env/lakes/:name/fields', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const name = String(params.name)
    if (!isValidLakeName(name)) return invalid({ name: BAD_LAKE_NAME }, COULD_NOT_READ_LAKE)
    return lakeFieldsViewOf(String(params.project), name)
  }),

  http.post('/api/v1/projects/:project/envs/:env/translations/*', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const path = new URL(request.url).pathname
    if (!path.endsWith('/review')) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    // The splat carries the trailing `/review` with it, so the key is what is
    // left once that segment is taken off.
    const key = decodeKey(path.split('/').slice(KEY_SEGMENT, -1).join('/'))
    const locale = localeOf(request)
    if (!projectLocales().includes(locale)) {
      return invalid({ locale: `This project does not have a ${locale} locale.` }, COULD_NOT_REVIEW)
    }
    if (locale === fx.project.defaultLocale) {
      return invalid({ locale: SOURCE_NOT_REVIEWED }, COULD_NOT_REVIEW)
    }
    const row = state.documents.get(documentId(key, locale))
    if (!row) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    const source = state.documents.get(documentId(key, fx.project.defaultLocale))

    const body = (await request.json()) as { sourceVersion?: number; version?: number }
    // The same two checks the API makes inside its transaction, in the same
    // order: the source first, because it is the one to look at first.
    if (!source || source.version !== body.sourceVersion) {
      return envelope(409, 'conflict', SOURCE_MOVED)
    }
    if (row.version !== body.version) return envelope(409, 'conflict', TRANSLATION_MOVED)

    state.reviews.set(documentId(key, locale), {
      sourceLocale: fx.project.defaultLocale,
      sourceVersion: body.sourceVersion!,
      version: body.version!,
      reviewedBy: `user:${state.me?.id ?? 'u1'}`,
      reviewedAt: new Date().toISOString(),
    })
    return translationsViewOf(key)
  }),

  http.get('/api/v1/projects/:project/envs/:env/work-queue', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    const view = query.get('view') ?? ''
    if (!WORK_QUEUE_VIEWS.includes(view as WorkQueueView)) {
      return invalid(
        { view: `Choose one of: ${WORK_QUEUE_VIEWS.join(', ')}.` },
        COULD_NOT_LIST_WORK,
      )
    }
    const locale = query.get('locale') ?? ''
    if (locale !== '' && !projectLocales().includes(locale)) {
      return invalid(
        { locale: `This project does not have a ${locale} locale.` },
        COULD_NOT_LIST_WORK,
      )
    }
    const after = decodeListCursor(query.get('cursor'))
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST_WORK)
    const limit = Number(query.get('limit') ?? '100')
    const prefix = query.get('prefix') ?? ''
    const schema = query.get('schema') ?? ''

    // Content only, as the API's own scan is: a folder's settings and a
    // component definition are neither of them work an editor finishes.
    const keys = [
      ...new Set(
        rowsInKeyOrder()
          .filter((row) => !isIndexKey(row.key) && !isSchemaKey(row.key))
          .map((row) => row.key),
      ),
    ]
      .filter((key) => key.startsWith(prefix))
      .filter((key) => after === null || (after.locale ? key >= after.key : key > after.key))

    const order = new Map(projectLocales().map((one, index) => [one, index]))
    const matches: WorkQueueItem[] = []
    for (const key of keys) {
      const rows = rowsInKeyOrder().filter((row) => row.key === key)
      const source = rows.find((row) => row.locale === fx.project.defaultLocale)
      const effectiveSchema = viewOf(source ?? rows[0]).effectiveSchema
      if (schema !== '' && effectiveSchema !== schema) continue
      for (const status of translationStatesOf(key) ?? []) {
        if (locale !== '' && status.locale !== locale) continue
        if (
          after?.locale &&
          key === after.key &&
          (order.get(status.locale) ?? 0) <= (order.get(after.locale) ?? -1)
        ) {
          continue
        }
        if (!matchesQueueView(view as WorkQueueView, status)) continue
        const row = rows.find((one) => one.locale === status.locale)
        const label = row ?? source ?? rows[0]
        matches.push({
          key,
          locale: status.locale,
          title: label?.title ?? null,
          type: label?.type ?? 'json',
          effectiveSchema,
          version: status.version,
          publishedVersion: status.publishedVersion,
          updatedAt: row?.updatedAt ?? null,
          state: status.state,
          fallbacks: status.fallbacks,
          review: status.review,
        })
      }
    }

    const items = matches.slice(0, limit)
    const last = items[items.length - 1]
    const dropped = matches[limit]
    const page: WorkQueuePage = {
      view: view as WorkQueueView,
      items,
      nextCursor:
        dropped !== undefined && last !== undefined
          ? encodeListCursor({
              key: last.key,
              locale: dropped.key === last.key ? last.locale : '',
            })
          : null,
      scanned: keys.length,
    }
    return HttpResponse.json(page)
  }),

  http.get('/api/v1/projects/:project/envs/:env/types', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const draft = new URL(request.url).searchParams.get('draft') === '1'
    const names = schemaNames().filter(
      (name) => draft || (schemaDocumentOf(name)?.publishedVersion ?? null) !== null,
    )
    const etag = typesEtag(names, draft)
    const headers = { etag, 'cache-control': 'no-store' }
    if (matchesEtag(request.headers.get('if-none-match'), etag)) {
      return new HttpResponse(null, { status: 304, headers })
    }
    return new HttpResponse(typesFor(names, String(params.project), String(params.env)), {
      headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
    })
  }),

  // ── publishing ────────────────────────────────────────────────────────────
  http.post('/api/v1/projects/:project/envs/:env/publish', async ({ params, request }) =>
    publish(String(params.project), request, true),
  ),

  http.post('/api/v1/projects/:project/envs/:env/unpublish', async ({ params, request }) =>
    publish(String(params.project), request, false),
  ),

  http.get('/api/v1/projects/:project/envs/:env/publish-impact/*', ({ params, request }) => {
    // The publish's own role, because the route does the publish's own work
    // (`@RequireScope('content:publish')`, and `content:publish` is `editor`).
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const key = keyOf(request, 'publish-impact')
    const asked = new URL(request.url).searchParams.get('locale')
    const locale = asked || fx.project.defaultLocale
    if (!projectLocales().includes(locale)) {
      return invalid(
        { locale: `This project does not have a ${locale} locale.` },
        COULD_NOT_PUBLISH,
      )
    }
    const document = state.documents.get(documentId(key, locale))
    if (!document) return invalid({ [key]: 'Document not found.' }, COULD_NOT_PUBLISH)
    if (document.version === null) {
      return invalid({ [key]: 'This document has no content to publish.' }, COULD_NOT_PUBLISH)
    }
    const isDefault = locale === fx.project.defaultLocale

    // Live rows whose *published* body points here, in this locale or — for the
    // default locale — in every locale. The published body rather than the
    // draft, as the API reads it: a row whose draft dropped a reference its live
    // version still holds is affected, and the double must be able to say so.
    // One hop: the double has no second one to prove.
    const affects = rowsInKeyOrder()
      .filter(
        (row) =>
          row.publishedVersion !== null &&
          (isDefault || row.locale === locale) &&
          referencesIn(publishedBodyOf(row)).some((reference) => reference.key === key),
      )
      .map((row) => ({ key: row.key, locale: row.locale }))
    const live = new Set(
      rowsInKeyOrder()
        .filter((row) => row.key === key && row.publishedVersion !== null)
        .map((row) => row.locale),
    )
    const fallbackLocales = isDefault
      ? projectLocales().filter((other) => other !== locale && !live.has(other))
      : []
    // The one refusal a screen needs shown: a reference to something not live.
    // Reported both ways the API reports it — the map, and the list that names
    // the document each refusal is about.
    const problems: Record<string, string> = {}
    const blockers: PublishImpactView['blockers'] = []
    // Never for a data lake: the API refuses only a reference its schema typed,
    // and a lake has no schema — a field whose copy is not live is delivered as
    // `null` and the publish goes through (design §5.4).
    const refusable = key.startsWith('_lakes/') ? [] : referencesIn(document)
    for (const reference of refusable) {
      const target = state.documents.get(documentId(reference.key, fx.project.defaultLocale))
      if (!target || target.publishedVersion === null) {
        const path = reference.path === '' ? 'content' : `content.${reference.path}`
        problems[path] = `Publish "${reference.key}" first.`
        blockers.push({ path, message: problems[path], target: reference.key })
      }
    }
    const view: PublishImpactView = {
      key,
      locale,
      version: document.version,
      status: document.publishedVersion === document.version ? 'unchanged' : 'published',
      affects,
      // The API's own bounds, which the dialog labels its limits from.
      affectsLimit: 200,
      affectsDepth: 2,
      fallbackLocales,
      problems,
      blockers,
    }
    return HttpResponse.json(view)
  }),

  // ── keys ──────────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/keys', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    return denied ?? HttpResponse.json(state.keys)
  }),

  http.post('/api/v1/projects/:project/keys', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as Partial<MintedKeyView>
    const couldNot = 'Could not create the API key.'
    if (body.kind === 'delivery' && !body.env) {
      return invalid({ env: 'A delivery key must be bound to an environment.' }, couldNot)
    }
    if (body.group != null) {
      if (body.kind !== 'delivery') {
        return invalid({ group: 'Only a delivery key belongs to an access group.' }, couldNot)
      }
      if (!state.access.groups.some((group) => group.name === body.group)) {
        return invalid({ group: noSuchGroup(body.group) }, couldNot)
      }
    }
    const minted: MintedKeyView = {
      ...fx.mintedKey,
      name: body.name ?? fx.mintedKey.name,
      kind: body.kind ?? fx.mintedKey.kind,
      scopes: body.scopes ?? fx.mintedKey.scopes,
      env: body.env ?? null,
      expiresAt: body.expiresAt ?? null,
      group: body.group ?? null,
      groupChangedAt: body.group == null ? null : NOW,
    }
    state.keys.push(withoutSecret(minted))
    return HttpResponse.json(minted, { status: 201 })
  }),

  http.delete('/api/v1/projects/:project/keys/:keyId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const key = state.keys.find((row) => row.keyId === String(params.keyId))
    if (!key) return envelope(404, 'not_found', NO_SUCH_KEY)
    // Idempotent: revoking twice keeps the moment it first stopped working.
    key.revokedAt ??= NOW
    return new HttpResponse(null, { status: 204 })
  }),

  // `KeysController.update` and `KeysService.setGroup`, branch for branch and
  // in their order: the body, the group by name, the key, revoked, then kind —
  // so a CLI key moved to no group is answered as it is.
  http.patch('/api/v1/projects/:project/keys/:keyId', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as { group?: unknown }
    const group = body.group
    if (group !== null && typeof group !== 'string') {
      return invalid({ group: 'Enter a group name, or null for none.' }, COULD_NOT_MOVE_KEY)
    }
    if (group !== null && !state.access.groups.some((one) => one.name === group)) {
      return invalid({ group: noSuchGroup(group) }, COULD_NOT_MOVE_KEY)
    }
    const key = state.keys.find((row) => row.keyId === String(params.keyId))
    if (!key) return envelope(404, 'not_found', NO_SUCH_KEY)
    if (key.revokedAt !== null) {
      return invalid({ group: 'A revoked key cannot change group.' }, COULD_NOT_MOVE_KEY)
    }
    if (key.kind !== 'delivery' && group !== null) {
      return invalid(
        { group: 'Only a delivery key belongs to an access group.' },
        COULD_NOT_MOVE_KEY,
      )
    }
    // A patch that keeps the group changes nothing, its moment included.
    if (key.group !== group) {
      key.group = group
      key.groupChangedAt = NOW
    }
    return HttpResponse.json(key)
  }),

  http.post('/api/v1/projects/:project/keys/:keyId/remove', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const at = state.keys.findIndex((row) => row.keyId === String(params.keyId))
    if (at === -1) return envelope(404, 'not_found', NO_SUCH_KEY)
    // The second step of two: a key that still works is not removed.
    if (state.keys[at].revokedAt === null) {
      return envelope(409, 'not_revoked', 'Revoke the key before removing it.')
    }
    state.keys.splice(at, 1)
    return new HttpResponse(null, { status: 204 })
  }),

  // ── access ────────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/access', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    return denied ?? HttpResponse.json(state.access)
  }),

  http.post('/api/v1/projects/:project/access/groups', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const { name = '' } = (await request.json()) as { name?: string }
    const problem = groupNameProblem(name.trim())
    if (problem) return invalid({ name: problem }, COULD_NOT_CREATE_GROUP)
    const group = fx.accessGroup(name.trim())
    state.access.groups = [...state.access.groups, group].sort(byName)
    return HttpResponse.json(group, { status: 201 })
  }),

  http.patch('/api/v1/projects/:project/access/groups/:group', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const from = String(params.group)
    const group = state.access.groups.find((one) => one.name === from)
    if (!group) return envelope(404, 'not_found', noSuchGroup(from))
    const name = ((await request.json()) as { name?: string }).name?.trim() ?? ''
    const problem = name === from ? null : groupNameProblem(name)
    if (problem) return invalid({ name: problem }, COULD_NOT_RENAME_GROUP)
    // Keys and limits hold a group by id in the API, so both follow a rename.
    group.name = name
    state.access.groups.sort(byName)
    for (const limit of state.access.limits) {
      limit.groups = limit.groups.map((one) => (one === from ? name : one))
    }
    for (const key of state.keys) if (key.group === from) key.group = name
    return HttpResponse.json(group)
  }),

  http.delete('/api/v1/projects/:project/access/groups/:group', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const name = String(params.group)
    if (!state.access.groups.some((one) => one.name === name)) {
      return envelope(404, 'not_found', noSuchGroup(name))
    }
    const inUse =
      state.keys.some((key) => key.group === name && key.revokedAt === null) ||
      state.access.limits.some((limit) => limit.groups.includes(name))
    if (inUse) return envelope(409, 'group_in_use', GROUP_IN_USE)
    state.access.groups = state.access.groups.filter((one) => one.name !== name)
    return new HttpResponse(null, { status: 204 })
  }),

  // In `AccessService.setLimit`'s order: the body's shape, the path, then
  // public (which removes the limit, nested or not, existing or not) or
  // limited (the groups, then nesting, then the cap).
  http.put('/api/v1/projects/:project/access/limits', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as {
      kind: AccessLimitView['kind']
      path: string
      access: 'public' | 'limited'
      groups?: string[]
    }
    if (body.groups !== undefined) {
      if (body.groups.length > MAX_LIMIT_GROUPS) {
        return invalid({ groups: `Name at most ${MAX_LIMIT_GROUPS} groups.` }, COULD_NOT_SET_LIMIT)
      }
      if (new Set(body.groups).size !== body.groups.length) {
        return invalid({ groups: 'List each group only once.' }, COULD_NOT_SET_LIMIT)
      }
    }
    const pathProblem = limitPathProblem(body.kind, body.path)
    if (pathProblem) return invalid({ path: pathProblem }, COULD_NOT_SET_LIMIT)
    const exists = state.access.limits.some(
      (limit) => limit.kind === body.kind && limit.path === body.path,
    )
    const others = state.access.limits.filter(
      (limit) => !(limit.kind === body.kind && limit.path === body.path),
    )
    if (body.access === 'public') {
      if (body.groups !== undefined && body.groups.length > 0) {
        return invalid({ groups: PUBLIC_TAKES_NO_GROUPS }, COULD_NOT_SET_LIMIT)
      }
      state.access.limits = others
      return HttpResponse.json(state.access)
    }
    if (body.groups === undefined) return invalid({ groups: LIST_THE_GROUPS }, COULD_NOT_SET_LIMIT)
    const unknown = body.groups.find((name) => !state.access.groups.some((g) => g.name === name))
    if (unknown !== undefined) return invalid({ groups: noSuchGroup(unknown) }, COULD_NOT_SET_LIMIT)
    if (body.kind === 'folder') {
      const nested = nestedIn(body.path)
      if (nested) return invalid({ path: nested }, COULD_NOT_SET_LIMIT)
    }
    if (!exists && state.access.limits.length >= MAX_LIMITS) {
      return invalid({ _form: TOO_MANY_LIMITS }, COULD_NOT_SET_LIMIT)
    }
    // The groups in the order sent, as the API stores them.
    state.access.limits = [
      ...others,
      fx.accessLimit({ kind: body.kind, path: body.path, groups: [...body.groups] }),
    ].sort((a, b) => byCodeUnit(a.kind, b.kind) || byCodeUnit(a.path, b.path))
    return HttpResponse.json(state.access satisfies AccessView)
  }),

  // ── webhooks ──────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/webhooks', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    return denied ?? HttpResponse.json(state.webhooks)
  }),

  http.post('/api/v1/projects/:project/webhooks', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as Record<string, unknown>
    if (state.webhooks.length >= MAX_WEBHOOKS) {
      return invalid({ [FORM_FIELD]: TOO_MANY_WEBHOOKS }, COULD_NOT_SAVE_WEBHOOK)
    }
    const fields = webhookProblems(body, false)
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_SAVE_WEBHOOK)
    const created: WebhookView = {
      ...structuredClone(fx.webhookView),
      id: webhookId(),
      name: String(body.name).trim(),
      url: String(body.url).trim(),
      events: body.events as WebhookView['events'],
      envs: (body.envs ?? null) as string[] | null,
      active: body.active === undefined ? true : Boolean(body.active),
      paused: null,
      lastDelivery: null,
      consecutiveFailures: 0,
      createdAt: NOW,
      updatedAt: NOW,
    }
    state.webhooks.push(created)
    state.deliveries.set(created.id, [])
    return HttpResponse.json({ ...created, secret: mintWebhookSecret() }, { status: 201 })
  }),

  http.get('/api/v1/projects/:project/webhooks/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    return webhook ? HttpResponse.json(webhook) : envelope(404, 'not_found', NO_SUCH_WEBHOOK)
  }),

  http.patch('/api/v1/projects/:project/webhooks/:id', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const body = (await request.json()) as Record<string, unknown>
    const fields = webhookProblems(body, true)
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_SAVE_WEBHOOK)

    if (body.name !== undefined) webhook.name = String(body.name).trim()
    if (body.url !== undefined) webhook.url = String(body.url).trim()
    if (body.events !== undefined) webhook.events = body.events as WebhookView['events']
    if (body.envs !== undefined) webhook.envs = (body.envs ?? null) as string[] | null
    // Only on a change, as `WebhooksService.patch` has it: a PATCH that sends
    // the `active` it already had cancels nothing and clears no pause.
    if (body.active !== undefined && Boolean(body.active) !== webhook.active) {
      webhook.active = Boolean(body.active)
      // Turning it on clears the worker's pause and the run of failures with
      // it (§9.2); turning it off cancels what was waiting.
      if (webhook.active) {
        webhook.paused = null
        webhook.consecutiveFailures = 0
      } else {
        for (const row of state.deliveries.get(webhook.id) ?? []) {
          // `delivering` as well as `pending`: "off" means off, not "off after
          // the queue drains" (§6.5), and `cancelWaiting` names both statuses.
          if (row.status === 'pending' || row.status === 'delivering') {
            row.status = 'failed'
            row.lastError = CANCELLED_OFF
            row.nextAttemptAt = null
            row.completedAt = NOW
          }
        }
      }
    }
    webhook.updatedAt = NOW
    return HttpResponse.json(webhook)
  }),

  http.delete('/api/v1/projects/:project/webhooks/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const id = String(params.id)
    if (!webhookOf(id)) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    // Hard, and cascading to the log (§3.1): there is nothing to restore a
    // subscription to, so a second delete is a 404 and not a shrug.
    state.webhooks = state.webhooks.filter((row) => row.id !== id)
    state.deliveries.delete(id)
    return new HttpResponse(null, { status: 204 })
  }),

  http.post('/api/v1/projects/:project/webhooks/:id/rotate-secret', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    webhook.updatedAt = NOW
    return HttpResponse.json({ ...webhook, secret: mintWebhookSecret() })
  }),

  http.post('/api/v1/projects/:project/webhooks/:id/test', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    if (!webhook.active) return invalid({ [FORM_FIELD]: TURN_ON_TO_TEST }, COULD_NOT_SEND_TEST)
    if (state.testEventsLeft <= 0) {
      return HttpResponse.json(
        { error: 'rate_limited', message: RATE_LIMITED },
        { status: 429, headers: { 'retry-after': '60' } },
      )
    }
    state.testEventsLeft -= 1
    const delivered = webhook.url.includes('down') ? false : webhook.url.includes('ok')
    const row: DeliveryDetailView = {
      ...structuredClone(fx.deliveryDetail),
      id: deliveryId(),
      event: 'ping',
      env: null,
      maxAttempts: 1,
      attempts: 1,
      status: delivered ? 'delivered' : 'failed',
      lastCode: delivered ? 204 : 503,
      lastError: delivered ? null : 'The endpoint answered 503.',
      nextAttemptAt: null,
      completedAt: NOW,
      payload: {
        occurredAt: NOW,
        data: {
          subscription: { id: webhook.id, name: webhook.name },
          message: 'Hello from Quillet.',
        },
      },
      log: [
        {
          at: NOW,
          code: delivered ? 204 : 503,
          error: delivered ? null : 'The endpoint answered 503.',
          durationMs: 143,
        },
      ],
      response: delivered ? '' : 'Service Unavailable',
    }
    state.deliveries.get(webhook.id)?.unshift(row)
    // A ping never counts toward the pause, and is still the truth about the
    // endpoint — so it moves `lastDelivery` and nothing else (§9.5).
    webhook.lastDelivery = {
      at: NOW,
      status: row.status as 'delivered' | 'failed',
      code: row.lastCode,
    }
    return HttpResponse.json(toDeliveryView(row))
  }),

  http.get('/api/v1/projects/:project/webhooks/:id/deliveries', ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const query = new URL(request.url).searchParams
    const status = query.get('status')
    if (status !== null && !DELIVERY_STATUSES.includes(status as never)) {
      return invalid(
        { status: `Use one of: ${DELIVERY_STATUSES.join(', ')}.` },
        COULD_NOT_LIST_DELIVERIES,
      )
    }
    const cursor = query.get('cursor')
    if (cursor !== null && !ULID.test(cursor)) {
      return invalid({ cursor: BAD_WEBHOOK_CURSOR }, COULD_NOT_LIST_DELIVERIES)
    }
    let rows = (state.deliveries.get(webhook.id) ?? []).filter(
      (row) => status === null || row.status === status,
    )
    if (cursor) rows = rows.filter((row) => row.id < cursor)
    const page = rows.slice(0, DELIVERY_PAGE)
    return HttpResponse.json({
      items: page.map(toDeliveryView),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    })
  }),

  http.get('/api/v1/projects/:project/webhooks/:id/deliveries/:deliveryId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const webhook = webhookOf(String(params.id))
    if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
    const row = state.deliveries
      .get(webhook.id)
      ?.find((delivery) => delivery.id === String(params.deliveryId))
    return row ? HttpResponse.json(row) : envelope(404, 'not_found', NO_SUCH_DELIVERY)
  }),

  http.post(
    '/api/v1/projects/:project/webhooks/:id/deliveries/:deliveryId/redeliver',
    ({ params }) => {
      const denied = refuse(String(params.project), 'owner')
      if (denied) return denied
      const webhook = webhookOf(String(params.id))
      if (!webhook) return envelope(404, 'not_found', NO_SUCH_WEBHOOK)
      const log = state.deliveries.get(webhook.id) ?? []
      const original = log.find((delivery) => delivery.id === String(params.deliveryId))
      if (!original) return envelope(404, 'not_found', NO_SUCH_DELIVERY)
      if (!webhook.active)
        return invalid({ [FORM_FIELD]: TURN_ON_TO_REDELIVER }, COULD_NOT_REDELIVER)
      // A new row rather than a reset one: the failed row is the record of
      // what happened, and "attempt 7 of 6" is not a sentence (§9.6).
      const fresh: DeliveryDetailView = {
        ...structuredClone(original),
        id: deliveryId(),
        status: 'pending',
        attempts: 0,
        maxAttempts: original.event === 'ping' ? 1 : 6,
        lastCode: null,
        lastError: null,
        lastAttemptAt: null,
        nextAttemptAt: NOW,
        redeliveredFrom: original.id,
        createdAt: NOW,
        completedAt: null,
        log: [],
        response: null,
      }
      log.unshift(fresh)
      return HttpResponse.json(toDeliveryView(fresh), { status: 201 })
    },
  ),

  // ── members ───────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/members', ({ params }) => {
    const denied = refuse(String(params.project), 'editor')
    return denied ?? HttpResponse.json(state.members)
  }),

  http.post('/api/v1/projects/:project/members', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const body = (await request.json()) as { email?: string; role?: MemberView['role'] }
    const account = state.accounts.find((user) => user.email === body.email)
    if (!account) {
      return invalid(
        { email: 'Nobody with that email has an account here yet.' },
        COULD_NOT_CHANGE_MEMBERS,
      )
    }
    if (state.members.some((member) => member.userId === account.id)) {
      return invalid(
        { email: 'That person is already a member of this project.' },
        COULD_NOT_CHANGE_MEMBERS,
      )
    }
    const member: MemberView = {
      userId: account.id,
      email: account.email,
      name: account.name,
      role: body.role ?? 'viewer',
    }
    state.members.push(member)
    return HttpResponse.json(member, { status: 201 })
  }),

  http.delete('/api/v1/projects/:project/members/:userId', ({ params }) => {
    const denied = refuse(String(params.project), 'owner')
    if (denied) return denied
    const member = state.members.find((row) => row.userId === String(params.userId))
    if (!member) {
      return envelope(404, 'not_found', 'That person is not a member of this project.')
    }
    const owners = state.members.filter((row) => row.role === 'owner').length
    if (member.role === 'owner' && owners <= 1) {
      return invalid({ userId: LAST_OWNER }, COULD_NOT_CHANGE_MEMBERS)
    }
    state.members = state.members.filter((row) => row !== member)
    return new HttpResponse(null, { status: 204 })
  }),
  // ── assets ────────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/assets', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    const limit = query.get('limit') ?? '50'
    if (!/^[0-9]+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) {
      return invalid({ limit: 'Ask for between 1 and 100 files.' }, COULD_NOT_LIST_ASSETS)
    }
    const mimes = query.getAll('mime')
    if (mimes.length > 20 || mimes.some((m) => !MIME_PARAM.test(m))) {
      return invalid({ mime: BAD_MIME }, COULD_NOT_LIST_ASSETS)
    }
    const q = (query.get('q') ?? '').slice(0, 100).toLowerCase()
    const after = decodeAssetCursor(query.get('cursor'))
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST_ASSETS)
    const visibility = query.get('visibility')
    if (visibility !== null && visibility !== 'public' && visibility !== 'private') {
      return invalid({ visibility: 'Choose public or private.' }, COULD_NOT_LIST_ASSETS)
    }
    // Absent or empty means no filter at all — both foldered and unfoldered
    // assets — exactly as `parsed.data.folder || null` reads it on the API.
    const folder = query.get('folder') || null
    if (folder !== null && folder !== 'root' && !findFolder(folder)) {
      return invalid({ folder: NO_SUCH_FOLDER }, COULD_NOT_LIST_ASSETS)
    }

    const rows = assetsNewestFirst()
      .filter((asset) => matchesMime(asset.mime, mimes))
      .filter((asset) => visibility === null || asset.visibility === visibility)
      .filter((asset) => q === '' || asset.name.toLowerCase().includes(q))
      .filter(
        (asset) =>
          folder === null ||
          (folder === 'root' ? asset.folderId === null : asset.folderId === folder),
      )
      .filter(
        (asset) =>
          after === null ||
          asset.createdAt < after.createdAt ||
          (asset.createdAt === after.createdAt && asset.id < after.id),
      )
    const items = rows.slice(0, Number(limit)).map(viewOfAsset)
    const page: AssetPage = {
      items,
      nextCursor: rows.length > items.length ? encodeAssetCursor(items.at(-1)!) : null,
      usage: { bytes: state.assetBytes, quotaBytes: state.quotaBytes },
    }
    return HttpResponse.json(page)
  }),

  http.post('/api/v1/projects/:project/assets', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    // 1. The limiter, before the body is read (§5.2).
    if (state.uploadsUntilRateLimited !== null) {
      if (state.uploadsUntilRateLimited <= 0) {
        return HttpResponse.json(
          { error: 'rate_limited', message: RATE_LIMITED },
          { status: 429, headers: { 'retry-after': '60' } },
        )
      }
      state.uploadsUntilRateLimited -= 1
    }
    const parts = await parseMultipart(request)
    const files = parts.filter((part) => part.name === 'file' && part.filename !== null)
    if (files.length === 0) return invalid({ file: CHOOSE_A_FILE }, COULD_NOT_UPLOAD)
    if (files.length > 1) return invalid({ [FORM_FIELD]: ONE_FILE }, COULD_NOT_UPLOAD)
    const file = files[0]
    const bytes = file.bytes
    // 2. The cap.
    if (bytes.length > state.assetMaxBytes) {
      return HttpResponse.json(
        {
          error: 'payload_too_large',
          message: `Files may be at most ${formatBytes(state.assetMaxBytes)}.`,
        },
        { status: 413 },
      )
    }
    // 3. The sniff.
    const mime = sniff(bytes)
    if (mime === null) return invalid({ file: NOT_RECOGNISED }, COULD_NOT_UPLOAD)
    if (!ALLOWLIST.has(mime)) {
      return invalid({ file: `Files of type "${mime}" are not allowed.` }, COULD_NOT_UPLOAD)
    }
    if (mime === 'image/svg+xml' && svgIsUnsafe(new TextDecoder().decode(bytes))) {
      return invalid({ file: SVG_UNSAFE }, COULD_NOT_UPLOAD)
    }
    // Validated before dedup, the same as the API: an invalid choice is refused
    // outright rather than waved through because the bytes happen to dedup.
    const visibilityPart = parts.find(
      (part) => part.name === 'visibility' && part.filename === null,
    )
    const visibility = visibilityPart ? new TextDecoder().decode(visibilityPart.bytes) : 'public'
    if (visibility !== 'public' && visibility !== 'private') {
      return invalid({ visibility: 'Choose public or private.' }, COULD_NOT_UPLOAD)
    }
    const folderPart = parts.find((part) => part.name === 'folder' && part.filename === null)
    const folder = folderPart ? new TextDecoder().decode(folderPart.bytes) : undefined
    if (folder !== undefined && !findFolder(folder)) {
      return invalid({ folder: NO_SUCH_FOLDER }, COULD_NOT_UPLOAD)
    }
    // 4. Dedup — by hash, or by bytes for a seeded row whose hash is a stand-in.
    const sha256 = await sha256Hex(bytes)
    const existing = state.assets.find(
      (asset) => asset.sha256 === sha256 || bytesEqual(asset.bytes, bytes),
    )
    if (existing) {
      // The same bytes, but this upload named the other visibility. The API
      // refuses rather than quietly handing back a file that is not what was
      // asked for; an upload that named nothing expressed no preference and
      // still gets the 200. Before the hash is filled in, because a refused
      // upload stores nothing — including nothing about the file it refused
      // over.
      if (visibilityPart && visibility !== existing.visibility) {
        return HttpResponse.json(
          {
            error: 'visibility_mismatch',
            message: `This file already exists as ${label(existing.visibility)}. You requested ${label(visibility)}.`,
            requestedVisibility: visibility,
            asset: viewOfAsset(existing),
          },
          { status: 409 },
        )
      }
      existing.sha256 = sha256
      return HttpResponse.json(viewOfAsset(existing), { status: 200 })
    }
    // 5. The quota.
    if (state.quotaBytes !== null && state.assetBytes + bytes.length > state.quotaBytes) {
      return HttpResponse.json(
        {
          error: 'quota_exceeded',
          message: `This project has used ${formatBytes(state.assetBytes)} of its ${formatBytes(state.quotaBytes)}; delete something first.`,
          usedBytes: state.assetBytes,
          quotaBytes: state.quotaBytes,
        },
        { status: 409 },
      )
    }
    // 6. Store.
    const altPart = parts.find((part) => part.name === 'alt' && part.filename === null)
    const alt = altPart ? new TextDecoder().decode(altPart.bytes) : ''
    const raster = mime.startsWith('image/') && mime !== 'image/svg+xml' && mime !== 'image/gif'
    const stored = fx.storedAsset({
      name: normaliseName(file.filename ?? '', mime),
      mime,
      size: bytes.length,
      sha256,
      ...dimensionsOf(mime, bytes),
      animated: false,
      alt: alt === '' ? null : alt.slice(0, 500),
      visibility,
      folderId: folder ?? null,
      variants: raster ? { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] } : null,
      // Later than everything seeded, so a new upload lists first.
      createdAt: new Date(Date.parse(NOW) + (state.assets.length + 1) * 60_000).toISOString(),
      bytes,
    })
    state.assets.push(stored)
    state.assetBytes += bytes.length
    return HttpResponse.json(viewOfAsset(stored), { status: 201 })
  }),

  http.get('/api/v1/projects/:project/assets/:id/references', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const view: AssetReferences = { usedBy: assetUses(asset.id) }
    return HttpResponse.json(view)
  }),

  http.get('/api/v1/projects/:project/assets/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const asset = findAsset(params.id)
    return asset ? HttpResponse.json(viewOfAsset(asset)) : envelope(404, 'not_found', NO_SUCH_ASSET)
  }),

  http.patch('/api/v1/projects/:project/assets/:id', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const body = (await request.json()) as {
      name?: unknown
      alt?: unknown
      visibility?: unknown
      folderId?: unknown
    }
    const fields: Record<string, string> = {}
    for (const key of Object.keys(body)) {
      // `UNKNOWN_FIELD`, not the backtick-quoted sentence: `patchAssetSchema`
      // is a `z.strictObject`, so this goes through `zodToFields` and reads
      // "Unknown field." The quoted one belongs to a JSON schema's
      // `additionalProperties` — see the constant, and the document handler
      // that legitimately uses it.
      if (key !== 'name' && key !== 'alt' && key !== 'visibility' && key !== 'folderId') {
        fields[key] = UNKNOWN_FIELD
      }
    }
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (name === '') fields.name = 'Enter a name.'
      else if (name.length > 200) fields.name = 'Use at most 200 characters.'
    }
    if (
      body.alt !== undefined &&
      body.alt !== null &&
      (typeof body.alt !== 'string' || body.alt.length > 500)
    ) {
      fields.alt = 'Use at most 500 characters.'
    }
    if (
      body.visibility !== undefined &&
      body.visibility !== 'public' &&
      body.visibility !== 'private'
    ) {
      fields.visibility = 'Choose public or private.'
    }
    if (
      body.folderId !== undefined &&
      body.folderId !== null &&
      (typeof body.folderId !== 'string' || !findFolder(body.folderId))
    ) {
      fields.folderId = NO_SUCH_FOLDER
    }
    if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_SAVE_ASSET)
    if (typeof body.name === 'string') asset.name = normaliseName(body.name, asset.mime)
    if (body.alt !== undefined) asset.alt = body.alt as string | null
    if (body.visibility !== undefined) asset.visibility = body.visibility as 'public' | 'private'
    if (body.folderId !== undefined) asset.folderId = body.folderId as string | null
    asset.updatedAt = NOW
    return HttpResponse.json(viewOfAsset(asset))
  }),

  http.delete('/api/v1/projects/:project/assets/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const asset = findAsset(params.id)
    if (!asset) return envelope(404, 'not_found', NO_SUCH_ASSET)
    const uses = assetUses(asset.id)
    if (uses.length > 0) {
      // Once per document, first fifty, sorted by env then key (§5.4).
      const seen = new Set<string>()
      const usedBy: { env: string; key: string; locale: string }[] = []
      for (const { env, key, locale } of uses) {
        const at = `${env}|${key}|${locale}`
        if (seen.has(at) || usedBy.length >= MAX_USED_BY) continue
        seen.add(at)
        usedBy.push({ env, key, locale })
      }
      return HttpResponse.json({ error: 'in_use', message: ASSET_IN_USE, usedBy }, { status: 409 })
    }
    state.assets = state.assets.filter((row) => row !== asset)
    state.assetBytes -= asset.size
    return new HttpResponse(null, { status: 204 })
  }),

  // ── folders ───────────────────────────────────────────────────────────────
  http.get('/api/v1/projects/:project/folders', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const items = [...state.folders].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )
    return HttpResponse.json({ items })
  }),

  http.post('/api/v1/projects/:project/folders', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const body = (await request.json()) as { name?: unknown; parentId?: unknown }
    const unknown = unknownFolderFields(body)
    if (Object.keys(unknown).length > 0) return invalid(unknown, COULD_NOT_CREATE_FOLDER)
    const checked = checkFolderName(body.name)
    if (!checked.ok) return invalid({ name: checked.problem }, COULD_NOT_CREATE_FOLDER)
    const requestedParentId = body.parentId === undefined ? null : (body.parentId as string | null)
    let parent: FolderView | null = null
    if (requestedParentId !== null) {
      parent = findFolder(requestedParentId) ?? null
      if (!parent) return envelope(404, 'not_found', NO_SUCH_FOLDER)
    }
    if (parent && folderDepthOf(parent.id) >= MAX_FOLDER_DEPTH) {
      return invalid({ parentId: FOLDER_TOO_DEEP }, COULD_NOT_CREATE_FOLDER)
    }
    const sibling = state.folders.some(
      (f) => f.parentId === (parent?.id ?? null) && f.name === checked.name,
    )
    if (sibling) return invalid({ name: DUPLICATE_FOLDER_NAME }, COULD_NOT_CREATE_FOLDER)
    const created = fx.folderView({ name: checked.name, parentId: parent?.id ?? null })
    state.folders.push(created)
    return HttpResponse.json(created, { status: 201 })
  }),

  http.patch('/api/v1/projects/:project/folders/:folderId', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const folder = findFolder(params.folderId)
    if (!folder) return envelope(404, 'not_found', NO_SUCH_FOLDER)
    const body = (await request.json()) as { name?: unknown; parentId?: unknown }
    const unknown = unknownFolderFields(body)
    if (Object.keys(unknown).length > 0) return invalid(unknown, COULD_NOT_SAVE_FOLDER)

    // The parent this folder will have once the call completes: the given
    // one, or the one it already has — a rename is checked against this, not
    // the current parent, exactly as `asset-folders.service.ts` does.
    let afterParentId: string | null = folder.parentId
    if (body.parentId !== undefined) {
      const requested = body.parentId as string | null
      if (requested === null) {
        afterParentId = null
      } else {
        const newParent = findFolder(requested)
        if (!newParent) return envelope(404, 'not_found', NO_SUCH_FOLDER)
        if (newParent.id === folder.id || folderAncestorsOf(newParent.id).includes(folder.id)) {
          return invalid({ parentId: FOLDER_WOULD_CYCLE }, COULD_NOT_SAVE_FOLDER)
        }
        if (folderDepthOf(newParent.id) + folderHeightOf(folder.id) > MAX_FOLDER_DEPTH) {
          return invalid({ parentId: FOLDER_TOO_DEEP }, COULD_NOT_SAVE_FOLDER)
        }
        afterParentId = newParent.id
      }
    }

    let name = folder.name
    if (body.name !== undefined) {
      const checked = checkFolderName(body.name)
      if (!checked.ok) return invalid({ name: checked.problem }, COULD_NOT_SAVE_FOLDER)
      name = checked.name
    }

    if (body.name !== undefined || body.parentId !== undefined) {
      const sibling = state.folders.some(
        (f) => f !== folder && f.parentId === afterParentId && f.name === name,
      )
      if (sibling) return invalid({ name: DUPLICATE_FOLDER_NAME }, COULD_NOT_SAVE_FOLDER)
    }

    folder.name = name
    folder.parentId = afterParentId
    folder.updatedAt = NOW
    return HttpResponse.json(folder)
  }),

  http.delete('/api/v1/projects/:project/folders/:folderId', ({ params }) => {
    const denied = refuse(String(params.project), 'editor')
    if (denied) return denied
    const folder = findFolder(params.folderId)
    if (!folder) return envelope(404, 'not_found', NO_SUCH_FOLDER)
    const files = state.assets.filter((asset) => asset.folderId === folder.id).length
    const folders = state.folders.filter((f) => f.parentId === folder.id).length
    if (files > 0 || folders > 0) {
      return HttpResponse.json(
        { error: 'in_use', message: FOLDER_NOT_EMPTY, contains: { files, folders } },
        { status: 409 },
      )
    }
    state.folders = state.folders.filter((f) => f !== folder)
    return new HttpResponse(null, { status: 204 })
  }),

  // ── delivery: the bytes, public and immutable (§6.1) ──────────────────────
  http.get('/d/v1/:project/assets/:id', ({ params, request }) => {
    const id = String(params.id)
    const asset = ASSET_ID.test(id) ? findAsset(id) : undefined
    if (!asset) {
      return HttpResponse.json(
        { error: 'not_found', message: NO_SUCH_ASSET },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      )
    }
    const query = new URL(request.url).searchParams
    const w = query.get('w')
    const f = query.get('f')
    const variant = asset.variants && (w || f) ? `-w${w ?? asset.width}-${f ?? 'jpeg'}` : ''
    const headers = {
      'content-type': asset.mime === 'image/svg+xml' ? 'image/svg+xml; charset=utf-8' : asset.mime,
      'content-length': String(asset.bytes.length),
      'content-disposition': `inline; filename="${asset.name}"`,
      etag: `"${asset.sha256}${variant}"`,
      'cache-control': 'public, max-age=31536000, immutable',
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
    }
    if (request.headers.get('if-none-match') === headers.etag) {
      return new HttpResponse(null, { status: 304, headers })
    }
    return new HttpResponse(asset.bytes, { headers })
  }),
]

/** One instant for a whole batch, as `PublishingService` uses one `now`. */
const PUBLISHED_AT = '2026-09-10T09:00:00.000Z'

/**
 * The half of publishing that lives on the versions rather than the document.
 *
 * `publishedVersionId` says what is live now; the marks on each version say
 * what was live when, and delivery's `?at=` reads them rather than the pointer.
 * So the previous version's interval closes at the same instant the new one's
 * opens, and unpublishing closes the current one without erasing that it was
 * ever open (`PublishingService.publish` / `.unpublish`).
 */
function markPublished(id: DocumentId, was: number | null, now: number | null): void {
  const history = state.versions.get(id)
  if (!history) return
  state.versions.set(
    id,
    history.map((version) => {
      if (version.number === was) return { ...version, unpublishedAt: PUBLISHED_AT }
      // A version published, unpublished and published again reopens: the marks
      // describe the interval that is current, not every one there has been.
      if (version.number === now) {
        return { ...version, publishedAt: PUBLISHED_AT, unpublishedAt: null }
      }
      return version
    }),
  )
}

/**
 * `publish` and `unpublish`, which differ only in where the pointer ends up.
 *
 * Both refuse the whole batch when any document is missing — one 422 keyed by
 * document key, which is how the API tells a caller about every problem at once
 * rather than one call at a time.
 */
async function publish(slug: string, request: Request, live: boolean): Promise<Response> {
  const denied = refuse(slug, 'editor')
  if (denied) return denied
  const body = (await request.json()) as { documents?: Target[] }
  const targets = body.documents ?? []
  const message = live ? COULD_NOT_PUBLISH : 'Could not unpublish.'

  const missing: Record<string, string> = {}
  for (const target of targets) {
    const id = documentId(target.key, target.locale ?? fx.project.defaultLocale)
    if (!state.documents.has(id)) missing[target.key] = 'Document not found.'
  }
  if (Object.keys(missing).length > 0) return invalid(missing, message)

  // The precondition, before anything is written: an entry that named a version
  // the draft has moved past is a 409 for the whole batch, as the API's own
  // check inside the transaction is. A publish only — the unpublish body has no
  // `version` field at all, so one arriving there is dropped rather than obeyed.
  const stale: string[] = []
  for (const target of live ? targets : []) {
    if (target.version === undefined) continue
    const locale = target.locale ?? fx.project.defaultLocale
    const document = state.documents.get(documentId(target.key, locale)) as DocumentView
    if (document.version === target.version) continue
    stale.push(
      `Version ${target.version} of "${target.key}" (${locale}) is no longer the current draft; ` +
        `it is ${document.version === null ? 'gone' : `version ${document.version}`} now.`,
    )
  }
  if (stale.length > 0) {
    return envelope(409, 'conflict', `${stale.join(' ')} Refresh the summary and publish again.`)
  }

  const results: PublishResult[] = targets.map((target) => {
    const locale = target.locale ?? fx.project.defaultLocale
    const id = documentId(target.key, locale)
    const document = state.documents.get(id) as DocumentView
    const wanted = live ? document.version : null
    const unchanged = document.publishedVersion === wanted
    if (!unchanged) {
      state.documents.set(id, { ...document, publishedVersion: wanted })
      markPublished(id, document.publishedVersion, wanted)
    }
    return {
      key: target.key,
      locale,
      version: wanted,
      publishedAt: wanted === null ? null : PUBLISHED_AT,
      status: unchanged ? 'unchanged' : live ? 'published' : 'unpublished',
    }
  })
  const response: PublishResponse = { results }
  return HttpResponse.json(response)
}

// ── the schema double ───────────────────────────────────────────────────────
//
// What follows mirrors the *shape* of the API's schema work, not its
// implementation. Two things in particular are deliberately smaller than the
// real thing, and a test that needs more than this belongs against the API:
//
//  - Validation checks `required` and the `type` of a top-level property, and
//    nothing else. The API runs ajv over the whole 2020-12 vocabulary; the
//    double exists so a screen can be shown a valid document, an invalid one,
//    and a message spelled exactly as `humanise` spells it — `Missing
//    \`title\`.`, `Must be a string.` — under exactly the field key the API
//    files it under (`content.<dotted path>`). Nested paths, `enum`, `pattern`
//    and the rest report nothing here rather than reporting something wrong.
//  - The generated types are a fixed file per *set* of schemas: a header, the
//    `Ref<T>` the API declares, one interface per schema and the `Schemas` map.
//    The bodies are an index signature rather than the schema's own properties,
//    because nothing in the dashboard reads the file — it downloads it.
//
// What it *does* answer, because each of these is a sentence a screen reads:
// `_component` on a block list and the humanised failure without it, the rich
// text allow-list applied before the hash, the shared-field refusal, a
// top-level template's placeholders and a top-level plural's forms, the three
// singleton refusals, the bound-component 409 with its own message, and the
// link shape and its schemes.
//
// The rest of the gaps, so that a screen test never mistakes silence here for a
// rule the API does not have either:
//
//  - Depth, cycles, `default` meta-validation and `order` completeness are not
//    mirrored, and the builder does **not** refuse them client-side: Save is
//    gated on `dirty` and on the component's name, and on nothing else. Direct
//    self-embedding is prevented — the picker excludes this component — but a
//    picker exclusion is not a save gate. So these four are simply not checked
//    anywhere a screen test can see, and a test that needs one belongs against
//    the API. (This paragraph used to claim the builder refused all four. It
//    never did.)
//
//  - A `PUT` takes `schema` on any document — a schema document, an `_index`, an
//    md page, a name this environment has never held. The API answers 422 on all
//    four (`SCHEMA_HAS_NO_SCHEMA`, `SCHEMA_NEEDS_JSON`, `noSuchSchema`); the
//    double stores it, and `schemaBindingOf` simply reports `null` for any
//    reserved key or non-json type rather than refusing the write.
//  - A `PUT` checks the body against the schema in force with the same small
//    checker the validate route uses — top-level `required`, `type` and
//    `additionalProperties`, resolved over the default locale for a
//    translation — so a save answers the 422 `content.<path>` a real one
//    would for those, and silence for anything nested.
//  - Nothing checks a reference's target: the API refuses a `$ref` to itself, to
//    a reserved key, to a missing document or to one of the wrong schema. Here
//    every `{ $ref }` is stored and reported as written.
//  - A schema's own meta-validation (the 2020-12 meta-schema, the pattern guard,
//    `$id`, the reserved names) is not mirrored at all: a `_schemas/<name>` body
//    is stored exactly as it arrives.

/** The API's own bounds: the scan, what one validate reports, what one key names. */
const MAX_SCANNED = 2000
const MAX_VALIDATED = 500
const MAX_REFERENCES = 200
const MAX_USED_BY = 50

/** A schema's name, as the key `_schemas/<name>` spells it. */
const SCHEMA_NAME = /^[a-z0-9][a-z0-9-]*$/

/** Every stored document in the order the API's indexes hand them over. */
function rowsInKeyOrder(): DocumentView[] {
  return [...state.documents.values()].sort(byKeyThenLocale)
}

/**
 * The environment's json documents with the schema actually in force for each.
 *
 * The same bounded scan `SchemaValidationService` uses for both the counts and
 * the validate action, and bounded for the same reason: an inherited binding
 * lives in another document's body, so it cannot be a query.
 */
function scan(): DocumentView[] {
  return rowsInKeyOrder()
    .filter((document) => document.type === 'json')
    .slice(0, MAX_SCANNED)
    .map(viewOf)
}

/** How many documents each schema is in force for, over that scan. */
function countBySchema(): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { effectiveSchema } of scan()) {
    if (effectiveSchema === null) continue
    counts.set(effectiveSchema, (counts.get(effectiveSchema) ?? 0) + 1)
  }
  return counts
}

/** The schema `_schemas/<name>` names, or `null` for any other key. */
function schemaNameOf(key: string): string | null {
  if (!key.startsWith(SCHEMAS_PREFIX)) return null
  const name = key.slice(SCHEMAS_PREFIX.length)
  return SCHEMA_NAME.test(name) ? name : null
}

/** Every schema this environment holds, in name order. */
function schemaNames(): string[] {
  const names: string[] = []
  for (const document of state.documents.values()) {
    // A schema exists in the default locale and nowhere else (§2.1).
    if (document.locale !== fx.project.defaultLocale) continue
    const name = schemaNameOf(document.key)
    if (name !== null) names.push(name)
  }
  return names.sort()
}

function schemaDocumentOf(name: string): DocumentView | undefined {
  return state.documents.get(documentId(SCHEMAS_PREFIX + name, fx.project.defaultLocale))
}

/**
 * The body a mode reads, or `null` when that mode has nothing to read.
 *
 * Wrapped rather than returned bare because `undefined` and `null` are both
 * bodies a document can honestly hold, and "there is no published version" has
 * to be distinguishable from "the published version is null".
 *
 * `published` reads the *version* the pointer names, which is why the history
 * is consulted at all: a schema edited since it was published must be checked
 * against what is live, not against the draft.
 */
function contentIn(
  document: DocumentView,
  mode: 'current' | 'published',
): { value: unknown } | null {
  if (mode === 'current') return { value: document.content }
  if (document.publishedVersion === null) return null
  const history = state.versions.get(documentId(document.key, document.locale)) ?? []
  const version = history.find((entry) => entry.number === document.publishedVersion)
  return version ? { value: version.content } : null
}

/**
 * How much of a preview value the API keeps (`PREVIEW_LIMIT`, §8.3).
 *
 * A copy of the constant rather than an import: the double may not reach into
 * the API's source tree, and a label cut to a different length here would make
 * a row look right in a test and wrong in the browser.
 */
const PREVIEW_LIMIT = 120

/** The root property a schema names as its preview, or `null` (§2.1). */
function previewFieldOf(schema: unknown): string | null {
  const keyword = rootOf(schema)['x-quillet']
  const preview = rootOf(keyword).preview
  return typeof preview === 'string' && preview !== '' ? preview : null
}

/** The label a saved body gives an instance, trimmed and cut, or `null`. */
function previewOf(content: unknown, field: string | null): string | null {
  if (field === null) return null
  const value = rootOf(content)[field]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  return trimmed.length > PREVIEW_LIMIT ? trimmed.slice(0, PREVIEW_LIMIT) : trimmed
}

/**
 * The label a save would derive, exactly as `documents.service` derives it:
 * from the body *as written* — never the merge a translation resolves to — and
 * from the schema in force at the moment of the write.
 */
function previewFor(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): string | null {
  const type = body.type ?? existing?.type ?? 'json'
  const schema = body.schema !== undefined ? body.schema : (existing?.schema ?? null)
  const { effectiveSchema } = schemaBindingOf({ key, locale, type, schema })
  if (effectiveSchema === null) return null
  const rules = schemaDocumentOf(effectiveSchema)
  return rules ? previewOf(body.content, previewFieldOf(rules.content)) : null
}

/** A value as a plain object, so a reader can index it without narrowing twice. */
function rootOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** A schema body's root `title`, or `null` — never an inner one (§2.1). */
function rootTitleOf(schema: unknown): string | null {
  const title = rootOf(schema).title
  return typeof title === 'string' && title !== '' ? title : null
}

/** How many fields the component declares at its root. */
function fieldCountOf(schema: unknown): number {
  return Object.keys(rootOf(rootOf(schema).properties)).length
}

/** Whether the component says it has exactly one instance (§6.6). */
function isSingletonSchema(schema: unknown): boolean {
  return rootOf(rootOf(schema)['x-quillet']).singleton === true
}

/**
 * Whether the component describes a page rather than a piece of one
 * (`x-quillet.ts:226`) — read the same way `isSingletonSchema` reads its own
 * flag, and computed here for the same reason: a `SchemaSummary` this double
 * hands out has to be a real answer, or every msw-backed test of a plan that
 * reads it sees "nothing is a page" regardless of what a schema says.
 */
function isPageSchema(schema: unknown): boolean {
  return rootOf(rootOf(schema)['x-quillet']).page === true
}

/**
 * The components a schema reaches by *bare* `$ref`, direct only and sorted.
 *
 * Bare, because that is what names another component: a pointer `$ref` is a
 * shape the API refuses outright, so anything with a `#` in it is not an edge.
 */
function embedsOf(schema: unknown): string[] {
  const names = new Set<string>()
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node === null || typeof node !== 'object') return
    for (const [keyword, value] of Object.entries(node as Record<string, unknown>)) {
      if (keyword === '$ref' && typeof value === 'string' && !value.includes('#')) {
        names.add(value)
      } else {
        walk(value)
      }
    }
  }
  walk(schema)
  return [...names].sort()
}

/**
 * One body against one schema: `required`, then `additionalProperties: false`,
 * then the `type` of each top-level property the body actually carries.
 *
 * Keyed and worded as `fieldOf`/`humanise` do it in
 * `apps/api/src/schemas/humanise.ts`, because the field key is the contract a
 * form places a message by.
 */
function checkAgainst(schema: unknown, content: unknown): Record<string, string> {
  const fields: Record<string, string> = {}
  const rules = (typeof schema === 'object' && schema !== null ? schema : {}) as {
    type?: unknown
    required?: unknown
    properties?: unknown
    additionalProperties?: unknown
  }

  if (typeof content !== 'object' || content === null || Array.isArray(content)) {
    if (rules.type === 'object') fields.content = 'Must be an object.'
    return fields
  }
  const body = content as Record<string, unknown>

  for (const name of Array.isArray(rules.required) ? rules.required : []) {
    if (typeof name === 'string' && !(name in body)) {
      fields[`content.${name}`] = `Missing \`${name}\`.`
    }
  }

  const properties = (
    typeof rules.properties === 'object' && rules.properties !== null ? rules.properties : {}
  ) as Record<string, { type?: unknown }>

  // A schema that closes itself refuses what it did not name. Filed under the
  // offending field rather than under its parent, which is what `fieldOf` does
  // with `additionalProperties` so that a form has somewhere to put it.
  if (rules.additionalProperties === false) {
    for (const name of Object.keys(body)) {
      if (Object.keys(fields).length >= MAX_FIELDS) break
      if (name in properties || `content.${name}` in fields) continue
      fields[`content.${name}`] = `Unknown field \`${name}\`.`
    }
  }

  for (const [name, property] of Object.entries(properties)) {
    if (Object.keys(fields).length >= MAX_FIELDS) break
    const value = body[name]
    if (value === undefined || `content.${name}` in fields) continue
    const type = typeof property?.type === 'string' ? property.type : null
    if (type !== null && !isOfType(value, type)) {
      fields[`content.${name}`] = `Must be ${article(type)}.`
      continue
    }
    // The three shapes whose rules live somewhere other than this node: a
    // block list decides which component each item is under (§4.2), an
    // embedded component's body is measured against that component's own rules
    // (§4.1), and a link is checked after the shape, where the API checks it
    // (§8.4). Everything else nested still reports nothing, as the note at the
    // top of this section says.
    Object.assign(fields, checkProperty(property, value, name))
  }
  return fields
}

/**
 * The two widget rules ajv cannot state, on the top-level properties: a
 * template's text holds exactly its placeholders, measured on the body a
 * reader gets (`merged`), and a plural holds exactly its locale's forms, each
 * of them text holding exactly the placeholders, measured on the row as
 * written (`stored`) — the API's `validateTemplates` and `validatePlurals`,
 * in their own sentences. Nested fields report nothing, as everywhere here.
 */
function checkWidgets(
  schema: unknown,
  merged: unknown,
  stored: unknown,
  locale: string,
): Record<string, string> {
  const fields: Record<string, string> = {}
  const properties = rootOf(rootOf(schema).properties)
  for (const [name, property] of Object.entries(properties)) {
    const x = rootOf(rootOf(property)['x-quillet'])
    const declared = Array.isArray(x.placeholders) ? x.placeholders.map(String) : []
    if (x.widget === 'template') {
      const text = rootOf(merged)[name]
      const problem = typeof text === 'string' ? placeholderProblem(text, declared) : null
      if (problem !== null) fields[`content.${name}`] = problem
    }
    if (x.widget === 'plural') {
      const value = rootOf(stored)[name]
      if (!isPlainObject(value)) continue
      const forms = pluralCategories(locale)
      const keys = Object.keys(value)
      if (keys.length !== forms.length || !forms.every((form) => Object.hasOwn(value, form))) {
        fields[`content.${name}`] = pluralFormsDiffer(locale, forms)
        continue
      }
      for (const form of forms) {
        const text = value[form]
        const problem =
          typeof text !== 'string' || text === ''
            ? PLURAL_FORM_IS_TEXT
            : placeholderProblem(text, declared)
        if (problem !== null) fields[`content.${name}.${form}`] = problem
      }
    }
  }
  return fields
}

/**
 * What a property whose rules are not on this node refuses, by full path.
 *
 * Returned rather than mutated in, so a caller can see exactly which paths one
 * property contributed — which is what lets the block branch below file a
 * message under `content.sections.0` rather than under `content.sections`.
 */
function checkProperty(property: unknown, value: unknown, path: string): Record<string, string> {
  const rules = rootOf(property)
  const x = rootOf(rules['x-quillet'])

  if (x.widget === 'link') return checkLink(value, path)

  if (typeof rules.$ref === 'string') {
    const target = schemaDocumentOf(rules.$ref)
    return target ? beneath(checkAgainst(target.content, value), path) : {}
  }

  const items = rootOf(rules.items)
  if (rules.type === 'array' && Array.isArray(items.oneOf) && Array.isArray(value)) {
    return checkBlocks(items.oneOf, value, path)
  }
  return {}
}

/**
 * A block list: which component each item is, and whether it holds up under it.
 *
 * `_component` is what makes the `oneOf` decidable — two components of the same
 * shape are told apart by nothing else — so an item that names none of the
 * allowed ones is refused at its own index. An item that leaves it out is
 * accepted only where exactly one of them takes it: more than one and the
 * answer would be a guess, none and it is a body no component describes.
 */
function checkBlocks(oneOf: unknown[], items: unknown[], path: string): Record<string, string> {
  const allowed = oneOf.flatMap((entry) =>
    isPlainObject(entry) && typeof entry.$ref === 'string' ? [entry.$ref] : [],
  )
  const sentence = `Must be one of: ${allowed.join(', ')} — say which with \`_component\`.`
  const fields: Record<string, string> = {}
  items.forEach((item, index) => {
    const at = `${path}.${index}`
    if (!isPlainObject(item)) {
      fields[`content.${at}`] = 'Must be an object.'
      return
    }
    const named = item._component
    if (typeof named === 'string') {
      if (!allowed.includes(named)) {
        fields[`content.${at}`] = sentence
        return
      }
      const target = schemaDocumentOf(named)
      if (target)
        Object.assign(fields, beneath(checkAgainst(target.content, withoutComponent(item)), at))
      return
    }
    const fits = allowed.filter((name) => {
      const target = schemaDocumentOf(name)
      return target ? Object.keys(checkAgainst(target.content, item)).length === 0 : false
    })
    if (fits.length !== 1) fields[`content.${at}`] = sentence
  })
  return fields
}

/** The block's own body: the discriminant is the list's, not the component's. */
function withoutComponent(item: Record<string, unknown>): Record<string, unknown> {
  const body = { ...item }
  delete body._component
  return body
}

/** A link holds `{ label?, href }` or `{ label?, ref }`, exactly one (§8.4). */
function checkLink(value: unknown, path: string): Record<string, string> {
  if (!isPlainObject(value)) return {}
  const hasHref = typeof value.href === 'string'
  const hasRef = typeof value.ref === 'string'
  if (hasHref === hasRef) return { [`content.${path}`]: LINK_NEEDS_ONE }
  if (hasHref && !LINK_SCHEMES.some((scheme) => String(value.href).startsWith(scheme))) {
    return { [`content.${path}`]: LINK_SCHEME }
  }
  return {}
}

/** The same messages, re-filed under the path the value actually sits at. */
function beneath(fields: Record<string, string>, path: string): Record<string, string> {
  const moved: Record<string, string> = {}
  for (const [field, message] of Object.entries(fields)) {
    moved[field === 'content' ? `content.${path}` : `content.${path}.${field.slice(8)}`] = message
  }
  return moved
}

// ── the component rules (§4.2, §5, §6.6, §8.2, §8.4, §8.5) ──────────────────

/** The body of the component in force for a write, or `null` for none. */
function rulesFor(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): unknown {
  const type = body.type ?? existing?.type ?? 'json'
  const schema = body.schema !== undefined ? body.schema : (existing?.schema ?? null)
  const { effectiveSchema } = schemaBindingOf({ key, locale, type, schema })
  if (effectiveSchema === null) return null
  return schemaDocumentOf(effectiveSchema)?.content ?? null
}

/**
 * Why a singleton's rules refuse this write, or `null`.
 *
 * Three refusals, all of them about *where* the instance is rather than about
 * the body: exactly one instance, at the reserved key, bound by that key.
 * Answered before anything about the body, as the API answers them — a second
 * instance is refused whether or not its content would have validated.
 */
function refuseSingleton(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): Record<string, string> | null {
  const named = singletonNameOf(key)
  if (named !== null) {
    // The key is the binding, flag or no flag, so a `schema` on it can only
    // disagree with it.
    if (body.schema !== undefined) return { schema: SINGLETON_IS_BOUND }
    const component = schemaDocumentOf(named)
    if (!component || !isSingletonSchema(component.content)) {
      return { key: `\`${key}\` needs a singleton component called \`${named}\`.` }
    }
    return null
  }
  const type = body.type ?? existing?.type ?? 'json'
  const schema = body.schema !== undefined ? body.schema : (existing?.schema ?? null)
  const { effectiveSchema, schemaSource } = schemaBindingOf({ key, locale, type, schema })
  if (effectiveSchema === null) return null
  const component = schemaDocumentOf(effectiveSchema)
  if (!component || !isSingletonSchema(component.content)) return null
  const sentence = `\`${effectiveSchema}\` is a singleton; its one instance is \`${SINGLETONS_PREFIX}${effectiveSchema}\`.`
  // On the field the caller can actually change. A binding inherited from a
  // folder has no `schema` in this request to point at, so the sentence lands
  // on the body it would have measured.
  return schemaSource === 'document' ? { schema: sentence } : { content: sentence }
}

/**
 * The shared paths a translation is not allowed to carry (§5).
 *
 * Refused at the path rather than dropped, so a push never silently loses what
 * a file says. Only outside the default locale: that is where the value lives.
 */
function refuseShared(
  key: string,
  locale: string,
  body: PutBody,
  existing: DocumentView | undefined,
): Record<string, string> | null {
  if (locale === fx.project.defaultLocale) return null
  const rules = rulesFor(key, locale, body, existing)
  if (rules === null) return null
  const fields: Record<string, string> = {}
  for (const path of sharedPathsOf(rules, schemaClosure())) {
    if (valueAt(body.content, path) === undefined) continue
    fields[`content.${path}`] =
      `This field is shared across locales; edit it in \`${fx.project.defaultLocale}\`.`
  }
  return Object.keys(fields).length === 0 ? null : fields
}

/**
 * Why the API refuses a lake body's paths, keyed `content.<path>`, or `null`.
 *
 * Written against the API's `lakeShapeErrors` rather than the dashboard's
 * `pathProblems`, so the double cannot agree with the browser by construction.
 * Per entry the first failing check wins, in the API's order: a bad segment,
 * a `__proto__` segment, too deep, too long, then inside a copy — judged among
 * the names that pass the grammar, naming the nearest enclosing one. The value
 * of an entry is not looked at; only the paths are this double's to refuse.
 * The first `MAX_FIELDS` refusals in body order, as the API caps them.
 */
function lakeRefusal(content: unknown): Record<string, string> | null {
  if (!isPlainObject(content)) return null
  const names = Object.keys(content)
  const grammarOf = (name: string): string | null => {
    const segments = name.split('.')
    if (!segments.every((segment) => /^[A-Za-z0-9_-]+$/.test(segment))) return BAD_LAKE_PATH
    if (segments.includes('__proto__')) return RESERVED_PATH_SEGMENT
    if (segments.length > 8) return LAKE_PATH_TOO_DEEP
    if (name.length > 256) return LAKE_PATH_TOO_LONG
    return null
  }
  const paths = new Set(names.filter((name) => grammarOf(name) === null))
  // Collected as entries, not assigned, so no name is written through the prototype.
  const errors: [string, string][] = []
  for (const name of names) {
    if (errors.length >= MAX_FIELDS) break
    const grammar = grammarOf(name)
    if (grammar !== null) {
      errors.push([`content.${name}`, grammar])
      continue
    }
    const segments = name.split('.')
    for (let depth = segments.length - 1; depth > 0; depth--) {
      const prefix = segments.slice(0, depth).join('.')
      if (paths.has(prefix)) {
        errors.push([`content.${name}`, lakePathInsideCopy(name, prefix)])
        break
      }
    }
  }
  return errors.length > 0 ? Object.fromEntries(errors) : null
}

/** Every schema body this environment holds, by name — a walk's closure. */
function schemaClosure(): Record<string, unknown> {
  const closure: Record<string, unknown> = {}
  for (const name of schemaNames()) closure[name] = schemaDocumentOf(name)?.content
  return closure
}

/** The value at a dotted path in a body, or `undefined`. */
function valueAt(content: unknown, path: string): unknown {
  let node: unknown = content
  for (const segment of path.split('.')) {
    if (!isPlainObject(node)) return undefined
    node = node[segment]
  }
  return node
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The body with every rich text field sanitised, exactly as a save stores it.
 *
 * Before validation and before the hash, so the answer carries what was stored
 * and a pull after a push converges. Idempotent by construction: the output
 * holds only tags from the allow-list, so passing it through again changes
 * nothing.
 */
function sanitiseRichtext(rules: unknown, content: unknown): unknown {
  const paths = richtextPathsOf(rules)
  if (paths.length === 0 || !isPlainObject(content)) return content
  const body = { ...content }
  for (const path of paths) {
    const value = body[path]
    if (typeof value === 'string') body[path] = sanitiseHtml(value)
  }
  return body
}

/** The root properties a component marks `widget: richtext`. */
function richtextPathsOf(rules: unknown): string[] {
  const properties = rootOf(rootOf(rules).properties)
  return Object.entries(properties)
    .filter(([, property]) => rootOf(rootOf(property)['x-quillet']).widget === 'richtext')
    .map(([name]) => name)
}

/** §8.2's allow-list, spelled as the API spells it. */
const RICHTEXT_TAGS = new Set([
  'p',
  'br',
  'strong',
  'em',
  'u',
  's',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
])

/** The tags whose *text* goes with them rather than being kept. */
const RICHTEXT_DROPPED_WHOLE = new Set(['script', 'style'])

/**
 * The allow-list of §8.2, applied by one pass over the string.
 *
 * A tag on the list keeps its name and, for a link, `href` and `title`; every
 * other tag is dropped and its text kept, which is what makes the result HTML
 * a reader still recognises rather than an empty box. `script` and `style` go
 * whole, because their text is not text.
 */
function sanitiseHtml(html: string): string {
  let out = ''
  let at = 0
  let skipUntil: string | null = null
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open === -1) {
      if (skipUntil === null) out += html.slice(at)
      break
    }
    if (skipUntil === null) out += html.slice(at, open)
    const close = html.indexOf('>', open)
    if (close === -1) break
    const raw = html.slice(open + 1, close).trim()
    const closing = raw.startsWith('/')
    const name = (closing ? raw.slice(1) : raw).split(/[\s/>]/)[0].toLowerCase()
    at = close + 1
    if (skipUntil !== null) {
      if (closing && name === skipUntil) skipUntil = null
      continue
    }
    if (RICHTEXT_DROPPED_WHOLE.has(name)) {
      if (!closing) skipUntil = name
      continue
    }
    if (!RICHTEXT_TAGS.has(name)) continue
    if (closing) {
      out += `</${name}>`
      continue
    }
    out += name === 'a' ? `<a${linkAttributes(raw)}>` : `<${name}>`
  }
  return out
}

/** `href` and `title` off an `<a>`, with the schemes §8.2 allows and no others. */
function linkAttributes(raw: string): string {
  let kept = ''
  for (const [, name, value] of raw.matchAll(/([a-zA-Z-]+)\s*=\s*"([^"]*)"/g)) {
    const attribute = name.toLowerCase()
    if (attribute === 'title') kept += ` title="${value}"`
    if (attribute === 'href' && LINK_SCHEMES.some((scheme) => value.startsWith(scheme))) {
      kept += ` href="${value}"`
    }
  }
  return kept
}

/**
 * The live things bound to a component, as a 409 names them (§8.5).
 *
 * Every route in one list, because the refusal is one question: a json document
 * the component is in force for — by its own row, by its key's default-locale
 * row, or by a folder's default — and every other component that embeds or
 * references it. Sorted by key then locale, first fifty.
 */
function componentReferrersOf(name: string): InUse['usedBy'] {
  const usedBy: InUse['usedBy'] = []
  for (const document of rowsInKeyOrder()) {
    if (usedBy.length >= MAX_USED_BY) break
    if (document.type !== 'json') continue
    if (document.key === SCHEMAS_PREFIX + name) continue
    if (document.key.startsWith(SCHEMAS_PREFIX)) {
      if (namesComponent(document.content, name)) {
        usedBy.push({ key: document.key, locale: document.locale })
      }
      continue
    }
    if (viewOf(document).effectiveSchema === name) {
      usedBy.push({ key: document.key, locale: document.locale })
    }
  }
  return usedBy
}

/** Whether a schema body embeds or references the component `name`. */
function namesComponent(schema: unknown, name: string): boolean {
  if (bareRefNames(schema).includes(name)) return true
  let found = false
  const walk = (node: unknown): void => {
    if (found) return
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (!isPlainObject(node)) return
    if (rootOf(node['x-quillet']).ref === name) found = true
    for (const value of Object.values(node)) walk(value)
  }
  walk(schema)
  return found
}

/** As many failing paths as one answer names, as the API caps it. */
const MAX_FIELDS = 50

function isOfType(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
    case 'boolean':
      return typeof value === type
    case 'number':
      return typeof value === 'number'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'array':
      return Array.isArray(value)
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    case 'null':
      return value === null
    // A type the double does not know is a type it does not refuse.
    default:
      return true
  }
}

/** "a string", "an object" — the article a reader would have used. */
function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`
}

/**
 * A reference in a body: `{ "$ref": "<key>" }` and nothing else (§4.1).
 *
 * The "nothing else" is the rule: an object carrying a `$ref` *and* a sibling
 * field is a body somebody wrote on purpose, and treating it as a reference
 * would replace their object with somebody else's document.
 */
function isReference(value: unknown): value is { $ref: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 1 && keys[0] === '$ref' && typeof (value as { $ref: unknown }).$ref === 'string'
  )
}

/**
 * The references one *document* contributes, which is not the same question as
 * what its body contains.
 *
 * A schema's body is full of `$ref`s and none of them is a content reference —
 * `assertReferences` collects nothing for a schema document, so that a `$ref`
 * to another schema cannot guard the deletion of whatever document happens to
 * share the name — and only a json body can hold one at all.
 */
function referencesIn(document: DocumentView): { path: string; key: string }[] {
  if (document.type !== 'json' || document.key.startsWith(SCHEMAS_PREFIX)) return []
  return collectReferences(document.content)
}

/**
 * The row as its live version holds it, for the questions that are about
 * readers rather than about the draft.
 *
 * A row whose draft *is* what is live answers with itself, which is the same
 * shortcut the API's own back-fill takes. Where the two have parted the stored
 * version is read, so a draft that dropped a reference its live version still
 * holds cannot hide the page that is serving it.
 */
function publishedBodyOf(document: DocumentView): DocumentView {
  if (document.publishedVersion === null || document.publishedVersion === document.version) {
    return document
  }
  const live = state.versions
    .get(documentId(document.key, document.locale))
    ?.find((version) => version.number === document.publishedVersion)
  return live && 'content' in live ? { ...document, content: live.content } : document
}

/** Every reference in a body, with the dotted path that reached it. */
function collectReferences(content: unknown): { path: string; key: string }[] {
  const found: { path: string; key: string }[] = []
  const walk = (node: unknown, path: string[]): void => {
    if (isReference(node)) {
      found.push({ path: path.join('.'), key: node.$ref })
      return
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, [...path, String(index)]))
      return
    }
    if (node === null || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
      walk(value, [...path, name])
    }
  }
  walk(content, [])
  return found
}

/** The live documents that point at `key`, once each, as a refusal names them. */
function referrersOf(key: string): InUse['usedBy'] {
  const usedBy: InUse['usedBy'] = []
  for (const document of rowsInKeyOrder()) {
    if (usedBy.length >= MAX_USED_BY) break
    const points = referencesIn(document).some((reference) => reference.key === key)
    if (points) usedBy.push({ key: document.key, locale: document.locale })
  }
  return usedBy
}

/** `faq-item` → `FaqItem`, as `typeNameOf` does it for the generated file. */
function typeNameOf(name: string): string {
  const pascal = name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return /^[0-9]/.test(pascal) ? `N${pascal}` : pascal
}

/** The `.d.ts` the environment's schemas generate. */
function typesFor(names: string[], project: string, env: string): string {
  const entries = names.map(
    (name) =>
      `  ${SCHEMA_NAME.test(name) && !name.includes('-') ? name : `'${name}'`}: ${typeNameOf(name)}`,
  )
  const sections = [
    `/** Generated by Quillet from project \`${project}\`, environment \`${env}\`. Do not edit. */`,
    'export type Ref<T> = { $ref: string } | T',
    ...names.map((name) => `export interface ${typeNameOf(name)} {\n  [field: string]: unknown\n}`),
    `export interface Schemas {\n${entries.join('\n')}\n}`,
  ]
  return `${sections.join('\n\n')}\n`
}

/**
 * Weak, and over the versions the file was generated from — so a schema saved
 * since changes it and a second read of an unchanged environment spends a 304.
 */
function typesEtag(names: string[], draft: boolean): string {
  const versions = names.map((name) => {
    const document = schemaDocumentOf(name)
    return `${name}:${draft ? document?.version : document?.publishedVersion}`
  })
  return `W/"${hash([draft, ...versions])}"`
}

/** Whether the client already holds this file: one of its tags, or `*`. */
function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false
  return header
    .split(',')
    .map((tag) => tag.trim())
    .some((tag) => tag === '*' || tag === etag)
}

// ── the asset double ────────────────────────────────────────────────────────
//
// The shape of §5, not the implementation. Deliberately smaller than the API,
// and a test that needs more belongs against it:
//  - the sniff knows PNG, JPEG, GIF, WebP, PDF, WOFF2, a renamed executable
//    (`MZ`) and the SVG opening-tag rule; anything else is "not recognised";
//  - dimensions are read for PNG and GIF only; JPEG and WebP report `null`;
//  - no megapixel bound, no `animated: true`, no name normalisation beyond
//    the basename, control characters, whitespace and the 200-character cap;
//  - a variant is never resized: `?w=` on the delivery route answers the
//    original's bytes under the variant's ETag;
//  - every referrer is in `main`: the double holds one map of documents.

/** One part of a multipart body: its field name, its filename, and its bytes. */
interface Part {
  name: string
  /** `null` for a plain text part — `alt` — rather than a file. */
  filename: string | null
  /** Backed by a plain `ArrayBuffer`, so a part can be a request's body. */
  bytes: Uint8Array<ArrayBuffer>
}

/**
 * The multipart body, split by hand rather than by `request.formData()`.
 *
 * undici's own parser asserts every part is a `USVString` or *its own* `File`,
 * and the one jsdom builds in a test is a different realm's — so the assertion
 * fails inside msw's handler lookup and the upload answers 500 before any of
 * §5.2 has run. Twelve lines here, over a body the tests write themselves, is
 * cheaper than teaching two realms about each other.
 *
 * Decoded as latin1 to find the boundaries: one character per byte, so an
 * index into the text is an index into the bytes and a part's body is sliced
 * out of the original array without ever being re-encoded. The headers are
 * decoded again as UTF-8, because a filename may not be ASCII.
 */
async function parseMultipart(request: Request): Promise<Part[]> {
  const found = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(request.headers.get('content-type') ?? '')
  if (!found) return []
  const marker = `--${(found[1] ?? found[2]).trim()}`
  const bytes = new Uint8Array(await request.arrayBuffer())
  const text = new TextDecoder('latin1').decode(bytes)
  const parts: Part[] = []
  let at = text.indexOf(marker)
  while (at !== -1) {
    const start = at + marker.length
    // `--` straight after the boundary is the closing one: nothing follows it.
    if (text.startsWith('--', start)) break
    const next = text.indexOf(marker, start)
    // The CRLF before the next boundary belongs to the boundary, not the body.
    const end = next === -1 ? text.length : next - 2
    const blank = text.indexOf('\r\n\r\n', start)
    if (blank === -1 || blank > end) break
    const headers = new TextDecoder().decode(bytes.slice(start, blank))
    const disposition = /name="([^"]*)"(?:;\s*filename="([^"]*)")?/i.exec(headers)
    if (disposition) {
      parts.push({
        name: disposition[1],
        filename: disposition[2] ?? null,
        bytes: bytes.slice(blank + 4, end),
      })
    }
    at = next
  }
  return parts
}

/** What the bytes are, whatever the part said — `null` for no signature at all. */
function sniff(bytes: Uint8Array): string | null {
  const at = (offset: number, ...expected: number[]) =>
    expected.every((byte, i) => bytes[offset + i] === byte)
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (at(0, 0x4d, 0x5a)) return 'application/x-msdownload'
  if (at(0, 0x77, 0x4f, 0x46, 0x32)) return 'font/woff2'
  // SVG has no magic number: after any BOM, XML declaration, comments and a
  // DOCTYPE, the text must open with an `<svg` element (§5.2).
  const text = new TextDecoder().decode(bytes.slice(0, 4100))
  const opening = text
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '')
    .trimStart()
  return opening.startsWith('<svg') ? 'image/svg+xml' : null
}

/** The conservative scanner of §7.5, over the whole decoded text. */
function svgIsUnsafe(text: string): boolean {
  return [
    /<script/i,
    /\son[a-z]+\s*=/i,
    /javascript:/i,
    /<foreignObject/i,
    /<!ENTITY/i,
    /\s(href|xlink:href)\s*=\s*["'](?!#|data:image\/)/i,
  ].some((rule) => rule.test(text))
}

/** PNG and GIF carry their size in a fixed place; anything else is unmeasured here. */
function dimensionsOf(
  mime: string,
  bytes: Uint8Array,
): { width: number | null; height: number | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (mime === 'image/png' && bytes.length >= 24) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (mime === 'image/gif' && bytes.length >= 10) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }
  return { width: null, height: null }
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

/**
 * The extension a nameless upload is named with, as `asset-name.ts` writes it.
 *
 * Copied rather than derived from the type, because the type is not where the
 * spelling lives: `image/jpeg` is written `.jpg` and `audio/mpeg` is written
 * `.mp3`, and a double that split the type on `/` would agree with the API on
 * every other entry and disagree on those two. A type with no entry gets no
 * extension at all, as the API's table does.
 */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'font/woff2': '.woff2',
}

/** §3.1's normalisation: NFC, basename, no control characters, collapsed whitespace, 200 chars. */
function normaliseName(raw: string, mime: string): string {
  const base = raw.normalize('NFC').split(/[/\\]/).pop() ?? ''
  const cleaned = base
    // `\p{Cc}` as `normalisedNameOrNull` spells it, so the two agree on what
    // survives rather than on two hand-written ranges.
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
  return cleaned || `upload${EXTENSIONS[mime] ?? ''}`
}

/** `createdAt|id`, base64url — opaque on the wire, as the API's cursors are. */
function encodeAssetCursor(asset: AssetView): string {
  return btoa(`${asset.createdAt}|${asset.id}`)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/** `null` for no cursor, `undefined` for one this API never issued. */
function decodeAssetCursor(
  raw: string | null,
): { createdAt: string; id: string } | null | undefined {
  if (raw === null || raw === '') return null
  try {
    const [createdAt, id] = atob(raw.replace(/-/g, '+').replace(/_/g, '/')).split('|')
    return createdAt && id && ASSET_ID.test(id) ? { createdAt, id } : undefined
  } catch {
    return undefined
  }
}

function matchesMime(mime: string, filters: string[]): boolean {
  if (filters.length === 0) return true
  return filters.some((f) => (f.endsWith('/*') ? mime.startsWith(f.slice(0, -1)) : mime === f))
}

/** Newest first, then id descending — the listing's keyset. */
function assetsNewestFirst(): StoredAsset[] {
  return [...state.assets].sort((a, b) =>
    a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? 1 : -1) : a.id < b.id ? 1 : -1,
  )
}

/** The row as the API serves it: everything but the bytes it is stored with. */
function viewOfAsset(asset: StoredAsset): AssetView {
  const view: Omit<StoredAsset, 'bytes'> & { bytes?: Uint8Array<ArrayBuffer> } = { ...asset }
  delete view.bytes
  return view
}

/** Every `{ "$asset": id }` in a body with its dotted path — `collectReferences` for files. */
/** The keys a use of a file may carry beside `$asset` (the API's `USE_KEYS`). */
const USE_KEYS = new Set(['alt', 'caption', 'decorative'])

function collectAssets(content: unknown): { path: string; id: string }[] {
  const found: { path: string; id: string }[] = []
  const walk = (node: unknown, path: string[]): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, [...path, String(index)]))
      return
    }
    if (node === null || typeof node !== 'object') return
    const keys = Object.keys(node)
    const value = (node as { $asset?: unknown }).$asset
    // `$asset` plus, optionally, what this use says about the file — and
    // nothing else, which is the API's own rule in `isAssetReference`. A
    // pointer carrying a description is still a use, so the double's used-by
    // answers and delete guard see what the real one sees.
    if (typeof value === 'string' && keys.every((key) => key === '$asset' || USE_KEYS.has(key))) {
      found.push({ path: path.join('.'), id: value })
      return
    }
    for (const [name, child] of Object.entries(node)) walk(child, [...path, name])
  }
  walk(content, [])
  return found
}

/** Where an asset is used: every json document but a schema, in `main`. */
function assetUses(id: string): AssetReferences['usedBy'] {
  const uses: AssetReferences['usedBy'] = []
  for (const document of rowsInKeyOrder()) {
    if (document.type !== 'json' || document.key.startsWith(SCHEMAS_PREFIX)) continue
    for (const found of collectAssets(document.content)) {
      if (found.id !== id || uses.length >= MAX_REFERENCES) continue
      uses.push({ env: 'main', key: document.key, locale: document.locale, path: found.path })
    }
  }
  return uses
}

function findAsset(id: unknown): StoredAsset | undefined {
  return state.assets.find((row) => row.id === String(id))
}

function findFolder(id: unknown): FolderView | undefined {
  return state.folders.find((row) => row.id === String(id))
}

/**
 * The fields of a folder body the API has no place for.
 *
 * `createFolderSchema` and `patchFolderSchema` are both `z.strictObject`, so
 * an unknown key is refused at the controller before any rule of the service
 * runs — one message per offending key, under the key it is about, exactly as
 * `zodToFields` splits the single `unrecognized_keys` issue zod raises.
 */
function unknownFolderFields(body: unknown): Record<string, string> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return {}
  const fields: Record<string, string> = {}
  for (const key of Object.keys(body)) {
    if (key !== 'name' && key !== 'parentId') fields[key] = UNKNOWN_FIELD
  }
  return fields
}

/**
 * The one place a raw folder name is cleaned and judged, mirroring
 * `checkFolderName` in `assets/folders/folder-name.ts`: a slash refuses
 * outright, then NFC-normalise, strip control characters, collapse
 * whitespace and trim, then refuse an empty or an over-long result — in that
 * order, so a slash is never reported as anything else.
 */
function checkFolderName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; problem: string } {
  if (typeof raw !== 'string') return { ok: false, problem: FOLDER_NAME_REQUIRED }
  if (raw.includes('/') || raw.includes('\\')) return { ok: false, problem: FOLDER_NAME_HAS_SLASH }
  const cleaned = raw
    .normalize('NFC')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') return { ok: false, problem: FOLDER_NAME_REQUIRED }
  if (cleaned.length > MAX_FOLDER_NAME_LENGTH) {
    return { ok: false, problem: `Use at most ${MAX_FOLDER_NAME_LENGTH} characters.` }
  }
  return { ok: true, name: cleaned }
}

/** How deep a folder sits, root-level being 1 — mirrors `tree.ts`'s `depthOf`. */
function folderDepthOf(id: string): number {
  let depth = 1
  let at = findFolder(id)?.parentId ?? null
  let steps = 0
  while (at !== null && steps <= MAX_FOLDER_DEPTH + 1) {
    depth += 1
    at = findFolder(at)?.parentId ?? null
    steps += 1
  }
  return depth
}

/** Every folder above this one, nearest first — mirrors `tree.ts`'s `ancestorsOf`. */
function folderAncestorsOf(id: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  let at = findFolder(id)?.parentId ?? null
  while (at !== null && !seen.has(at)) {
    found.push(at)
    seen.add(at)
    at = findFolder(at)?.parentId ?? null
  }
  return found
}

/** How tall the subtree under a folder is, a leaf being 1 — mirrors `tree.ts`'s `heightOf`. */
function folderHeightOf(id: string, depth = 1): number {
  if (depth > MAX_FOLDER_DEPTH + 1) return depth
  const children = state.folders.filter((f) => f.parentId === id)
  if (children.length === 0) return 1
  return 1 + Math.max(...children.map((child) => folderHeightOf(child.id, depth + 1)))
}

// ── the webhook double ──────────────────────────────────────────────────────
//
// The shape of §9, not the implementation. Deliberately smaller than the API,
// and a test that needs more belongs against it:
//  - no signing, no worker and no real request: a test event is answered
//    `delivered` for a URL whose path contains `ok` and `failed` for one
//    containing `down` (§10.8), and nothing else ever moves a row;
//  - the egress guard is the address rule only — `https:` (or `http:`, refused
//    as production refuses it), no userinfo, 2048 characters, and a literal in
//    10/8, 127/8, 192.168/16 or the name `localhost` as the private class;
//  - `limit` is ignored and the page is two, so three seeded rows leave a
//    `nextCursor` without a test having to write fifty-one;
//  - the rate cap is one counter for the whole double rather than one per
//    subscription.

const webhookOf = (id: string) => state.webhooks.find((row) => row.id === id)

/**
 * The listing's view of a delivery: §9.1's `DeliveryView`, and none of the
 * rest. Built and stripped, the way `withoutSecret` is, rather than
 * destructured: three names bound only to be discarded are three unused
 * variables, and the lint rule is right about them.
 */
function toDeliveryView(row: DeliveryDetailView): DeliveryView {
  const view: DeliveryView & Partial<Pick<DeliveryDetailView, 'payload' | 'log' | 'response'>> = {
    ...row,
  }
  delete view.payload
  delete view.log
  delete view.response
  return view
}

/** §7.2's address rule, as much of it as a string can answer. */
function badWebhookUrl(raw: string): string | null {
  const value = raw.trim()
  if (value === '') return 'Enter a URL.'
  if (value.length > MAX_WEBHOOK_URL) return `Use at most ${MAX_WEBHOOK_URL} characters.`
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'Use an https:// URL.'
  }
  if (url.protocol !== 'https:') return 'Use an https:// URL.'
  if (url.username !== '' || url.password !== '') {
    return 'Do not put a username or password in the URL.'
  }
  const host = url.hostname.toLowerCase()
  const isPrivate =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host)
  return isPrivate ? PRIVATE_ADDRESS : null
}

/**
 * §9.2's body rules for both `POST` and `PATCH`.
 *
 * `partial` is what tells them apart: on a `PATCH` a field that is absent is
 * not a field that is empty, and only what was sent is judged.
 */
function webhookProblems(body: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, string> = {}
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key)
  const known = new Set(['name', 'url', 'events', 'envs', 'active'])
  for (const key of Object.keys(body)) {
    if (!known.has(key)) fields[key] = UNKNOWN_FIELD
  }

  if (!partial || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name === '') fields.name = 'Enter a name.'
    else if (name.length > 64) fields.name = 'Use at most 64 characters.'
  }
  if (!partial || has('url')) {
    const problem = badWebhookUrl(typeof body.url === 'string' ? body.url : '')
    if (problem) fields.url = problem
  }
  if (!partial || has('events')) {
    const events = Array.isArray(body.events) ? (body.events as string[]) : []
    const catalogue = SUBSCRIBABLE_EVENTS.map((event) => event.value)
    if (events.length === 0) fields.events = 'Choose at least one event.'
    else if (new Set(events).size !== events.length) fields.events = 'List each event only once.'
    else {
      const off = events.findIndex((event) => !catalogue.includes(event as SubscribableEvent))
      if (off !== -1) fields[`events.${off}`] = `Choose from: ${catalogue.join(', ')}.`
    }
  }
  if (has('envs') && body.envs !== null) {
    const envs = Array.isArray(body.envs) ? (body.envs as string[]) : []
    if (envs.length === 0) fields.envs = CHOOSE_AN_ENVIRONMENT
    else if (new Set(envs).size !== envs.length) fields.envs = 'List each environment only once.'
    else {
      const off = envs.findIndex(
        (env) => !state.environments.some((environment) => environment.key === env),
      )
      if (off !== -1) fields[`envs.${off}`] = ENVIRONMENT_NOT_IN_PROJECT
    }
  }
  if (has('active') && typeof body.active !== 'boolean') fields.active = 'Use true or false.'

  return fields
}

let secretCounter = 0
const mintWebhookSecret = () => `whsec_double${secretCounter++}`
