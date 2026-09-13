import type { components } from '@/api/schema'

type Schemas = components['schemas']

export type UserView = Schemas['UserView']
export type ProjectView = Schemas['ProjectView']
export type EnvironmentView = Schemas['EnvironmentView']
export type LocaleView = Schemas['LocaleView']
export type DocumentView = Schemas['DocumentView']
export type DocumentPage = Schemas['DocumentPage']
export type VersionView = Schemas['VersionView']
export type VersionPage = Schemas['VersionPage']
export type KeyView = Schemas['KeyView']
export type MintedKeyView = Schemas['MintedKeyView']
export type MemberView = Schemas['MemberView']
export type PublishResponse = Schemas['PublishResponse']
export type PublishResult = Schemas['PublishResult']
export type SchemasView = Schemas['SchemasView']
export type SchemaSummary = Schemas['SchemaSummary']
export type ValidateResponse = Schemas['ValidateResponse']
export type ValidateResult = Schemas['ValidateResult']
export type ReferencesView = Schemas['ReferencesView']
export type ReferenceUse = Schemas['ReferenceUse']
export type InUse = Schemas['InUse']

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
 * Whether this key holds a rule rather than content.
 *
 * The two the API treats alike wherever a schema is concerned: a folder's
 * `_index` is settings and a `_schemas/…` body is a schema, so neither has a
 * body a schema could describe and neither inherits one — `FoldersService`
 * zeroes the folder's `defaultSchema` for both.
 */
export function isReservedKey(key: string): boolean {
  return INDEX_KEY.test(key) || key.startsWith(SCHEMAS_PREFIX)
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
 * The schema in force for a document and where it came from, as
 * `effectiveSchemaOf` decides it in `apps/api/src/documents/views.ts`: the
 * document's own name wins, the folder's default fills the gap, and only a json
 * body has either.
 */
export function schemaBindingOf(
  document: Pick<DocumentView, 'key' | 'type' | 'schema'>,
): Pick<DocumentView, 'effectiveSchema' | 'schemaSource'> {
  if (document.type !== 'json' || isReservedKey(document.key)) {
    return { effectiveSchema: null, schemaSource: null }
  }
  const effectiveSchema = document.schema ?? defaultSchemaFor(document.key)
  return {
    effectiveSchema,
    schemaSource:
      effectiveSchema === null ? null : document.schema === null ? 'folder' : 'document',
  }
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
    name: 'Acme',
    defaultLocale: 'en-US',
    locales: ['en-US', 'de-DE'],
    settings: {},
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
    { id: 'e1', key: 'main', name: 'Main', isDefault: true, createdAt: NOW },
    { id: 'e2', key: 'staging', name: 'Staging', isDefault: false, createdAt: NOW },
  ] satisfies EnvironmentView[],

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
  } satisfies KeyView,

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
    secret: 'qs_once',
  } satisfies MintedKeyView,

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
}
