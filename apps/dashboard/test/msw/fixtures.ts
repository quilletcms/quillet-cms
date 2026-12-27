import type { components, operations, paths } from '@/api/schema'

type Schemas = components['schemas']

export type UserView = Schemas['UserView']
export type AboutView = Schemas['AboutView']
export type ProjectView = Schemas['ProjectView']
export type EnvironmentView = Schemas['EnvironmentView']
export type LocaleView = Schemas['LocaleView']
export type DocumentView = Schemas['DocumentView']
export type DocumentPage = Schemas['DocumentPage']
export type VersionView = Schemas['VersionView']
export type VersionPage = Schemas['VersionPage']
export type KeyView = Schemas['KeyView']
export type MintedKeyView = Schemas['MintedKeyView']
export type PersonalTokenView = Schemas['PersonalTokenView']
export type MintedPersonalTokenView = Schemas['MintedPersonalTokenView']
export type MemberView = Schemas['MemberView']
export type PublishResponse = Schemas['PublishResponse']
export type PublishResult = Schemas['PublishResult']
export type SchemasView = Schemas['SchemasView']
export type SchemaSummary = Schemas['SchemaSummary']
export type ValidateResponse = Schemas['ValidateResponse']
export type ValidateResult = Schemas['ValidateResult']
export type ReferencesView = Schemas['ReferencesView']
export type PublishImpactView = Schemas['PublishImpactView']
export type TranslationsView = Schemas['TranslationsView']
export type TranslationStatus = Schemas['TranslationStatus']
export type WorkQueueItem = Schemas['WorkQueueItem']
export type WorkQueuePage = Schemas['WorkQueuePage']
export type ReferenceUse = Schemas['ReferenceUse']
export type InUse = Schemas['InUse']
export type FolderView = Schemas['FolderView']
export type AssetView = Schemas['AssetView']
export type AssetPage =
  paths['/api/v1/projects/{project}/assets']['get']['responses'][200]['content']['application/json']
export type AssetReferences =
  paths['/api/v1/projects/{project}/assets/{id}/references']['get']['responses'][200]['content']['application/json']
export type WebhookView = Schemas['WebhookView']
export type CreatedWebhookView = Schemas['CreatedWebhookView']
export type DeliveryView = Schemas['DeliveryView']
export type DeliveryDetailView = Schemas['DeliveryDetailView']
export type CompareItem = Schemas['CompareItem']
export type CompareResponse = Schemas['CompareResponse']
export type PromoteResponse = Schemas['PromoteResponse']
export type PromoteResult = Schemas['PromoteResult']
export type PromotionPage = Schemas['PromotionPage']
export type PromotionSummaryView = Schemas['PromotionSummaryView']
export type PromotionView = Schemas['PromotionView']
export type AuthorizeRequestView = Schemas['AuthorizeRequestView']
export type AuthorizeRedirectView = Schemas['AuthorizeRedirectView']
/** The lake fields route's answer, read off the path as the dashboard's hook reads it. */
export type LakeFieldsView =
  paths['/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields']['get']['responses'][200]['content']['application/json']
export type ApproveBody = operations['oauth.approve']['requestBody']['content']['application/json']
export type AccessView = Schemas['AccessView']
export type AccessGroupView = Schemas['AccessGroupView']
export type AccessLimitView = Schemas['AccessLimitView']

/**
 * What the double keeps per asset: the view, and the bytes it serves.
 *
 * `Uint8Array<ArrayBuffer>` rather than the default `ArrayBufferLike`, because
 * these bytes are handed to a `Response` as a body and a view that might be
 * over shared memory is not a `BufferSource`.
 */
export interface StoredAsset extends AssetView {
  bytes: Uint8Array<ArrayBuffer>
}

/** A 1x1 transparent PNG, 67 bytes - the smallest real image `sharp` accepts. */
export const pngBytes = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

/** A 2x2 PNG: different bytes, so a second upload is not a dedup of the first. */
export const pngBytes2x2 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9Qz8DAwMAAAA0EAgF3O8QAAAAASUVORK5CYII=',
  ),
  (c) => c.charCodeAt(0),
)

/** The smallest PDF that is a PDF: a header, one empty page, a trailer. */
export const pdfBytes = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
)

/**
 * A stable, seed-derived id of a given length over a given alphabet.
 *
 * The ids the API mints differ only in those two things — base32 and 26 for an
 * asset, hex and 24 for a folder — so they are one function here rather than
 * two copies of the same arithmetic that could drift apart. Same value for the
 * same seed on every run, which is what lets a test name a seeded row by id.
 */
function idFromSeed(seed: number, alphabet: string, length: number): string {
  let out = ''
  let n = (seed * 2654435761) >>> 0
  for (let i = 0; i < length; i++) {
    out += alphabet[(n + i * 7) % alphabet.length]
    n = (Math.floor(n / 3) + i * 31) >>> 0
  }
  return out
}

/** An asset id as the API mints one: 26 characters of lower-case base32, from a seed. */
export function assetId(seed: number): string {
  return idFromSeed(seed, 'abcdefghijklmnopqrstuvwxyz234567', 26)
}

/** The counter `storedAsset` mints ids and hashes from; reset with the fixtures. */
let nextAsset = 100
export function resetAssetCounter(): void {
  nextAsset = 100
}

/**
 * A folder id as the API mints one: 24 characters of lower-case hex, from a
 * seed. Not exported, unlike `assetId`: `folderView` below is the only place
 * a folder id is minted, and a test that wants one holds the folder.
 */
function folderId(seed: number): string {
  return idFromSeed(seed, '0123456789abcdef', 24)
}

/** The counter `folderView` mints ids from; reset with the fixtures. */
let nextFolder = 100
export function resetFolderCounter(): void {
  nextFolder = 100
}

let webhookCounter = 0
let deliveryCounter = 0

/**
 * An ObjectId-shaped id, stable per seed so an assertion can name one.
 *
 * A seed given by hand moves the counter past itself, so the next id minted
 * without one is still fresh: the seeded world names its rows by seed, and a
 * handler that then minted `webhookId()` would otherwise hand out an id the
 * state already holds.
 */
export function webhookId(seed = webhookCounter): string {
  webhookCounter = Math.max(webhookCounter, seed + 1)
  return `66f1${String(seed).padStart(20, '0')}`
}

/**
 * A ULID-shaped id that sorts by creation, because the API's does (§3.2) and
 * the deliveries listing is a keyset on it, descending. A given seed moves the
 * counter on, for the reason `webhookId` does it.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function deliveryId(seed = deliveryCounter): string {
  deliveryCounter = Math.max(deliveryCounter, seed + 1)
  let tail = ''
  let n = seed
  for (let i = 0; i < 6; i++) {
    tail = CROCKFORD[n % 32] + tail
    n = Math.floor(n / 32)
  }
  return `01J7QZ3M8T5V9X2K4N6P${tail}`
}

export function resetWebhookCounters(): void {
  webhookCounter = 0
  deliveryCounter = 0
}

/**
 * The §4.3 verification snippet, as the API serves it on every webhook view.
 *
 * A fixture rather than an import: the real string lives in
 * `apps/api/src/webhooks/verify-snippet.ts` and reaches the dashboard only on
 * the wire, which is the whole point of the arrangement (§4.3) — the screen
 * shows the one the server tested. This copy exists so a test can assert that
 * what the screen shows *is the view's*.
 *
 * Three files in this repository hold this code, and each has a reason to:
 *
 * - `apps/api/src/webhooks/verify-snippet.ts` — the original, the string the
 *   API serves and the function `apps/api/test/signature.spec.ts` runs against
 *   a real signature.
 * - this fixture — what the double answers with, so a dashboard test can say
 *   the `<pre>` holds the *view's* string rather than one of its own.
 * - `apps/dashboard/e2e/helpers.ts` — the same algorithm written out as a
 *   consumer would, which the browser suite runs against a header the real API
 *   sent (§16.1).
 *
 * Changing the snippet means changing all three, and the browser suite is what
 * notices if they drift: it verifies a live delivery with the third while
 * asserting the dashboard shows the first. (`README.md` §12 and the design
 * spec §4.3 quote it as well; those two are prose and nothing executes them.)
 */
export const verifySnippet = `import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
`

/**
 * One fixed instant, so a snapshot of a rendered date never depends on today —
 * and the clock every handler stamps a write with. One project's `createdAt`
 * happens to be the same instant, and is nothing more than that.
 */
export const NOW = '2026-09-10T00:00:00.000Z'

/**
 * Content-addressed the way the API is, so an unchanged write is recognisable.
 *
 * Shared with the handlers rather than written twice: a fixture whose
 * `contentHash` did not agree with the one the `PUT` computes would make the
 * double's "same bytes append no version" branch unreachable, and every save
 * would look like a new version whether or not the content moved.
 */
export function hash(content: unknown): string {
  const text = JSON.stringify(content ?? null)
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return h.toString(16)
}

/**
 * A page of history as the API sends it unless `bodies=1` asked: the numbers,
 * the authors and the dates, and not a year of bodies to draw a list of them.
 */
export function withoutBodies(versions: VersionView[]): VersionView[] {
  return versions.map((version) => {
    const row = { ...version }
    delete row.content
    return row
  })
}

/** The reserved folder every schema document lives directly inside. */
export const SCHEMAS_PREFIX = '_schemas/'

/** The reserved final segment that holds a folder's own settings. */
export const INDEX_KEY = /(^|\/)_index$/

/**
 * The reserved top-level folder that holds each singleton's one instance.
 *
 * Unlike `_schemas/`, it is content: delivery serves and lists it, and a
 * document under it is an ordinary json body. What is not ordinary is its
 * binding — the *key* is the binding (§8.6) — which is why it is named here
 * rather than being left to the folder rules.
 */
export const SINGLETONS_PREFIX = '_singletons/'

/** The component whose instance this key is, or `null` for any other key. */
export function singletonNameOf(key: string): string | null {
  if (!key.startsWith(SINGLETONS_PREFIX)) return null
  const name = key.slice(SINGLETONS_PREFIX.length)
  return name !== '' && !name.includes('/') ? name : null
}

/**
 * The reserved top-level folder that holds each data lake, one segment deep.
 *
 * Structure rather than content, as `_schemas/` is: a lake's body is a field
 * map that no component describes, so it has no schema binding and inherits
 * none from a folder.
 */
export const LAKES_PREFIX = '_lakes/'

/**
 * Whether this key holds a rule rather than content.
 *
 * The three the API treats alike wherever a schema is concerned: a folder's
 * `_index` is settings, a `_schemas/…` body is a schema and a `_lakes/…` body
 * is a field map, so none has a body a schema could describe and none inherits
 * one — `FoldersService` zeroes the folder's `defaultSchema` for all three.
 */
export function isReservedKey(key: string): boolean {
  return INDEX_KEY.test(key) || key.startsWith(SCHEMAS_PREFIX) || key.startsWith(LAKES_PREFIX)
}

/**
 * Each folder's `defaultSchema`, by the prefix it applies to — `''` for the
 * root, `landing/` for a folder.
 *
 * It lives here rather than in `state` because `state` is seeded *from* these
 * factories: importing it back would leave `fx` in the temporal dead zone while
 * the seed runs. `state.folderDefaults` is this very object, so a test arranges
 * folder inheritance in one place, and the `PUT` handler keeps it current when
 * an `_index` body names a default.
 */
export const folderDefaults = new Map<string, string>()

/**
 * The default in force for a key: the nearest folder that has one.
 *
 * Nearest rather than first, because settings are inherited per ancestor and
 * the deepest opinion wins — `landing/spring/` overrides `landing/`.
 */
export function defaultSchemaFor(key: string): string | null {
  const segments = key.split('/')
  for (let depth = segments.length - 1; depth >= 0; depth--) {
    const prefix = depth === 0 ? '' : `${segments.slice(0, depth).join('/')}/`
    const name = folderDefaults.get(prefix)
    if (name !== undefined) return name
  }
  return null
}

/**
 * The locale every binding is read from (spec §8.5).
 *
 * A key's binding lives on its default-locale row, a folder's on the
 * default-locale `_index`, and a component exists in this locale and nowhere
 * else — which is why the API refuses to move a project's `defaultLocale` while
 * it holds a component. One constant, so the double cannot disagree with
 * `fx.project.defaultLocale` about which row is the authority.
 */
export const DEFAULT_LOCALE = 'en-US'

/**
 * The own `schema` of each key's **default-locale** row, by key.
 *
 * A schema binds a *key* rather than one locale: a translation that names no
 * schema of its own is bound — and validated, sanitised and reference-checked —
 * by the default locale's row, and only where no row for the key names one does
 * the folder's `defaultSchema` get a say. That is the `key` source of
 * `DocumentView.schemaSource`, and without it here no dashboard test ever
 * exercises the path at all: every translation read as `folder`, or as nothing.
 *
 * Beside `folderDefaults` and for the same reason — `state` is seeded *from*
 * these factories, so importing it back would leave `fx` in the temporal dead
 * zone while the seed runs. The `PUT` handler keeps it current; a `DELETE` does
 * not clear it, because deleting the default locale's row does not unbind the
 * key (§8.5) and every translation stays bound to what it was.
 */
export const keyBindings = new Map<string, string>()

/**
 * The schema in force for a document and where it came from, as
 * `effectiveSchemaOf` decides it in `apps/api/src/documents/views.ts`: the
 * row's own name first, then the default locale's row for the key, then the
 * folder's default — and only a json body at an unreserved key has any of them.
 *
 * Three routes rather than two. The middle one is what makes a *key* the unit a
 * component binds: both locales of a page have to be measured against one
 * component, so a translation written without `schema:` reads as `key` and its
 * author is told the binding lives on another row rather than on the one in
 * front of them.
 *
 * `locale` is optional only so a caller with a partial row — the write path,
 * which is deciding what to measure a body against — need not invent one; where
 * it is the default locale, the key's binding is that row's own answer and
 * consulting the map would be the row reading itself.
 */
export function schemaBindingOf(
  document: Pick<DocumentView, 'key' | 'type' | 'schema'> & { locale?: string },
): Pick<DocumentView, 'effectiveSchema' | 'schemaSource'> {
  if (document.type !== 'json' || isReservedKey(document.key)) {
    return { effectiveSchema: null, schemaSource: null }
  }
  // The key *is* the binding, whatever the row or the folder says and whether
  // or not the component still carries the flag (§8.6) — so it needs no read of
  // the environment, and outranks all three routes below it.
  const singleton = singletonNameOf(document.key)
  if (singleton !== null) {
    return { effectiveSchema: singleton, schemaSource: 'singleton' }
  }
  if (document.schema !== null && document.schema !== undefined) {
    return { effectiveSchema: document.schema, schemaSource: 'document' }
  }
  const fromKey = document.locale === DEFAULT_LOCALE ? undefined : keyBindings.get(document.key)
  if (fromKey !== undefined) return { effectiveSchema: fromKey, schemaSource: 'key' }
  const fromFolder = defaultSchemaFor(document.key)
  return fromFolder === null
    ? { effectiveSchema: null, schemaSource: null }
    : { effectiveSchema: fromFolder, schemaSource: 'folder' }
}

/**
 * The sample objects every dashboard test builds its world out of.
 *
 * Typed from `components['schemas']` rather than written freehand: the schema
 * is generated from the same `openapi.json` the API's contract test guards, so
 * a field the API renames stops these fixtures compiling instead of letting a
 * hundred screen tests keep passing against a shape that no longer exists.
 *
 * Factories where a test needs several that differ (`documentView`,
 * `versionView`), constants where one is always enough.
 */
export const fx = {
  user: { id: 'u1', email: 'igor@example.com', name: 'Igor' } satisfies UserView,
  /** A build from a known commit: a version no release has, so a test cannot pass by accident. */
  about: {
    version: '1.2.3',
    revision: '0123456789abcdef0123456789abcdef01234567',
  } satisfies AboutView,

  /** A subset of the API's catalogue, in its order: enough to search, too many to scroll. */
  locales: [
    {
      tag: 'af-ZA',
      name: 'Afrikaans (South Africa)',
      nativeName: 'Afrikaans (Suid-Afrika)',
      direction: 'ltr',
    },
    { tag: 'ar-EG', name: 'Arabic (Egypt)', nativeName: 'العربية (مصر)', direction: 'rtl' },
    {
      tag: 'de-CH',
      name: 'German (Switzerland)',
      nativeName: 'Deutsch (Schweiz)',
      direction: 'ltr',
    },
    {
      tag: 'de-DE',
      name: 'German (Germany)',
      nativeName: 'Deutsch (Deutschland)',
      direction: 'ltr',
    },
    { tag: 'en-CA', name: 'English (Canada)', nativeName: 'English (Canada)', direction: 'ltr' },
    {
      tag: 'en-GB',
      name: 'English (United Kingdom)',
      nativeName: 'English (United Kingdom)',
      direction: 'ltr',
    },
    {
      tag: 'en-US',
      name: 'English (United States)',
      nativeName: 'English (United States)',
      direction: 'ltr',
    },
    { tag: 'es-ES', name: 'Spanish (Spain)', nativeName: 'español (España)', direction: 'ltr' },
    { tag: 'es-MX', name: 'Spanish (Mexico)', nativeName: 'español (México)', direction: 'ltr' },
    { tag: 'fr-CA', name: 'French (Canada)', nativeName: 'français (Canada)', direction: 'ltr' },
    { tag: 'fr-FR', name: 'French (France)', nativeName: 'français (France)', direction: 'ltr' },
    { tag: 'he-IL', name: 'Hebrew (Israel)', nativeName: 'עברית (ישראל)', direction: 'rtl' },
    { tag: 'it-IT', name: 'Italian (Italy)', nativeName: 'italiano (Italia)', direction: 'ltr' },
    { tag: 'ja-JP', name: 'Japanese (Japan)', nativeName: '日本語 (日本)', direction: 'ltr' },
    {
      tag: 'ko-KR',
      name: 'Korean (South Korea)',
      nativeName: '한국어(대한민국)',
      direction: 'ltr',
    },
    {
      tag: 'nl-NL',
      name: 'Dutch (Netherlands)',
      nativeName: 'Nederlands (Nederland)',
      direction: 'ltr',
    },
    {
      tag: 'pt-BR',
      name: 'Portuguese (Brazil)',
      nativeName: 'português (Brasil)',
      direction: 'ltr',
    },
    { tag: 'ru-RU', name: 'Russian (Russia)', nativeName: 'русский (Россия)', direction: 'ltr' },
    { tag: 'zh-CN', name: 'Chinese (China)', nativeName: '中文（中国）', direction: 'ltr' },
    { tag: 'zh-TW', name: 'Chinese (Taiwan)', nativeName: '中文（台灣）', direction: 'ltr' },
  ] satisfies LocaleView[],

  project: {
    id: 'p1',
    slug: 'acme',
    previousSlugs: [],
    name: 'Acme',
    defaultLocale: DEFAULT_LOCALE,
    locales: ['en-US', 'de-DE'],
    settings: { search: { enabled: true } },
    createdAt: NOW,
    // The caller's own membership rather than a fact about the project. The
    // seeded session owns it; `state.role` is what the read handlers answer
    // with, so a test that lowers the role lowers this too.
    role: 'owner',
    // The API's own default for `ASSET_MAX_BYTES` (§5.6): the upload form
    // reads it rather than hard-coding a number an operator may have changed.
    limits: { assetMaxBytes: 25 * 1024 * 1024 },
  } satisfies ProjectView,

  environments: [
    { id: 'e1', key: 'main', name: 'Main', isDefault: true, previewUrl: null, createdAt: NOW },
    {
      id: 'e2',
      key: 'staging',
      name: 'Staging',
      isDefault: false,
      previewUrl: 'https://staging.example.com/api/preview',
      createdAt: NOW,
    },
  ] satisfies EnvironmentView[],

  /**
   * A publish summary saying nothing is in the way, for a test that cares about
   * one part of it: the limits are the API's real ones.
   */
  publishImpact(overrides: Partial<PublishImpactView> = {}): PublishImpactView {
    return {
      key: 'landing/hero',
      locale: 'en-US',
      version: 2,
      status: 'published',
      affects: [],
      affectsLimit: 200,
      affectsDepth: 2,
      fallbackLocales: [],
      problems: {},
      blockers: [],
      ...overrides,
    }
  },

  documentView(overrides: Partial<DocumentView> = {}): DocumentView {
    // Resolved before the object, so the default `contentHash` can be the hash
    // of whatever content the caller ended up with. `'content' in` rather than
    // `??`, because `null` and `''` are bodies a document can honestly have.
    const content = 'content' in overrides ? overrides.content : { title: 'Hello' }
    const document: DocumentView = {
      key: 'landing/hero',
      locale: 'en-US',
      type: 'json',
      title: 'Hero',
      order: 0,
      tags: [],
      searchable: true,
      searchableSource: 'folder',
      schema: null,
      effectiveSchema: null,
      schemaSource: null,
      preview: null,
      version: 1,
      contentHash: hash(content),
      publishedVersion: null,
      createdBy: 'user:u1',
      createdAt: NOW,
      updatedAt: NOW,
      content,
      // Last, so a caller who pins a hash to say "this is not the head" wins.
      ...overrides,
    }
    const binding = schemaBindingOf(document)
    return {
      ...document,
      // Derived the way the API derives it — a fixture minted under a folder
      // with a `defaultSchema` reports the binding it would really have — and
      // only where the caller did not pin one by hand.
      effectiveSchema:
        'effectiveSchema' in overrides ? document.effectiveSchema : binding.effectiveSchema,
      schemaSource: 'schemaSource' in overrides ? document.schemaSource : binding.schemaSource,
    }
  },

  versionView(overrides: Partial<VersionView> = {}): VersionView {
    const content = 'content' in overrides ? overrides.content : { title: 'Hello' }
    return {
      number: 1,
      contentHash: hash(content),
      message: null,
      createdBy: 'user:u1',
      createdAt: NOW,
      publishedAt: null,
      unpublishedAt: null,
      // Written by the API only for a version a promotion or a clone put here
      // (§3.3); every version a person saved has nothing to say about it.
      promotedFrom: null,
      content,
      ...overrides,
    }
  },

  keyView: {
    id: 'k1',
    keyId: 'qk_deadbeef',
    name: 'CI',
    kind: 'cli',
    scopes: ['content:read', 'content:write'],
    env: null,
    envDeleted: false,
    expiresAt: null,
    lastUsedAt: null,
    createdAt: NOW,
    revokedAt: null,
    group: null,
    groupChangedAt: null,
  } satisfies KeyView,

  /** An access group by its name; the id is derived from it, so two fixtures name one group alike. */
  accessGroup(name: string): AccessGroupView {
    return { id: `g-${name}`, name, createdAt: NOW }
  },

  /** A limit as the API lists it, groups by name; `kind` and `path` say what it limits. */
  accessLimit(
    overrides: Partial<AccessLimitView> & Pick<AccessLimitView, 'path'>,
  ): AccessLimitView {
    return { kind: 'folder', groups: [], updatedAt: NOW, updatedBy: 'user:u1', ...overrides }
  },

  /**
   * What minting answers with. The `secret` is shown once and never again, so
   * the tests that assert "copy it now, it will not be shown twice" need a
   * value they can look for.
   */
  mintedKey: {
    id: 'k2',
    keyId: 'qk_freshly',
    name: 'Deploy',
    kind: 'cli',
    scopes: ['content:read'],
    env: null,
    envDeleted: false,
    expiresAt: null,
    lastUsedAt: null,
    createdAt: NOW,
    revokedAt: null,
    group: null,
    groupChangedAt: null,
    secret: 'qs_once',
  } satisfies MintedKeyView,

  tokenView: {
    id: 't1',
    tokenId: 'qt_laptop',
    name: 'laptop',
    app: null,
    scopes: null,
    clientId: null,
    expiresAt: null,
    lastUsedAt: null,
    createdAt: NOW,
    revokedAt: null,
  } satisfies PersonalTokenView,

  /**
   * A token an app was given by signing in through the approval page: named
   * after the app, limited to the scopes the person left ticked, and carrying
   * the OAuth client it was issued to — which is how the Connected apps list
   * tells it from one minted by hand there.
   */
  connectedToken: {
    id: 't9',
    tokenId: 'qt_claude_mac',
    name: 'Claude',
    app: 'Claude',
    scopes: ['content:read', 'content:write'],
    clientId: 'qc_1',
    expiresAt: '2026-12-30T10:00:00.000Z',
    lastUsedAt: '2026-10-28T09:00:00.000Z',
    createdAt: '2026-10-01T10:00:00.000Z',
    revokedAt: null,
  } satisfies PersonalTokenView,

  /** What minting a token answers with — a secret the reveal tests can look for. */
  mintedToken: {
    id: 't2',
    tokenId: 'qt_freshly',
    name: 'CI',
    app: null,
    scopes: null,
    clientId: null,
    expiresAt: null,
    lastUsedAt: null,
    createdAt: NOW,
    revokedAt: null,
    secret: 'qs_token_once',
  } satisfies MintedPersonalTokenView,

  /**
   * An authorization request the API accepted, as the approval page is shown
   * it: Claude, sending its codes back to claude.ai, asking to read and write.
   * The handler answers the `scope` the query names in place of `scopes`, as
   * the API does; these are what `scope=read write` comes to.
   */
  authorizeRequest: {
    client: { name: 'Claude', redirectHost: 'claude.ai' },
    scopes: ['read', 'write'],
    lifetimes: ['30d', '90d', '365d'],
  } satisfies AuthorizeRequestView,

  /** Where an approval sends the browser: the registered callback, a code and the state. */
  redirectTo:
    'https://claude.ai/cb?code=qac_once&state=xyz' satisfies AuthorizeRedirectView['redirectTo'],

  member: {
    userId: 'u1',
    email: 'igor@example.com',
    name: 'Igor',
    role: 'owner',
  } satisfies MemberView,

  /** A second member, so "remove somebody" has a subject who is not the owner. */
  editor: {
    userId: 'u2',
    email: 'dana@example.com',
    name: 'Dana',
    role: 'editor',
  } satisfies MemberView,

  webhookView: {
    id: '66f100000000000000000000',
    name: 'Marketing site',
    url: 'https://www.example.com/api/quillet/ok',
    events: ['content.published', 'content.unpublished', 'content.deleted'],
    envs: ['main'],
    active: true,
    paused: null,
    lastDelivery: { at: NOW, status: 'delivered', code: 204 },
    consecutiveFailures: 0,
    verifySnippet,
    createdBy: 'user:u1',
    createdAt: NOW,
    updatedAt: NOW,
  } satisfies WebhookView,

  /** One delivery, whole — the listing serves it without `payload`/`log`/`response`. */
  deliveryDetail: {
    id: '01J7QZ3M8T5V9X2K4N6P000000',
    event: 'content.published',
    env: 'main',
    status: 'delivered',
    attempts: 1,
    maxAttempts: 6,
    lastCode: 204,
    lastError: null,
    lastAttemptAt: NOW,
    nextAttemptAt: null,
    redeliveredFrom: null,
    createdAt: NOW,
    completedAt: NOW,
    payload: {
      occurredAt: NOW,
      data: { items: [{ key: 'landing/hero', locale: 'en-US', version: 7 }] },
    },
    log: [{ at: NOW, code: 204, error: null, durationMs: 143 }],
    response: '',
  } satisfies DeliveryDetailView,

  verifySnippet,

  pngBytes,
  pngBytes2x2,
  pdfBytes,

  assetView(overrides: Partial<AssetView> = {}): AssetView {
    const id = overrides.id ?? assetId(1)
    return {
      id,
      name: 'dot.png',
      mime: 'image/png',
      size: pngBytes.length,
      sha256: '',
      width: 1,
      height: 1,
      animated: false,
      alt: null,
      visibility: 'public',
      folderId: null,
      url: `${window.location.origin}/d/v1/${fx.project.slug}/assets/${id}`,
      variants: { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] },
      createdBy: 'user:u1',
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    }
  },

  /**
   * A folder of the media library, with a fresh id per call unless one is
   * pinned. At the root by default — `parentId: null` — because most callers
   * that want a subfolder are already holding the parent they nest it under.
   */
  folderView(overrides: Partial<FolderView> = {}): FolderView {
    nextFolder += 1
    const id = overrides.id ?? folderId(nextFolder)
    return {
      name: 'Folder',
      parentId: null,
      createdBy: 'user:u1',
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
      id,
    }
  },

  /**
   * A stored asset with bytes and a fresh id per call, so a loop can seed
   * many. The `sha256` is a stand-in until the first upload compares bytes:
   * `crypto.subtle` is asynchronous and the seed is not, so the handler fills
   * the real hash in the moment it computes one (see `handlers.ts`).
   *
   * The id is settled before the `url`, never after: a caller that pins one
   * (the seeded `dot.png` does) would otherwise be served at an address that
   * belongs to nothing, and the delivery route answers 404 for it.
   */
  storedAsset(overrides: Partial<StoredAsset> = {}): StoredAsset {
    nextAsset += 1
    const { bytes = pngBytes, ...rest } = overrides
    const id = rest.id ?? assetId(nextAsset)
    return {
      ...fx.assetView({
        sha256: `seed-${nextAsset}`,
        size: bytes.length,
        ...rest,
        id,
        url: rest.url ?? `${window.location.origin}/d/v1/${fx.project.slug}/assets/${id}`,
      }),
      bytes,
    }
  },

  /**
   * The body of `_schemas/hero`: a *simple* schema, so the form view has
   * something to generate from and the JSON view something to check against.
   */
  heroSchema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      subtitle: { type: 'string', 'x-quillet': { widget: 'textarea', label: 'Subtitle' } },
    },
    required: ['title'],
    additionalProperties: false,
  },

  /** The body of `_schemas/cta`: one required string and one reference. */
  ctaSchema: {
    type: 'object',
    properties: {
      label: { type: 'string' },
      target: { type: 'object', 'x-quillet': { ref: '*' } },
    },
    required: ['label'],
    additionalProperties: false,
  },

  /**
   * The body of `_schemas/page`: the component every §8 rule has a field for.
   *
   * One of each, on purpose, because the double's job is to answer the API's
   * sentences and each of these is a different one: `sku` is shared across
   * locales (§5), `body` is sanitised on save (§8.2), `link` is the exactly-one
   * shape (§8.4), `sections` is a block list decided by `_component` (§4.2),
   * and `preview` is what labels an instance (§8.3). It embeds `hero` and
   * `cta`, which is what makes deleting either of them a 409.
   */
  /**
   * One row of the work queue, with only the fact a test is about set.
   *
   * Everything else is a complete, published, reviewed row, so a test that
   * cares about one badge does not have to state the other four.
   */
  workQueueItem: (overrides: Partial<WorkQueueItem> = {}): WorkQueueItem => ({
    key: 'landing/hero',
    locale: 'en-US',
    title: 'Hero',
    type: 'json',
    effectiveSchema: 'hero',
    version: 1,
    publishedVersion: null,
    updatedAt: '2026-09-10T00:00:00.000Z',
    state: 'source',
    fallbacks: [],
    review: null,
    ...overrides,
  }),

  pageSchema: {
    type: 'object',
    title: 'Page',
    properties: {
      title: { type: 'string' },
      sku: { type: 'string', 'x-quillet': { translatable: false } },
      body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
      link: { type: 'object', 'x-quillet': { widget: 'link' } },
      sections: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      },
    },
    required: ['title'],
    additionalProperties: false,
    'x-quillet': { preview: 'title', order: ['title', 'sku', 'body', 'link', 'sections'] },
  },

  /**
   * The body of `_schemas/landing-page`: the one component in the seed
   * flagged `x-quillet.page` (design §3.5), so `SchemaSummary.page` has
   * something true to report and a dashboard test can tell a page component
   * from a component that merely happens to be named `page` — `_schemas/page`
   * above is exactly that trap, and carries no such flag.
   *
   * A `seo` group and a `blocks` field, shaped like `pageSchema`'s own
   * `sections`: both are required, so `seedFor` gives a new instance `seo: {}`
   * and `blocks: []` rather than refusing to start one at all.
   *
   * `seo` carries `x-quillet.role: "seo"` (M9): without it, no msw-backed test
   * exercises `readSeo`'s actual discovery path — the one that reads the role
   * rather than the property name — and that gap is exactly what let the
   * builder drop `x-quillet.role` on every save unnoticed.
   */
  landingPageSchema: {
    type: 'object',
    title: 'Landing page',
    properties: {
      title: { type: 'string' },
      seo: {
        type: 'object',
        'x-quillet': { role: 'seo' },
        properties: { description: { type: 'string' } },
      },
      blocks: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      },
    },
    required: ['title', 'seo', 'blocks'],
    additionalProperties: false,
    'x-quillet': { preview: 'title', page: true, order: ['title', 'seo', 'blocks'] },
  },

  /**
   * The body of `_schemas/settings`: a singleton, whose one instance lives at
   * `_singletons/settings` (§6.6).
   *
   * The seed does *not* create that instance, so "not created yet" is a state a
   * test can reach without taking one away first.
   */
  settingsSchema: {
    type: 'object',
    title: 'Settings',
    properties: { siteName: { type: 'string' } },
    required: ['siteName'],
    additionalProperties: false,
    'x-quillet': { preview: 'siteName', order: ['siteName'], singleton: true },
  },
}
