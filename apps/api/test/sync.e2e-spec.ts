import type { INestApplication } from '@nestjs/common'
import { getConnectionToken, getModelToken } from '@nestjs/mongoose'
import type { ClientSession, Connection, Model } from 'mongoose'
import { createHash } from 'node:crypto'
import { DocumentsService, MAX_ATTEMPTS } from '../src/documents/documents.service'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  sync,
  type DocumentsClient,
  type SyncClient,
  type TestAuth,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** One entry of a diff response. */
type DiffResult = {
  key: string
  locale: string
  status: string
  remoteVersion: number | null
  remoteHash: string | null
}

/** One entry of a bulk response. */
type BulkResult = { key: string; locale: string; status: string; version: number | null }

/** What the server holds for a document, as the client would record it. */
type Remote = { version: number; hash: string }

/** Everything one test's project needs, so no suite can see another's content. */
type Fixture = {
  cookie: string[]
  slug: string
  projectId: string
  envId: string
  /** The owner's document client, which seeds every fixture. */
  api: DocumentsClient
  /** The owner's CLI client, which most tests speak through. */
  cli: SyncClient
  /** The same routes as some other actor. */
  as: (auth: TestAuth) => SyncClient
  /** A CLI key with the scopes given, ready to hand to `as`. */
  key: (...scopes: string[]) => Promise<string>
  /** Saves a document and answers with the version and hash it now has. */
  write: (key: string, content: unknown, locale?: string) => Promise<Remote>
  /** How many versions a document has, which is what a rollback is measured in. */
  countVersions: (key: string, locale?: string) => Promise<number>
}

/**
 * The error two writers appending to one document actually collide on.
 *
 * A duplicate key on the unique `(documentId, number)` index — *not* a
 * `WriteConflict`. The difference is the whole point of the retry loop: Mongo
 * labels a write conflict `TransientTransactionError` and the driver's
 * `withTransaction` retries it by itself, while a duplicate key carries no
 * label at all and comes straight back out to the caller.
 */
function duplicateVersionNumber(): Error {
  return Object.assign(new Error('E11000 duplicate key error collection: document_versions'), {
    code: 11000,
    keyPattern: { documentId: 1, number: -1 },
  })
}

/** A session whose transaction always loses that race, however often it is tried. */
function losingSession(): ClientSession {
  return {
    withTransaction: () => Promise.reject(duplicateVersionNumber()),
    endSession: () => Promise.resolve(),
  } as unknown as ClientSession
}

/**
 * A hash shaped like one of ours, standing for a body the server has not seen.
 *
 * The compare route refuses anything that is not 64 lowercase hex, so a test
 * saying "this file changed locally" has to say it in the server's own
 * alphabet rather than in a word.
 */
function localHash(seed: string): string {
  return createHash('sha256').update(seed).digest('hex')
}

/** The result for one key, so a table-shaped assertion reads as one. */
function byKey(results: DiffResult[], key: string): DiffResult | undefined {
  return results.find((result) => result.key === key)
}

describe('cli synchronisation', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner, project and default environment. */
  async function fixture(locales: string[] = ['en-US', 'de-DE']): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
    const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    const api = docs(app, cookie, project.slug, 'prod')

    return {
      cookie,
      slug: project.slug,
      projectId: project.id,
      envId,
      api,
      cli: sync(app, cookie, project.slug, 'prod'),
      as: (auth) => sync(app, auth, project.slug, 'prod'),
      key: async (...scopes) => {
        const minted = await createKey(app, cookie, project.slug, { name: 'CLI', scopes })
        return basicAuth(minted.keyId, minted.secret)
      },
      write: async (key, content, locale = locales[0]) => {
        const type = typeof content === 'string' ? 'md' : 'json'
        const res = await api.put(key, locale, { type, content }).expect(200)
        return { version: res.body.version as number, hash: res.body.contentHash as string }
      },
      countVersions: async (key, locale = locales[0]) => {
        const res = await api.versions(key, locale).expect(200)
        return (res.body.items as unknown[]).length
      },
    }
  }

  describe('diff', () => {
    let fx: Fixture
    let hero: Remote
    let cta: Remote
    let faq: Remote
    let both: Remote

    beforeAll(async () => {
      fx = await fixture()
      // Three versions of the hero and two of everything else, so a lock entry
      // can name a version the server has genuinely moved past.
      await fx.write('landing/hero', { v: 1 })
      await fx.write('landing/hero', { v: 2 })
      hero = await fx.write('landing/hero', { v: 3 })
      await fx.write('landing/cta', { v: 1 })
      cta = await fx.write('landing/cta', { v: 2 })
      await fx.write('landing/faq', { v: 1 })
      faq = await fx.write('landing/faq', { v: 2 })
      await fx.write('landing/both', { v: 1 })
      both = await fx.write('landing/both', { v: 2 })
      await fx.write('blog/announcement', { v: 1 })
    })

    it('classifies each document against the version the client last synced', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/' }],
          documents: [
            // Untouched on both sides.
            {
              key: 'landing/hero',
              locale: 'en-US',
              hash: hero.hash,
              lockHash: hero.hash,
              lockVersion: hero.version,
            },
            {
              key: 'landing/cta',
              locale: 'en-US',
              hash: localHash('localchange'),
              lockHash: cta.hash,
              lockVersion: cta.version,
            },
            // The server moved on while the file stayed put.
            {
              key: 'landing/faq',
              locale: 'en-US',
              hash: faq.hash,
              lockHash: faq.hash,
              lockVersion: 1,
            },
            {
              key: 'landing/both',
              locale: 'en-US',
              hash: localHash('localchange'),
              lockHash: both.hash,
              lockVersion: 1,
            },
            { key: 'landing/brand-new', locale: 'en-US', hash: localHash('newlocal') },
          ],
        })
        .expect(200)

      const results = res.body.results as DiffResult[]
      expect(byKey(results, 'landing/hero')).toMatchObject({ status: 'unchanged' })
      expect(byKey(results, 'landing/cta')).toMatchObject({ status: 'local-change' })
      expect(byKey(results, 'landing/faq')).toMatchObject({ status: 'remote-change' })
      expect(byKey(results, 'landing/both')).toMatchObject({ status: 'conflict' })
      expect(byKey(results, 'landing/brand-new')).toMatchObject({ status: 'new-local' })
    })

    it('reports what the server holds, and nothing at all for a new file', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/' }],
          documents: [
            { key: 'landing/hero', locale: 'en-US', hash: localHash('x') },
            { key: 'landing/brand-new', locale: 'en-US', hash: localHash('newlocal') },
          ],
        })
        .expect(200)

      const results = res.body.results as DiffResult[]
      expect(byKey(results, 'landing/hero')).toMatchObject({
        remoteVersion: hero.version,
        remoteHash: hero.hash,
      })
      expect(byKey(results, 'landing/brand-new')).toMatchObject({
        remoteVersion: null,
        remoteHash: null,
      })
    })

    it('treats an unsynced document that already exists on the server as a conflict', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/' }],
          documents: [{ key: 'landing/faq', locale: 'en-US', hash: localHash('localonly') }],
        })
        .expect(200)
      expect(byKey(res.body.results as DiffResult[], 'landing/faq')).toMatchObject({
        status: 'conflict',
      })
    })

    it('reports server documents the client did not send, so pull can restore them', async () => {
      const res = await fx.cli.diff({ scope: [{ prefix: 'landing/' }], documents: [] }).expect(200)
      const results = res.body.results as DiffResult[]
      expect(results.length).toBeGreaterThan(0)
      expect(results.every((result) => result.status === 'missing-local')).toBe(true)
      expect(results.map((result) => result.key)).toContain('landing/hero')
    })

    it('only reports within the prefixes the client asked about', async () => {
      const res = await fx.cli.diff({ scope: [{ prefix: 'landing/' }], documents: [] }).expect(200)
      const results = res.body.results as DiffResult[]
      expect(results.some((result) => result.key.startsWith('blog/'))).toBe(false)

      // The empty prefix is the whole tree, which is what a checkout of the
      // entire project asks for.
      const everything = await fx.cli.diff({ scope: [{ prefix: '' }], documents: [] }).expect(200)
      expect((everything.body.results as DiffResult[]).map((result) => result.key)).toContain(
        'blog/announcement',
      )
    })

    it('refuses a document outside every prefix the client claimed', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/' }],
          documents: [
            { key: 'landing/hero', locale: 'en-US', hash: localHash('x') },
            { key: 'blog/announcement', locale: 'en-US', hash: localHash('y') },
          ],
        })
        .expect(422)
      expect(Object.keys(res.body.fields)).toEqual(['documents.1.key'])
    })

    it('refuses a prefix that is not a folder path', async () => {
      const res = await fx.cli.diff({ scope: [{ prefix: 'landing' }], documents: [] }).expect(422)
      expect(res.body.fields['scope.0.prefix']).toBeDefined()
    })

    it('refuses a locale the project does not have', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/' }],
          documents: [{ key: 'landing/hero', locale: 'fr-FR', hash: localHash('x') }],
        })
        .expect(422)
      expect(res.body.fields['documents.0.locale']).toBeDefined()
    })

    it('writes nothing at all', async () => {
      const before = await fx.countVersions('landing/hero')
      await fx.cli
        .diff({
          scope: [{ prefix: '' }],
          documents: [
            { key: 'landing/hero', locale: 'en-US', hash: localHash('localchange') },
            { key: 'landing/never-seen', locale: 'en-US', hash: localHash('newlocal') },
          ],
        })
        .expect(200)
      expect(await fx.countVersions('landing/hero')).toBe(before)
      await fx.api.get('landing/never-seen', 'en-US').expect(404)
    })
  })

  describe('locale-narrowed scope', () => {
    let fx: Fixture
    let heroEn: Remote
    let heroDe: Remote

    beforeAll(async () => {
      fx = await fixture(['en-US', 'de-DE'])
      heroEn = await fx.write('landing/hero', { v: 1 }, 'en-US')
      heroDe = await fx.write('landing/hero', { v: 1 }, 'de-DE')
      await fx.write('landing/cta', { v: 1 }, 'de-DE')
    })

    it('never reports a locale outside the scope as missing locally', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/', locales: ['en-US'] }],
          documents: [
            {
              key: 'landing/hero',
              locale: 'en-US',
              hash: heroEn.hash,
              lockHash: heroEn.hash,
              lockVersion: heroEn.version,
            },
          ],
        })
        .expect(200)
      const results = res.body.results as DiffResult[]
      expect(results).toEqual([
        expect.objectContaining({ key: 'landing/hero', locale: 'en-US', status: 'unchanged' }),
      ])
      // Neither hero@de-DE nor cta@de-DE appear — they are another repository's concern.
      expect(results.some((r) => r.locale === 'de-DE')).toBe(false)
    })

    it('refuses a local entry whose locale the scope does not cover', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: 'landing/', locales: ['en-US'] }],
          documents: [{ key: 'landing/hero', locale: 'de-DE', hash: heroDe.hash }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.locale': 'This locale is outside the scope you named.',
      })
    })

    it('refuses a scope locale the project does not have', async () => {
      const res = await fx.cli
        .diff({ scope: [{ prefix: 'landing/', locales: ['fr-FR'] }], documents: [] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'scope.0.locales': 'This project does not have a fr-FR locale.',
      })
    })

    it('two entries for one prefix widen the scope rather than fight', async () => {
      const res = await fx.cli
        .diff({
          scope: [
            { prefix: 'landing/', locales: ['en-US'] },
            { prefix: 'landing/', locales: ['de-DE'] },
          ],
          documents: [],
        })
        .expect(200)
      const locales = (res.body.results as DiffResult[]).map((r) => `${r.key}@${r.locale}`).sort()
      expect(locales).toEqual(['landing/cta@de-DE', 'landing/hero@de-DE', 'landing/hero@en-US'])
    })

    it('a scoped push refuses entries and deletions outside the scope, applying nothing', async () => {
      const before = await fx.countVersions('landing/hero', 'de-DE')
      const res = await fx.cli
        .bulk({
          scope: [{ prefix: 'landing/', locales: ['en-US'] }],
          documents: [{ key: 'landing/hero', locale: 'de-DE', type: 'json', content: { v: 2 } }],
          deletions: [{ key: 'landing/cta', locale: 'de-DE' }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.locale': 'This locale is outside the scope you named.',
        'deletions.0.locale': 'This locale is outside the scope you named.',
      })
      expect(await fx.countVersions('landing/hero', 'de-DE')).toBe(before)
    })

    it('applies an entry the scope covers in both dimensions', async () => {
      const res = await fx.cli
        .bulk({
          scope: [{ prefix: 'landing/', locales: ['en-US'] }],
          documents: [
            { key: 'landing/hero', locale: 'en-US', type: 'json', content: { v: 2 } },
            { key: 'landing/banner', locale: 'en-US', type: 'json', content: { v: 1 } },
          ],
        })
        .expect(200)
      expect((res.body.results as BulkResult[]).map((r) => r.status)).toEqual([
        'updated',
        'created',
      ])
    })

    it('refuses an empty scope rather than reading it as "nothing is mine"', async () => {
      const res = await fx.cli
        .bulk({
          scope: [],
          documents: [{ key: 'landing/hero', locale: 'en-US', type: 'json', content: { v: 4 } }],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        scope: 'Name at least one folder, or leave the scope out.',
      })
    })

    it('a push without a scope is unrestricted, as before', async () => {
      await fx.cli
        .bulk({
          documents: [{ key: 'landing/hero', locale: 'de-DE', type: 'json', content: { v: 3 } }],
        })
        .expect(200)
    })

    it('the whole-project prefix narrows by locale too', async () => {
      const res = await fx.cli
        .diff({ scope: [{ prefix: '', locales: ['de-DE'] }], documents: [] })
        .expect(200)
      const results = res.body.results as DiffResult[]
      expect(results.length).toBeGreaterThan(0)
      expect(results.every((r) => r.locale === 'de-DE')).toBe(true)
    })
  })

  describe('bulk', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('creates every document of a batch in one call', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'guide/intro', locale: 'en-US', type: 'md', content: '# Intro' },
            {
              key: 'guide/next',
              locale: 'en-US',
              type: 'json',
              content: { step: 2 },
              title: 'Next',
            },
          ],
        })
        .expect(200)

      expect(res.body.results as BulkResult[]).toEqual([
        { key: 'guide/intro', locale: 'en-US', status: 'created', version: 1 },
        { key: 'guide/next', locale: 'en-US', status: 'created', version: 1 },
      ])
    })

    it('refuses a body nested past the guard, on the push and on a PUT', async () => {
      /** An object `levels` containers deep, with something at the bottom. */
      const nest = (levels: number): Record<string, unknown> => {
        let node: Record<string, unknown> = { leaf: true }
        for (let level = 0; level < levels; level++) node = { child: node }
        return node
      }

      // Every walk over a body — the reference reader, the string budget, the
      // canonical hash — recurses, and `JSON.parse` will happily build
      // something deep enough to exhaust the stack out of about ten kilobytes.
      // A 500 is the wrong answer to a body a caller can still fix.
      const put = await fx.api
        .put('deep/put', 'en-US', { type: 'json', content: nest(200) })
        .expect(422)
      expect(put.body.fields).toEqual({ content: 'Nest at most 64 levels.' })

      const push = await fx.cli
        .bulk({
          documents: [{ key: 'deep/push', locale: 'en-US', type: 'json', content: nest(200) }],
        })
        .expect(422)
      expect(push.body.fields).toEqual({ 'documents.0.content': 'Nest at most 64 levels.' })

      // Far past anything a real body nests, so the guard is a backstop rather
      // than a content rule.
      await fx.api.put('deep/ok', 'en-US', { type: 'json', content: nest(60) }).expect(200)
    })

    it('tells an edit apart from a re-push of the same bytes', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'guide/intro', locale: 'en-US', type: 'md', content: '# Intro' },
            { key: 'guide/next', locale: 'en-US', type: 'json', content: { step: 3 } },
          ],
        })
        .expect(200)

      expect(res.body.results as BulkResult[]).toEqual([
        { key: 'guide/intro', locale: 'en-US', status: 'unchanged', version: 1 },
        { key: 'guide/next', locale: 'en-US', status: 'updated', version: 2 },
      ])
    })

    it('carries the metadata a document was pushed with', async () => {
      const res = await fx.api.get('guide/next', 'en-US').expect(200)
      expect(res.body).toMatchObject({ title: 'Next', version: 2, content: { step: 3 } })
    })

    it('publishes nothing: a push is a draft until someone says otherwise', async () => {
      const res = await fx.api.get('guide/next', 'en-US').expect(200)
      expect(res.body.publishedVersion).toBeNull()
    })

    it('reports a revived document as updated, not unchanged', async () => {
      const body = { key: 'revive/me', locale: 'en-US', type: 'json', content: { v: 1 } }
      await fx.cli.bulk({ documents: [body] }).expect(200)
      await fx.api.del('revive/me', 'en-US').expect(204)

      // The same bytes as before the delete: no version is appended, and the
      // document is nonetheless back.
      const res = await fx.cli.bulk({ documents: [body] }).expect(200)
      // `version: 1` is the other half of the ruling: the revive is `updated`
      // and the history is untouched, so no version was appended.
      expect((res.body.results as BulkResult[])[0]).toMatchObject({
        key: 'revive/me',
        status: 'updated',
        version: 1,
      })

      await fx.api.get('revive/me', 'en-US').expect(200)
    })

    it('deletes what the batch names, and says so about a key that was not there', async () => {
      const res = await fx.cli
        .bulk({
          deletions: [
            { key: 'guide/intro', locale: 'en-US' },
            { key: 'guide/never-existed', locale: 'en-US' },
          ],
        })
        .expect(200)

      expect(res.body.results as BulkResult[]).toEqual([
        { key: 'guide/intro', locale: 'en-US', status: 'deleted', version: null },
        { key: 'guide/never-existed', locale: 'en-US', status: 'not-found', version: null },
      ])
      await fx.api.get('guide/intro', 'en-US').expect(404)
    })

    it('applies a batch atomically, rejecting the whole batch on one bad document', async () => {
      const before = await fx.countVersions('guide/next')
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'guide/next', locale: 'en-US', type: 'json', content: { step: 99 } },
            { key: 'Landing/BAD', locale: 'en-US', type: 'json', content: {} },
          ],
        })
        .expect(422)

      expect(res.body.fields['documents.1.key']).toBeDefined()
      expect(await fx.countVersions('guide/next')).toBe(before)
    })

    it('rolls back what it had already written when a later document fails', async () => {
      const before = await fx.countVersions('guide/next')
      // The type conflict can only be found by reading the document, so this
      // one is refused *inside* the transaction — after the first entry has
      // already been written.
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'guide/fresh', locale: 'en-US', type: 'json', content: { a: 1 } },
            { key: 'guide/next', locale: 'en-US', type: 'md', content: '# no' },
          ],
        })
        .expect(422)

      expect(res.body.fields['documents.1.type']).toBeDefined()
      expect(await fx.countVersions('guide/next')).toBe(before)
      await fx.api.get('guide/fresh', 'en-US').expect(404)
    })

    it('reports every validation error at once rather than one per round trip', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'Landing/BAD', locale: 'en-US', type: 'json', content: {} },
            { key: 'guide/one', locale: 'fr-FR', type: 'json', content: {} },
            { key: 'guide/two', locale: 'en-US', type: 'json', content: 'not an object' },
          ],
          deletions: [{ key: 'guide/../escape', locale: 'en-US' }],
        })
        .expect(422)

      expect(Object.keys(res.body.fields).sort()).toEqual([
        'deletions.0.key',
        'documents.0.key',
        'documents.1.locale',
        'documents.2.content',
      ])
    })

    it('holds a folder index to the rules a folder index has', async () => {
      const refused = await fx.cli
        .bulk({
          documents: [{ key: 'settings/_index', locale: 'en-US', type: 'md', content: '# no' }],
        })
        .expect(422)
      expect(refused.body.fields['documents.0.type']).toBeDefined()

      await fx.cli
        .bulk({
          documents: [
            {
              key: 'settings/_index',
              locale: 'en-US',
              type: 'json',
              content: { searchable: false, title: 'Settings' },
            },
            { key: 'settings/page', locale: 'en-US', type: 'md', content: '# p' },
          ],
        })
        .expect(200)

      // The `_index` is a document like any other, and it configures its folder
      // from the moment it is committed.
      const page = await fx.api.get('settings/page', 'en-US').expect(200)
      expect(page.body).toMatchObject({ searchable: false, searchableSource: 'folder' })
    })

    it('accepts a batch at the limit and refuses one past it', async () => {
      const entry = (n: number) => ({
        key: `bulk/page-${n}`,
        locale: 'en-US',
        type: 'json',
        content: { n },
      })
      const documents = Array.from({ length: 500 }, (_, n) => entry(n))

      const res = await fx.cli.bulk({ documents }).expect(200)
      expect((res.body.results as BulkResult[]).length).toBe(500)

      const refused = await fx.cli.bulk({ documents: [...documents, entry(500)] }).expect(422)
      expect(refused.body.fields.documents).toBeDefined()
    }, 120000)

    it('counts deletions towards the same limit', async () => {
      const res = await fx.cli
        .bulk({
          documents: Array.from({ length: 400 }, (_, n) => ({
            key: `bulk/page-${n}`,
            locale: 'en-US',
            type: 'json',
            content: { n },
          })),
          deletions: Array.from({ length: 101 }, (_, n) => ({
            key: `bulk/gone-${n}`,
            locale: 'en-US',
          })),
        })
        .expect(422)
      expect(res.body.fields.documents).toBeDefined()
    })
  })

  /**
   * A push is one decision (§3.1), and a translation is measured against the
   * body a reader will get (§4.9) — so the two have to agree: the body a
   * translation falls back to is the one this very push is establishing,
   * whichever order its entries arrived in.
   */
  describe('a push carrying a page and its translation', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            required: ['title'],
            properties: { title: { type: 'string' } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
    })

    it('measures a translation against the default locale the same push writes', async () => {
      // `de-DE` first, which is the order a caller walking `content/<locale>/`
      // alphabetically sends: the entry that supplies the field comes second.
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/a', locale: 'de-DE', type: 'json', content: {} },
            { key: 'landing/a', locale: 'en-US', type: 'json', content: { title: 'A' } },
          ],
        })
        .expect(200)
      // The results are still reported in the order the caller sent them.
      expect((res.body.results as BulkResult[]).map((result) => result.locale)).toEqual([
        'de-DE',
        'en-US',
      ])
    })

    it('still refuses the pair when the pushed default locale has no such field', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/b', locale: 'de-DE', type: 'json', content: {} },
            { key: 'landing/b', locale: 'en-US', type: 'json', content: {} },
          ],
        })
        .expect(422)
      expect(res.body.fields['documents.1.content.title']).toBe('Missing `title`.')
    })

    it('measures a translated _index against the default locale too', async () => {
      // The `_index` entries are applied before everything else, and used to be
      // applied in arrival order inside that group — so the one document a
      // folder's `defaultSchema` deliberately does not bind (`_index` names its
      // own schema or none) was the one the hoist missed.
      const res = await fx.cli
        .bulk({
          documents: [
            {
              key: 'landing/nested/_index',
              locale: 'de-DE',
              type: 'json',
              content: {},
              schema: 'hero',
            },
            {
              key: 'landing/nested/_index',
              locale: 'en-US',
              type: 'json',
              content: { title: 'Nested' },
              schema: 'hero',
            },
          ],
        })
        .expect(200)
      expect((res.body.results as BulkResult[]).map((result) => result.locale)).toEqual([
        'de-DE',
        'en-US',
      ])
    })

    it('reads the default locale bodies once however many translations a push carries', async () => {
      const service = app.get(DocumentsService)
      const versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))

      /** A push of `count` pages, each in both locales, with the reads it cost. */
      const push = async (prefix: string, count: number) => {
        const bases = jest.spyOn(service, 'currentBases')
        const byId = jest.spyOn(versions, 'findById')
        try {
          await fx.cli
            .bulk({
              documents: Array.from({ length: count }, (_, n) => [
                {
                  key: `landing/${prefix}${n}`,
                  locale: 'en-US',
                  type: 'json' as const,
                  content: { title: `${prefix}${n}` },
                },
                {
                  key: `landing/${prefix}${n}`,
                  locale: 'de-DE',
                  type: 'json' as const,
                  content: {},
                },
              ]).flat(),
            })
            .expect(200)
          return { bases: bases.mock.calls.length, byId: byId.mock.calls.length }
        } finally {
          bases.mockRestore()
          byId.mockRestore()
        }
      }

      const one = await push('one', 1)
      const many = await push('many', 5)

      // One read of the default-locale bodies per push, not per entry...
      expect(one.bases).toBe(1)
      expect(many.bases).toBe(1)
      // ...and nothing behind it grows with the translations either: five times
      // the content costs the same version reads as one. A 500-entry push of
      // translations used to be a thousand extra round trips inside the
      // transaction.
      expect(many.byId).toBe(one.byId)
    })
  })

  describe('push with a base', () => {
    let fx: Fixture
    let hero: Remote

    beforeAll(async () => {
      fx = await fixture()
      await fx.write('landing/hero', { v: 1 })
      hero = await fx.write('landing/hero', { v: 2 })
      await fx.write('landing/cta', { v: 1 })
    })

    it('applies a batch whose bases match the heads', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            {
              key: 'landing/hero',
              locale: 'en-US',
              type: 'json',
              content: { v: 3 },
              baseHash: hero.hash,
            },
            {
              key: 'landing/new',
              locale: 'en-US',
              type: 'json',
              content: { v: 1 },
              baseHash: null,
            },
          ],
        })
        .expect(200)
      expect((res.body.results as BulkResult[]).map((r) => r.status)).toEqual([
        'updated',
        'created',
      ])
    })

    it('refuses the whole batch on one stale base, naming every conflict', async () => {
      const head = await fx.write('landing/hero', { v: 4 }) // the server moved on
      const ctaBefore = await fx.countVersions('landing/cta')
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/cta', locale: 'en-US', type: 'json', content: { v: 9 } },
            {
              key: 'landing/hero',
              locale: 'en-US',
              type: 'json',
              content: { v: 5 },
              baseHash: hero.hash,
            },
          ],
          deletions: [{ key: 'landing/new', locale: 'en-US', baseHash: 'f'.repeat(64) }],
        })
        .expect(409)
      expect(res.body).toEqual({
        error: 'base_mismatch',
        message: 'Another writer changed these documents; pull and retry.',
        conflicts: [
          {
            key: 'landing/hero',
            locale: 'en-US',
            remoteVersion: head.version,
            remoteHash: head.hash,
          },
          expect.objectContaining({ key: 'landing/new', locale: 'en-US', remoteVersion: 1 }),
        ],
      })
      // Nothing from the batch landed — not even the entry that carried no base.
      expect(await fx.countVersions('landing/cta')).toBe(ctaBefore)
    })

    it('a null base on a document that exists is a conflict', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            {
              key: 'landing/hero',
              locale: 'en-US',
              type: 'json',
              content: { v: 6 },
              baseHash: null,
            },
          ],
        })
        .expect(409)
      expect(res.body.conflicts).toHaveLength(1)
    })

    it('a base on a deletion must match the head too', async () => {
      const head = await fx.write('landing/cta', { v: 2 })
      await fx.cli
        .bulk({ deletions: [{ key: 'landing/cta', locale: 'en-US', baseHash: head.hash }] })
        .expect(200)
    })

    it('rejects a malformed base before touching the database', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/hero', locale: 'en-US', type: 'json', content: {}, baseHash: 'nope' },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.baseHash': 'Send the 64-character hash from the lock file.',
      })
    })
  })

  describe('what a push and a compare refuse outright', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('refuses a diff hash that is not one of ours, naming the entry', async () => {
      const res = await fx.cli
        .diff({
          scope: [{ prefix: '' }],
          documents: [
            { key: 'landing/a', hash: 'a'.repeat(64) },
            { key: 'landing/b', hash: 'not-a-hash' },
            { key: 'landing/c', hash: 'c'.repeat(64), lockHash: 'ABCDEF' },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.1.hash': 'Send the 64-character hash from the lock file.',
        'documents.2.lockHash': 'Send the 64-character hash from the lock file.',
      })
    })

    it('refuses a push that names one key and locale twice', async () => {
      const res = await fx.cli
        .bulk({
          documents: [
            { key: 'landing/dup', locale: 'en-US', type: 'json', content: { v: 1 } },
            { key: 'landing/dup', locale: 'en-US', type: 'json', content: { v: 2 } },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.1.key': 'This document is already in this push; send it once.',
      })
    })

    it('refuses a deletion that names one key and locale twice', async () => {
      const res = await fx.cli
        .bulk({
          deletions: [
            { key: 'landing/gone', locale: 'en-US' },
            { key: 'landing/gone', locale: 'en-US' },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'deletions.1.key': 'This document is already in this push; send it once.',
      })
    })

    // What makes the two sets separate a decision rather than an accident: one
    // shared set would refuse this, and it is a legal push.
    it('allows a key written and then deleted in the same push, deletion last', async () => {
      await fx.cli
        .bulk({
          documents: [
            { key: 'landing/ephemeral', locale: 'en-US', type: 'json', content: { v: 1 } },
          ],
          deletions: [{ key: 'landing/ephemeral', locale: 'en-US' }],
        })
        .expect(200)
      await fx.api.get('landing/ephemeral', 'en-US').expect(404)
    })

    it('reads every base in one round trip, and still refuses both stale ones', async () => {
      await fx.cli
        .bulk({
          documents: [
            { key: 'bases/one', locale: 'en-US', type: 'json', content: { v: 1 } },
            { key: 'bases/two', locale: 'en-US', type: 'json', content: { v: 1 } },
          ],
        })
        .expect(200)

      const res = await fx.cli
        .bulk({
          documents: [
            {
              key: 'bases/one',
              locale: 'en-US',
              type: 'json',
              content: { v: 2 },
              baseHash: 'f'.repeat(64),
            },
            {
              key: 'bases/two',
              locale: 'en-US',
              type: 'json',
              content: { v: 2 },
              baseHash: 'e'.repeat(64),
            },
          ],
        })
        .expect(409)
      expect(res.body.error).toBe('base_mismatch')
      expect((res.body.conflicts as { key: string }[]).map((c) => c.key).sort()).toEqual([
        'bases/one',
        'bases/two',
      ])
    })
  })

  describe('sync source', () => {
    let fx: Fixture
    let cli: string

    beforeAll(async () => {
      fx = await fixture()
      cli = await fx.key('content:read', 'content:write')
      await fx.api
        .put('dashboard/_index', 'en-US', { type: 'json', content: { syncSource: 'dashboard' } })
        .expect(200)
    })

    it('reports every disallowed document in a batch, not just the first', async () => {
      const res = await fx
        .as(cli)
        .bulk({
          documents: [
            { key: 'dashboard/one', locale: 'en-US', type: 'md', content: '# a' },
            { key: 'dashboard/two', locale: 'en-US', type: 'md', content: '# b' },
          ],
        })
        .expect(403)

      // Its own code: a guard turning the actor away outright answers 403 too,
      // and `forbidden` in both would make the two indistinguishable.
      expect(res.body.error).toBe('batch_forbidden')
      expect(Object.keys(res.body.fields)).toEqual(['dashboard/one', 'dashboard/two'])
      // Each entry carries the reason its own folder gave, not just a heading.
      expect(res.body.fields['dashboard/one']).toMatch(/only from the dashboard/i)
      // Refused before the transaction opened, so nothing was written at all.
      await fx.api.get('dashboard/one', 'en-US').expect(404)
    })

    it('names a deletion the folder will not accept alongside the writes', async () => {
      await fx.api.put('dashboard/kept', 'en-US', { type: 'md', content: '# keep' }).expect(200)
      const res = await fx
        .as(cli)
        .bulk({
          documents: [{ key: 'open/page', locale: 'en-US', type: 'md', content: '# fine' }],
          deletions: [{ key: 'dashboard/kept', locale: 'en-US' }],
        })
        .expect(403)

      expect(Object.keys(res.body.fields)).toEqual(['dashboard/kept'])
      await fx.api.get('dashboard/kept', 'en-US').expect(200)
      await fx.api.get('open/page', 'en-US').expect(404)
    })

    it('lets the actor the policy admits write the same batch', async () => {
      await fx.cli
        .bulk({
          documents: [{ key: 'dashboard/one', locale: 'en-US', type: 'md', content: '# a' }],
        })
        .expect(200)
    })

    it('refuses a signed-in person a batch in a cli-only folder', async () => {
      await fx.api
        .put('repo/_index', 'en-US', { type: 'json', content: { syncSource: 'cli' } })
        .expect(200)

      const res = await fx.cli
        .bulk({ documents: [{ key: 'repo/page', locale: 'en-US', type: 'md', content: '# hi' }] })
        .expect(403)
      expect(Object.keys(res.body.fields)).toEqual(['repo/page'])

      await fx
        .as(cli)
        .bulk({ documents: [{ key: 'repo/page', locale: 'en-US', type: 'md', content: '# hi' }] })
        .expect(200)
    })
  })

  describe('losing a race', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('lets two overlapping pushes both land rather than failing one of them', async () => {
      const keys = ['race/one', 'race/two', 'race/three']
      const push = (n: number) => ({
        documents: keys.map((key) => ({ key, locale: 'en-US', type: 'json', content: { n } })),
      })

      // Both create the same three documents at once. Whichever way the two
      // transactions interleave — one waiting on the other's uncommitted write,
      // or colliding with it once committed — both pushes have to land.
      const [first, second] = await Promise.all([fx.cli.bulk(push(1)), fx.cli.bulk(push(2))])
      expect([first.status, second.status]).toEqual([200, 200])

      for (const key of keys) {
        const versions = await fx.api.versions(key, 'en-US').expect(200)
        // Two versions, numbered without a gap and without a fork: the loser
        // re-read and appended after the winner instead of failing the push.
        expect(
          (versions.body.items as { number: number }[])
            .map((version) => version.number)
            .sort((a, b) => a - b),
        ).toEqual([1, 2])
      }
    })

    it('re-runs a whole batch that lost the race, rather than failing the push', async () => {
      const connection = app.get<Connection>(getConnectionToken())
      const real = connection.startSession.bind(connection)
      let opened = 0
      // The first attempt loses on a duplicate key — the error the driver's own
      // `withTransaction` will not retry, because it carries no
      // `TransientTransactionError` label. The second gets a real session.
      const sessions = jest.spyOn(connection, 'startSession').mockImplementation((() => {
        opened += 1
        return opened === 1 ? Promise.resolve(losingSession()) : real()
      }) as typeof connection.startSession)

      try {
        const res = await fx.cli
          .bulk({
            documents: [{ key: 'race/retried', locale: 'en-US', type: 'json', content: {} }],
          })
          .expect(200)
        expect(res.body.results).toEqual([
          { key: 'race/retried', locale: 'en-US', status: 'created', version: 1 },
        ])
        expect(sessions).toHaveBeenCalledTimes(2)
      } finally {
        sessions.mockRestore()
      }
      // Retried, not merely reported as retried: the batch really was applied.
      await fx.api.get('race/retried', 'en-US').expect(200)
    })

    it('answers 409 when a push has lost the race as often as it may', async () => {
      const connection = app.get<Connection>(getConnectionToken())
      const sessions = jest
        .spyOn(connection, 'startSession')
        .mockImplementation(() => Promise.resolve(losingSession()))

      try {
        const res = await fx.cli
          .bulk({ documents: [{ key: 'race/four', locale: 'en-US', type: 'json', content: {} }] })
          .expect(409)
        // A 409 and not a 500: nothing is broken, and the one useful
        // instruction is the one the body carries.
        expect(res.body).toEqual({
          error: 'conflict',
          message: 'Another writer changed these documents; retry the push.',
        })
        expect(sessions).toHaveBeenCalledTimes(MAX_ATTEMPTS)
      } finally {
        sessions.mockRestore()
      }
    })
  })

  describe('authorisation', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.write('landing/hero', { v: 1 })
    })

    it('requires content:write for bulk and only content:read for diff', async () => {
      const readOnly = await fx.key('content:read')
      await fx
        .as(readOnly)
        .diff({ scope: [{ prefix: '' }], documents: [] })
        .expect(200)

      const refused = await fx
        .as(readOnly)
        .bulk({ documents: [{ key: 'landing/hero', locale: 'en-US', type: 'json', content: {} }] })
        .expect(403)
      expect(refused.body.message).toMatch(/content:write/)

      const writer = await fx.key('content:read', 'content:write')
      await fx
        .as(writer)
        .bulk({ documents: [{ key: 'landing/hero', locale: 'en-US', type: 'json', content: {} }] })
        .expect(200)
    })

    it('answers a stranger the same way every other content route does', async () => {
      const stranger = await registerAndLogin(app)
      await sync(app, stranger.cookie, fx.slug, 'prod')
        .diff({ scope: [{ prefix: '' }], documents: [] })
        .expect(404)
    })

    it('refuses an environment the project does not have', async () => {
      await sync(app, fx.cookie, fx.slug, 'nope')
        .diff({ scope: [{ prefix: '' }], documents: [] })
        .expect(404)
    })
  })
})
