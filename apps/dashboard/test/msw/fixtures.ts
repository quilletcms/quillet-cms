import type { components } from '@/api/schema'

type Schemas = components['schemas']

export type UserView = Schemas['UserView']
export type ProjectView = Schemas['ProjectView']
export type EnvironmentView = Schemas['EnvironmentView']
export type DocumentView = Schemas['DocumentView']
export type DocumentPage = Schemas['DocumentPage']
export type VersionView = Schemas['VersionView']
export type KeyView = Schemas['KeyView']
export type MintedKeyView = Schemas['MintedKeyView']
export type MemberView = Schemas['MemberView']
export type PublishResponse = Schemas['PublishResponse']
export type PublishResult = Schemas['PublishResult']

/** One fixed instant, so a snapshot of a rendered date never depends on today. */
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

  project: {
    id: 'p1',
    slug: 'acme',
    name: 'Acme',
    defaultLocale: 'en',
    locales: ['en', 'de'],
    settings: {},
    createdAt: NOW,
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
    return {
      key: 'landing/hero',
      locale: 'en',
      type: 'json',
      title: 'Hero',
      order: 0,
      tags: [],
      searchable: true,
      searchableSource: 'folder',
      schema: null,
      effectiveSchema: null,
      schemaSource: null,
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
}
