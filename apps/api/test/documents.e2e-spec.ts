import type { INestApplication } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import type { ClientSession, Connection } from 'mongoose'
import { request as httpRequest, type Server } from 'node:http'
import request from 'supertest'
import type { ContentContext } from '../src/documents/context'
import {
  BAD_IF_MATCH,
  DOCUMENT_EXISTS,
  DocumentsService,
  HEAD_MOVED,
  MAX_ATTEMPTS,
  SAVE_RACE_LOST,
  type WriteMode,
} from '../src/documents/documents.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import { ProjectsService } from '../src/projects/projects.service'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
  type PutDocumentBody,
  type TestAuth,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A GET with the path sent exactly as written.
 *
 * `supertest` builds a URL to make its request, and a URL normalises `%2e%2e`
 * into `..` and then resolves it away — so the one input the key grammar exists
 * to refuse is the one input the test client cannot send. This goes straight to
 * the socket instead. The server is left listening; `supertest` reuses an
 * address it did not open, and `app.close()` reaps it.
 */
async function rawGet(
  app: INestApplication,
  path: string,
  cookie: string[],
): Promise<{ status: number; body: Record<string, never> & { fields?: Record<string, string> } }> {
  const server = app.getHttpServer() as Server
  if (!server.listening) await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (typeof address === 'string' || address === null) throw new Error('rawGet: no TCP address')

  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: address.port, path, method: 'GET', headers: { Cookie: cookie } },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(body) }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

/** Everything one test's project needs, so no suite can see another's content. */
type Fixture = {
  cookie: string[]
  slug: string
  projectId: string
  envId: string
  /** The owner's client, which is what most tests speak through. */
  api: DocumentsClient
  /** A client for the same environment as some other actor. */
  as: (auth: TestAuth) => DocumentsClient
  /** A CLI key with the scopes given, ready to hand to `as`. */
  key: (...scopes: string[]) => Promise<string>
}

/** A schema for the binding tests to name. Its contents are beside the point. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' } },
  additionalProperties: false,
}

describe('documents', () => {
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
    return {
      cookie,
      slug: project.slug,
      projectId: project.id,
      envId,
      api: docs(app, cookie, project.slug, 'prod'),
      as: (auth) => docs(app, auth, project.slug, 'prod'),
      key: async (...scopes) => {
        const minted = await createKey(app, cookie, project.slug, { name: 'CLI', scopes })
        return basicAuth(minted.keyId, minted.secret)
      },
    }
  }

  describe('the write path', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('creates a document and its first version', async () => {
      const res = await fx.api.put('landing/hero', 'en-US', {
        type: 'json',
        content: { title: 'Hi' },
      })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        key: 'landing/hero',
        locale: 'en-US',
        type: 'json',
        version: 1,
        publishedVersion: null,
        content: { title: 'Hi' },
      })
      expect(res.body.contentHash).toMatch(/^[0-9a-f]{64}$/)
    })

    it('stores an empty body as the body it is, not as nothing', async () => {
      // How a translation starts: `{}` is what puts every field of the default
      // locale on the inherited list. Mongoose minimizes empty objects out of a
      // `Mixed` path unless told not to, and a version that came back with no
      // `content` would read as a document nobody had ever written to.
      const res = await fx.api
        .put('landing/empty', 'en-US', { type: 'json', content: {} })
        .expect(200)
      expect(res.body.content).toEqual({})
      const read = await fx.api.get('landing/empty', 'en-US').expect(200)
      expect(read.body.content).toEqual({})
      const versions = await fx.api.versions('landing/empty', 'en-US', { bodies: 1 }).expect(200)
      expect(versions.body.items[0].content).toEqual({})
      // Nested, too: `minimize` reaches all the way down a body.
      const nested = await fx.api
        .put('landing/empty', 'en-US', { type: 'json', content: { seo: {} } })
        .expect(200)
      expect(nested.body.content).toEqual({ seo: {} })
    })

    it('appends a new version on every content change', async () => {
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
      const versions = await fx.api.versions('landing/hero', 'en-US', { bodies: 1 }).expect(200)
      expect(versions.body.items.map((v: { number: number }) => v.number)).toEqual([2, 1])
      // The proof that a version is immutable: v1 still holds what it held.
      expect(versions.body.items[1].content).toEqual({ title: 'Hi' })
      expect(versions.body.items[0].content).toEqual({ title: 'Hello' })
    })

    it('shows the whole version view, and nothing internal', async () => {
      const versions = await fx.api.versions('landing/hero', 'en-US', { bodies: 1 }).expect(200)
      expect(Object.keys(versions.body.items[0]).sort()).toEqual([
        'content',
        'contentHash',
        'createdAt',
        'createdBy',
        'message',
        'number',
        'promotedFrom',
        'publishedAt',
        'unpublishedAt',
      ])
      expect(versions.body.items[0].createdBy).toMatch(/^user:[0-9a-f]{24}$/)
    })

    it('does not create a version when the content is byte-identical', async () => {
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      expect(versions.body.items).toHaveLength(2)
    })

    it('does not create a version when only the key order changed', async () => {
      await fx.api
        .put('landing/ordered', 'en-US', { type: 'json', content: { a: 1, b: 2 } })
        .expect(200)
      const again = await fx.api
        .put('landing/ordered', 'en-US', { type: 'json', content: { b: 2, a: 1 } })
        .expect(200)
      expect(again.body.version).toBe(1)
    })

    it('updates metadata without appending a version', async () => {
      const res = await fx.api
        .put('landing/hero', 'en-US', {
          type: 'json',
          content: { title: 'Hello' },
          title: 'The hero',
          order: 3,
          tags: ['landing', 'hero'],
        })
        .expect(200)
      expect(res.body).toMatchObject({ title: 'The hero', order: 3, tags: ['landing', 'hero'] })
      expect(res.body.version).toBe(2)

      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      expect(versions.body.items).toHaveLength(2)
    })

    it('records the commit message on the version it belongs to', async () => {
      await fx.api
        .put('landing/hero', 'en-US', {
          type: 'json',
          content: { title: 'Hello again' },
          message: 'Reworded the hero',
        })
        .expect(200)
      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      expect(versions.body.items[0]).toMatchObject({ number: 3, message: 'Reworded the hero' })
      expect(versions.body.items[1].message).toBeNull()
    })

    it('keeps locales of the same key independent', async () => {
      await fx.api
        .put('landing/hero', 'de-DE', { type: 'json', content: { title: 'Hallo' } })
        .expect(200)
      const english = await fx.api.get('landing/hero', 'en-US').expect(200)
      expect(english.body.content).toEqual({ title: 'Hello again' })
      expect(english.body.version).toBe(3)

      const german = await fx.api.get('landing/hero', 'de-DE').expect(200)
      expect(german.body).toMatchObject({
        locale: 'de-DE',
        version: 1,
        content: { title: 'Hallo' },
      })
    })

    it('defaults to the project locale when none is given', async () => {
      const created = await fx.api
        .put('landing/no-locale', undefined, { type: 'json', content: { n: 1 } })
        .expect(200)
      expect(created.body.locale).toBe('en-US')
      const read = await fx.api.get('landing/no-locale').expect(200)
      expect(read.body).toMatchObject({ locale: 'en-US', content: { n: 1 } })
    })

    it('round-trips a key with several segments', async () => {
      const deep = 'docs/guides/getting-started/first-steps'
      await fx.api.put(deep, 'en-US', { type: 'md', content: '# First steps' }).expect(200)
      const read = await fx.api.get(deep, 'en-US').expect(200)
      expect(read.body).toMatchObject({ key: deep, type: 'md', content: '# First steps' })
    })

    it('answers 404 for a document that was never written', async () => {
      await fx.api.get('landing/nothing', 'en-US').expect(404)
      await fx.api.versions('landing/nothing', 'en-US').expect(404)
    })
  })

  describe('a paginated history', () => {
    let fx: Fixture

    beforeAll(async () => {
      fx = await fixture()
      for (const n of [1, 2, 3, 4]) {
        await fx.api.put('landing/history', 'en-US', { type: 'json', content: { n } }).expect(200)
      }
    })

    it('answers newest first, without bodies, and says where to resume', async () => {
      const first = await fx.api.versions('landing/history', 'en-US', { limit: 2 }).expect(200)
      expect(first.body.items.map((v: { number: number }) => v.number)).toEqual([4, 3])
      expect(first.body.items[0]).not.toHaveProperty('content')
      expect(first.body.nextCursor).toEqual(expect.any(String))

      const second = await fx.api
        .versions('landing/history', 'en-US', { limit: 2, cursor: first.body.nextCursor as string })
        .expect(200)
      expect(second.body.items.map((v: { number: number }) => v.number)).toEqual([2, 1])
      expect(second.body.nextCursor).toBeNull()
    })

    it('carries the bodies only when asked', async () => {
      const res = await fx.api
        .versions('landing/history', 'en-US', { limit: 1, bodies: 1 })
        .expect(200)
      expect(res.body.items[0].content).toEqual({ n: 4 })
    })

    it('refuses a limit outside 1..100, whichever way it is outside', async () => {
      // Over the ceiling, under the floor, and not a whole number at all: one
      // message for all three, because the caller's fix is the same each time.
      for (const limit of [0, 101, 1.5, 'abc']) {
        const res = await fx.api.versions('landing/history', 'en-US', { limit }).expect(422)
        expect(res.body.fields).toEqual({ limit: 'Ask for between 1 and 100 versions.' })
      }
    })

    it('treats bodies=0 as the absence it is, and refuses anything else', async () => {
      const off = await fx.api
        .versions('landing/history', 'en-US', { limit: 1, bodies: 0 })
        .expect(200)
      expect(off.body.items[0]).not.toHaveProperty('content')

      // `1` and `0` are the whole vocabulary: a client sending `true` has read a
      // different API, and being told so is better than being quietly ignored.
      const res = await fx.api.versions('landing/history', 'en-US', { bodies: 'true' }).expect(422)
      expect(res.body.fields.bodies).toEqual(expect.any(String))
    })

    it('refuses a cursor it did not hand out, however plausibly it decodes', async () => {
      // Every one of these decodes to a number JavaScript is happy to parse, and
      // not one is a spelling this API ever minted. The cursor is opaque, so the
      // only cursor it accepts is its own.
      const forged = ['not-a-cursor', '1e3', ' 5 ', '0x10', '+5', '5.0', '0', '-1'].map((raw) =>
        Buffer.from(raw).toString('base64url'),
      )
      for (const cursor of ['not-a-cursor', ...forged]) {
        const res = await fx.api.versions('landing/history', 'en-US', { cursor }).expect(422)
        expect(res.body.fields.cursor).toEqual(expect.any(String))
      }
    })
  })

  describe('validation', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hi' } })
        .expect(200)
    })

    it('rejects a locale the project does not declare', async () => {
      const res = await fx.api
        .put('landing/hero', 'fr-FR', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.fields.locale).toMatch(/locale/i)
      await fx.api.get('landing/hero', 'fr-FR').expect(422)
      await fx.api.list({ locale: 'fr-FR' }).expect(422)
    })

    it('rejects an invalid key with the message on the key field', async () => {
      const res = await fx.api
        .put('Landing/Hero', 'en-US', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.fields.key).toBeDefined()

      // The two shapes the leading-character rule exists for, on each route
      // that takes a key — one of them forgetting to parse is the whole risk.
      for (const key of ['landing/_private', 'landing/.hidden']) {
        expect((await fx.api.get(key, 'en-US').expect(422)).body.fields.key).toBeDefined()
        await fx.api.versions(key, 'en-US').expect(422)
        await fx.api.del(key, 'en-US').expect(422)
        await fx.api.put(key, 'en-US', { type: 'json', content: {} }).expect(422)
      }
    })

    it('rejects a traversal that arrives escaped', async () => {
      // Through a raw socket rather than the test client: every HTTP client
      // resolves `%2e%2e` away before it leaves, which is exactly why the
      // server cannot rely on one having done so.
      const escaped = await rawGet(
        app,
        `/api/v1/projects/${fx.slug}/envs/prod/documents/landing/%2e%2e/secrets?locale=en-US`,
        fx.cookie,
      )
      expect(escaped.status).toBe(422)
      expect(escaped.body.fields.key).toBeDefined()
    })

    it('rejects a string body for a json document and an object for a md document', async () => {
      const json = await fx.api
        .put('landing/broken', 'en-US', { type: 'json', content: 'not an object' })
        .expect(422)
      expect(json.body.fields.content).toBeDefined()

      const md = await fx.api
        .put('docs/broken', 'en-US', { type: 'md', content: { not: 'a string' } })
        .expect(422)
      expect(md.body.fields.content).toBeDefined()

      await fx.api.put('landing/broken', 'en-US', { type: 'json' }).expect(422)
      await fx.api.put('landing/broken', 'en-US', { type: 'json', content: [1, 2] }).expect(422)
    })

    it('refuses to change the type of an existing document', async () => {
      const res = await fx.api
        .put('landing/hero', 'en-US', { type: 'md', content: '# no' })
        .expect(422)
      expect(res.body.fields.type).toMatch(/json/i)
    })

    it('rejects a type it has never heard of', async () => {
      const res = await fx.api
        .put('landing/x', 'en-US', { type: 'yaml', content: 'a: 1' })
        .expect(422)
      expect(res.body.fields.type).toMatch(/json/)
    })

    it('insists a folder index is json', async () => {
      const res = await fx.api
        .put('blog/_index', 'en-US', { type: 'md', content: '# nope' })
        .expect(422)
      expect(res.body.fields.type).toMatch(/json/i)
      await fx.api
        .put('blog/_index', 'en-US', { type: 'json', content: { title: 'Blog' } })
        .expect(200)
    })

    it('checks the metadata fields one by one', async () => {
      const cases: [Record<string, unknown>, string][] = [
        [{ title: 'x'.repeat(201) }, 'title'],
        [{ order: 1.5 }, 'order'],
        [{ order: 'first' }, 'order'],
        [{ tags: ['Not A Slug'] }, 'tags.0'],
        [{ tags: Array.from({ length: 33 }, (_, i) => `tag-${i}`) }, 'tags'],
        [{ searchable: 'yes' }, 'searchable'],
        [{ message: 'x'.repeat(501) }, 'message'],
      ]
      for (const [extra, field] of cases) {
        const res = await fx.api
          .put('landing/meta', 'en-US', { type: 'json', content: { n: 1 }, ...extra })
          .expect(422)
        expect(res.body.fields[field]).toBeDefined()
      }
    })

    it('stores each tag once', async () => {
      const res = await fx.api
        .put('landing/tagged', 'en-US', { type: 'json', content: {}, tags: ['a', 'b', 'a'] })
        .expect(200)
      expect(res.body.tags).toEqual(['a', 'b'])
    })
  })

  describe('searchable', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('_index', 'en-US', { type: 'json', content: { searchable: false } })
        .expect(200)
    })

    it('inherits the folder setting, and says where it came from', async () => {
      const res = await fx.api.put('inherits', 'en-US', { type: 'json', content: {} }).expect(200)
      expect(res.body).toMatchObject({ searchable: false, searchableSource: 'folder' })
    })

    it('lets a document override the folder in either direction', async () => {
      const on = await fx.api
        .put('opted-in', 'en-US', { type: 'json', content: {}, searchable: true })
        .expect(200)
      expect(on.body).toMatchObject({ searchable: true, searchableSource: 'document' })

      // The case a `??` on a boolean would get wrong: an explicit `false` under
      // a folder that says `true` is still `false`.
      await fx.api
        .put('open/_index', 'en-US', { type: 'json', content: { searchable: true } })
        .expect(200)
      const off = await fx.api
        .put('open/opted-out', 'en-US', { type: 'json', content: {}, searchable: false })
        .expect(200)
      expect(off.body).toMatchObject({ searchable: false, searchableSource: 'document' })

      const inherited = await fx.api
        .put('open/plain', 'en-US', { type: 'json', content: {} })
        .expect(200)
      expect(inherited.body).toMatchObject({ searchable: true, searchableSource: 'folder' })
    })

    it('goes back to inheriting when the override is cleared', async () => {
      await fx.api
        .put('opted-in', 'en-US', { type: 'json', content: {}, searchable: null })
        .expect(200)
      const read = await fx.api.get('opted-in', 'en-US').expect(200)
      expect(read.body).toMatchObject({ searchable: false, searchableSource: 'folder' })
    })

    it('resolves it in the listing too', async () => {
      const list = await fx.api.list({ prefix: 'open/' }).expect(200)
      const byKey = new Map(
        (list.body.items as { key: string; searchable: boolean; searchableSource: string }[]).map(
          (item) => [item.key, item],
        ),
      )
      expect(byKey.get('open/opted-out')).toMatchObject({
        searchable: false,
        searchableSource: 'document',
      })
      expect(byKey.get('open/plain')).toMatchObject({
        searchable: true,
        searchableSource: 'folder',
      })
    })
  })

  describe('schema binding', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
    })

    it('gives a folder index no schema of its own', async () => {
      // `landing/_index` carries the `defaultSchema` every document under it
      // inherits; it must not report that default as a binding on itself.
      const res = await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: null,
        schemaSource: null,
      })
    })

    it('binds a json document to a schema directly or through its folder', async () => {
      let res = await fx.api
        .put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } })
        .expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: 'hero',
        schemaSource: 'folder',
      })

      res = await fx.api
        .put('landing/b', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
        .expect(200)
      expect(res.body).toMatchObject({
        schema: 'hero',
        effectiveSchema: 'hero',
        schemaSource: 'document',
      })

      res = await fx.api.put('blog/c', 'en-US', { type: 'json', content: {} }).expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: null,
        schemaSource: null,
      })
    })

    it('refuses a schema on md/text documents and an unknown schema name', async () => {
      let res = await fx.api
        .put('blog/post', 'en-US', { type: 'md', content: '# x', schema: 'hero' })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: 'Only json documents can have a schema.' })

      res = await fx.api
        .put('landing/x', 'en-US', { type: 'json', content: {}, schema: 'nope' })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: 'This project has no schema named "nope".' })
    })

    it('clears a document schema with null and falls back to the folder', async () => {
      const res = await fx.api
        .put('landing/b', 'en-US', { type: 'json', content: { title: 'B' }, schema: null })
        .expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: 'hero',
        schemaSource: 'folder',
      })
    })

    it('leaves the binding alone when a write says nothing about it', async () => {
      await fx.api
        .put('landing/kept', 'en-US', { type: 'json', content: {}, schema: 'hero' })
        .expect(200)
      const again = await fx.api
        .put('landing/kept', 'en-US', { type: 'json', content: { title: 'Kept' } })
        .expect(200)
      expect(again.body).toMatchObject({ schema: 'hero', schemaSource: 'document' })

      const read = await fx.api.get('landing/kept', 'en-US').expect(200)
      expect(read.body).toMatchObject({
        schema: 'hero',
        effectiveSchema: 'hero',
        schemaSource: 'document',
      })
    })

    it('rejects a name the schema grammar would never accept', async () => {
      const badName =
        'Use lowercase letters, numbers and hyphens, starting with a letter or number.'

      let res = await fx.api
        .put('landing/bad', 'en-US', { type: 'json', content: {}, schema: 'Hero Banner' })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: badName })

      // Refused here rather than at the `_schemas/<name>` it could never
      // address: no key is 600 characters long.
      res = await fx.api
        .put('landing/bad', 'en-US', { type: 'json', content: {}, schema: 'a'.repeat(600) })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: badName })
    })

    it('refuses a schema on a schema document, and ignores a defaultSchema on _schemas/', async () => {
      const res = await fx.api
        .put('_schemas/other', 'en-US', { type: 'json', content: HERO, schema: 'hero' })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: 'A schema document has no schema.' })

      await fx.api
        .put('_schemas/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      const written = await fx.api
        .put('_schemas/plain', 'en-US', { type: 'json', content: HERO })
        .expect(200)
      expect(written.body).toMatchObject({
        schema: null,
        effectiveSchema: null,
        schemaSource: null,
      })
    })

    it('does not hand a folder default to an md document under the same folder', async () => {
      const res = await fx.api
        .put('landing/notes', 'en-US', { type: 'md', content: '# Notes' })
        .expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: null,
        schemaSource: null,
      })
    })

    it('accepts a folder default naming a schema that does not exist yet', async () => {
      // The `_index` and the schema can arrive in the same push, so the name is
      // recorded rather than refused. A document written under it before the
      // schema exists is where the missing name surfaces — there is nothing to
      // check its body against.
      await fx.api
        .put('later/_index', 'en-US', { type: 'json', content: { defaultSchema: 'not-yet' } })
        .expect(200)
      const refused = await fx.api
        .put('later/page', 'en-US', { type: 'json', content: {} })
        .expect(422)
      expect(refused.body.fields).toEqual({
        schema: 'This project has no schema named "not-yet".',
      })

      await fx.api
        .put('_schemas/not-yet', 'en-US', { type: 'json', content: { type: 'object' } })
        .expect(200)
      const res = await fx.api.put('later/page', 'en-US', { type: 'json', content: {} }).expect(200)
      expect(res.body).toMatchObject({
        schema: null,
        effectiveSchema: 'not-yet',
        schemaSource: 'folder',
      })
    })

    it('resolves the effective schema in the listing too', async () => {
      const list = await fx.api.list({ prefix: 'landing/' }).expect(200)
      const byKey = new Map(
        (
          list.body.items as {
            key: string
            schema: string | null
            effectiveSchema: string | null
            schemaSource: string | null
          }[]
        ).map((item) => [item.key, item]),
      )
      expect(byKey.get('landing/a')).toMatchObject({
        schema: null,
        effectiveSchema: 'hero',
        schemaSource: 'folder',
      })
      expect(byKey.get('landing/kept')).toMatchObject({
        schema: 'hero',
        effectiveSchema: 'hero',
        schemaSource: 'document',
      })
      expect(byKey.get('landing/notes')).toMatchObject({
        schema: null,
        effectiveSchema: null,
        schemaSource: null,
      })
    })
  })

  /**
   * A translation is served merged over the default locale (§4.9), so the merge
   * is what the schema has to accept — measured on its own, an empty
   * translation of a page with a required field is refused for a hole no reader
   * could ever see.
   */
  describe('a translation measured against what a reader will get', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('_schemas/hero', 'en-US', { type: 'json', content: { ...HERO, required: ['title'] } })
        .expect(200)
      // On the folder, so both locales of every page under it are bound: a
      // `schema` on the row would bind the one locale that was written with it.
      await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
    })

    it('accepts an empty translation under a schema with a required field', async () => {
      // Starting a translation is an empty body, and every field falls back.
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: {} }).expect(200)
    })

    it('still refuses a translation that sets the field to the wrong type', async () => {
      const res = await fx.api
        .put('landing/hero', 'de-DE', { type: 'json', content: { title: 7 } })
        .expect(422)
      // The path names the translation's own field, and the message is not
      // attributed anywhere else: the translator wrote this value.
      expect(res.body.fields).toEqual({ 'content.title': 'Must be a string.' })
    })

    it('still refuses the default locale for a field it is missing', async () => {
      const res = await fx.api
        .put('landing/other', 'en-US', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.fields['content.title']).toEqual(expect.any(String))
    })

    it('refuses a translation of a key whose default locale does not exist either', async () => {
      // Nothing to merge over, so the translation is measured on its own —
      // which is right: there is no fallback for a reader to receive either.
      const res = await fx.api
        .put('landing/orphan', 'de-DE', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.error).toBe('validation_failed')
      // And it says so in the translator's own terms: there is no `en-US`
      // document to go and fix, so sending them to one would be a dead end.
      expect(res.body.fields).toEqual({ 'content.title': 'Missing `title`.' })
    })

    it('measures a translation against the default locale draft, not what is live', async () => {
      // A page and its translation move together in one push, so a save is
      // measured against drafts throughout (§3.1).
      await fx.api
        .put('landing/fresh', 'en-US', { type: 'json', content: { title: 'New' } })
        .expect(200)
      await fx.api.put('landing/fresh', 'de-DE', { type: 'json', content: {} }).expect(200)
    })

    it('says which locale a failure the translator cannot fix comes from', async () => {
      // The schema gained a required field after `en-US` was written, so the body
      // `de-DE` falls back to no longer supplies it. `cta` is in neither body: the
      // translator's editor shows no such input, and the fix is in `en-US`.
      await fx.api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            required: ['title', 'cta'],
            properties: { title: { type: 'string' }, cta: { type: 'string' } },
            additionalProperties: false,
          },
        })
        .expect(200)

      const res = await fx.api
        .put('landing/hero', 'de-DE', { type: 'json', content: { title: 'Hallo' } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.cta': 'Inherited from en-US: Missing `cta`.' })
    })
  })

  describe('listing', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { n: 1 } }).expect(200)
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: { n: 2 } }).expect(200)
      await fx.api.put('landing/pricing', 'en-US', { type: 'json', content: { n: 3 } }).expect(200)
      await fx.api.put('docs/intro', 'en-US', { type: 'md', content: '# Intro' }).expect(200)
      await fx.api
        .put('docs/_index', 'en-US', { type: 'json', content: { title: 'Docs' } })
        .expect(200)
      await fx.api.put('_index', 'en-US', { type: 'json', content: { title: 'Root' } }).expect(200)
    })

    it('lists documents under a prefix without their bodies', async () => {
      const res = await fx.api.list({ prefix: 'landing/' }).expect(200)
      expect(res.body.items[0].content).toBeUndefined()
      expect(res.body.items[0]).toMatchObject({ key: 'landing/hero' })
      expect(
        res.body.items.map((i: { key: string; locale: string }) => `${i.key}:${i.locale}`),
      ).toEqual(['landing/hero:de-DE', 'landing/hero:en-US', 'landing/pricing:en-US'])
      expect(res.body.nextCursor).toBeNull()
    })

    it('lists a folder’s `_index` only when asked, so a backup can find an empty folder', async () => {
      await fx.api
        .put('empty/_index', undefined, { type: 'json', content: { title: 'Empty' } })
        .expect(200)
      const hidden = await fx.api.list({ prefix: 'empty/' }).expect(200)
      expect(hidden.body.items).toEqual([])
      const shown = await fx.api.list({ prefix: 'empty/', includeIndex: 'true' }).expect(200)
      expect(shown.body.items.map((item: { key: string }) => item.key)).toEqual(['empty/_index'])
      const off = await fx.api.list({ prefix: 'empty/', includeIndex: 'false' }).expect(200)
      expect(off.body.items).toEqual([])
    })

    it('carries the same view the single read does, minus the content', async () => {
      const res = await fx.api.list({ prefix: 'docs/' }).expect(200)
      expect(Object.keys(res.body.items[0]).sort()).toEqual([
        'contentHash',
        'createdAt',
        'createdBy',
        'effectiveSchema',
        'key',
        'locale',
        'order',
        'preview',
        'publishedVersion',
        'schema',
        'schemaSource',
        'searchable',
        'searchableSource',
        'tags',
        'title',
        'type',
        'updatedAt',
        'version',
      ])
    })

    it('leaves folder metadata out of the items', async () => {
      const res = await fx.api.list().expect(200)
      const keys = (res.body.items as { key: string }[]).map((item) => item.key)
      expect(keys).not.toContain('_index')
      expect(keys).not.toContain('docs/_index')
      expect(keys).toEqual(['docs/intro', 'landing/hero', 'landing/hero', 'landing/pricing'])
    })

    it('filters by locale and by type', async () => {
      const german = await fx.api.list({ locale: 'de-DE' }).expect(200)
      expect(german.body.items.map((i: { key: string }) => i.key)).toEqual(['landing/hero'])

      const markdown = await fx.api.list({ type: 'md' }).expect(200)
      expect(markdown.body.items.map((i: { key: string }) => i.key)).toEqual(['docs/intro'])

      const both = await fx.api.list({ type: 'md', locale: 'de-DE' }).expect(200)
      expect(both.body.items).toEqual([])
    })

    it('walks the whole set through the cursor, one page at a time', async () => {
      const seen: string[] = []
      let cursor: string | undefined
      for (let page = 0; page < 10; page++) {
        const res = await fx.api.list({ limit: 1, cursor }).expect(200)
        expect(res.body.items).toHaveLength(1)
        seen.push(`${res.body.items[0].key}:${res.body.items[0].locale}`)
        cursor = res.body.nextCursor ?? undefined
        if (!cursor) break
      }
      // Both locales of `landing/hero`, which a cursor on the key alone would
      // have skipped past.
      expect(seen).toEqual([
        'docs/intro:en-US',
        'landing/hero:de-DE',
        'landing/hero:en-US',
        'landing/pricing:en-US',
      ])
    })

    it('refuses a prefix, a limit or a cursor it cannot act on', async () => {
      const prefix = await fx.api.list({ prefix: 'landing' }).expect(422)
      expect(prefix.body.fields.prefix).toBeDefined()
      await fx.api.list({ prefix: 'Landing/' }).expect(422)

      const limit = await fx.api.list({ limit: 501 }).expect(422)
      expect(limit.body.fields.limit).toBeDefined()
      await fx.api.list({ limit: 0 }).expect(422)

      const cursor = await fx.api.list({ cursor: 'not-a-cursor' }).expect(422)
      expect(cursor.body.fields.cursor).toBeDefined()

      const type = await fx.api.list({ type: 'yaml' }).expect(422)
      expect(type.body.fields.type).toBeDefined()
    })

    it('accepts the empty prefix as the whole environment', async () => {
      const res = await fx.api.list({ prefix: '' }).expect(200)
      expect(res.body.items).toHaveLength(4)
    })
  })

  describe('soft delete', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('stops serving a deleted document without touching its history', async () => {
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: { v: 2 } }).expect(200)
      await fx.api.del('landing/hero', 'de-DE').expect(204)

      await fx.api.get('landing/hero', 'de-DE').expect(404)
      const list = await fx.api.list({ prefix: 'landing/' }).expect(200)
      expect(list.body.items.find((i: { locale: string }) => i.locale === 'de-DE')).toBeUndefined()
      // Versions are never deleted, so the history route still answers.
      const versions = await fx.api.versions('landing/hero', 'de-DE').expect(200)
      expect(versions.body.items.map((v: { number: number }) => v.number)).toEqual([2, 1])
    })

    it('answers 404 for a second delete, and for a key that was never there', async () => {
      await fx.api.del('landing/hero', 'de-DE').expect(404)
      await fx.api.del('landing/never', 'de-DE').expect(404)
    })

    it('revives the document on the next write, continuing the numbering', async () => {
      const revived = await fx.api
        .put('landing/hero', 'de-DE', { type: 'json', content: { v: 3 } })
        .expect(200)
      expect(revived.body.version).toBe(3)
      const versions = await fx.api.versions('landing/hero', 'de-DE').expect(200)
      expect(versions.body.items.map((v: { number: number }) => v.number)).toEqual([3, 2, 1])
      await fx.api.get('landing/hero', 'de-DE').expect(200)
    })

    it('revives it even when the content is the one it was deleted with', async () => {
      await fx.api.put('landing/same', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.del('landing/same', 'en-US').expect(204)
      const revived = await fx.api
        .put('landing/same', 'en-US', { type: 'json', content: { v: 1 } })
        .expect(200)
      expect(revived.body.version).toBe(1)
      await fx.api.get('landing/same', 'en-US').expect(200)
    })
  })

  describe('sync source', () => {
    let fx: Fixture
    let cli: string
    beforeAll(async () => {
      fx = await fixture()
      cli = await fx.key('content:read', 'content:write')
    })

    it('refuses a cli key writing into a dashboard-only folder', async () => {
      await fx.api
        .put('blog/_index', 'en-US', { type: 'json', content: { syncSource: 'dashboard' } })
        .expect(200)

      const res = await fx
        .as(cli)
        .put('blog/post', 'en-US', { type: 'md', content: '# hi' })
        .expect(403)
      expect(res.body.message).toMatch(/dashboard/i)
      expect(res.body.message).toMatch(/blog\//)
    })

    it('allows the dashboard to write the same document', async () => {
      await fx.api.put('blog/post', 'en-US', { type: 'md', content: '# hi' }).expect(200)
    })

    it('refuses a signed-in person writing into a cli-only folder', async () => {
      await fx.api
        .put('repo/_index', 'en-US', { type: 'json', content: { syncSource: 'cli' } })
        .expect(200)

      const res = await fx.api
        .put('repo/page', 'en-US', { type: 'md', content: '# hi' })
        .expect(403)
      expect(res.body.message).toMatch(/cli/i)
      await fx.as(cli).put('repo/page', 'en-US', { type: 'md', content: '# hi' }).expect(200)
    })

    it('applies to deletes as well as writes', async () => {
      const refused = await fx.api.del('repo/page', 'en-US').expect(403)
      expect(refused.body.message).toMatch(/cli/i)
      // The actor the folder does accept still deletes it.
      await fx.as(cli).del('repo/page', 'en-US').expect(204)
    })

    it('lets an owner change a cli folder policy from the dashboard', async () => {
      await fx.api
        .put('locked/_index', 'en-US', { type: 'json', content: { syncSource: 'cli' } })
        .expect(200)

      // The policy binds the owner's ordinary content like anyone else's...
      await fx.api.put('locked/page', 'en-US', { type: 'md', content: '# hi' }).expect(403)

      // ...and not the document that holds the policy itself, or a folder
      // marked `cli` would lock the dashboard out of ever changing it back.
      await fx.api
        .put('locked/_index', 'en-US', {
          type: 'json',
          content: { syncSource: 'cli', searchable: false },
        })
        .expect(200)
    })

    it('refuses an editor the same change', async () => {
      const editor = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/members`)
        .set('Cookie', fx.cookie)
        .send({ email: editor.user.email, role: 'editor' })
        .expect(201)

      const res = await docs(app, editor.cookie, fx.slug, 'prod')
        .put('locked/_index', 'en-US', { type: 'json', content: { syncSource: 'any' } })
        .expect(403)
      expect(res.body.message).toMatch(/cli/i)
    })

    it('takes effect on save rather than on publish', async () => {
      // Nothing has been published in this suite at all, and the policy is
      // still binding — `effectiveSettings` reads the current version.
      const res = await fx
        .as(cli)
        .put('blog/another', 'en-US', { type: 'md', content: '# x' })
        .expect(403)
      expect(res.body.message).toMatch(/dashboard/i)
    })

    it('leaves a folder nobody has configured open to both', async () => {
      await fx.api.put('shared/page', 'en-US', { type: 'md', content: '# a' }).expect(200)
      await fx.as(cli).put('shared/page', 'en-US', { type: 'md', content: '# b' }).expect(200)
    })

    it('names a key as the author of what it wrote', async () => {
      const res = await fx.as(cli).get('shared/page', 'en-US').expect(200)
      expect(res.body.createdBy).toMatch(/^user:[0-9a-f]{24}$/)
      const versions = await fx.as(cli).versions('shared/page', 'en-US').expect(200)
      expect(versions.body.items[0].createdBy).toMatch(/^key:qk_/)
    })
  })

  describe('the order a write checks in', () => {
    let fx: Fixture
    let cli: string

    beforeAll(async () => {
      fx = await fixture()
      cli = await fx.key('content:read', 'content:write')
      await fx.api
        .put('ui/_index', 'en-US', { type: 'json', content: { syncSource: 'dashboard' } })
        .expect(200)
    })

    /**
     * A key that may not write into `ui/` must hear the same refusal whether or
     * not the document exists. Answering 404 first turns the policy into an
     * existence oracle for a folder the caller may not read the shape of, and
     * `PUT` has always checked the other way round.
     */
    it('refuses a key in a dashboard-only folder before it says whether the document exists', async () => {
      const missing = await fx.as(cli).del('ui/never-existed', 'en-US').expect(403)
      expect(missing.body.message).toBe('Folder ui/ accepts changes only from the dashboard.')

      await fx.api.put('ui/real', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      const existing = await fx.as(cli).del('ui/real', 'en-US').expect(403)
      expect(existing.body.message).toBe(missing.body.message)
    })

    /**
     * The `PUT` twin, and the reason the comment above says "a write" rather
     * than "a delete": a refusal that depends on the document's type is an
     * existence oracle too. Two probes per key — `md` and `json` — would tell
     * a barred CLI which of the folder's keys are there and what type each one
     * is, from 422s alone.
     */
    it('refuses a write to a dashboard-only folder before it says whether the document exists', async () => {
      await fx.api.put('ui/typed', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)

      const missing = await fx
        .as(cli)
        .put('ui/never-written', 'en-US', { type: 'md', content: '# hi' })
        .expect(403)
      expect(missing.body.message).toBe('Folder ui/ accepts changes only from the dashboard.')

      // The same key as a document that is there, with a type it could never
      // have: the 422 about the type is the thing the actor must not be told.
      const existing = await fx
        .as(cli)
        .put('ui/typed', 'en-US', { type: 'md', content: '# hi' })
        .expect(403)
      expect(existing.body.message).toBe(missing.body.message)
    })

    it('still answers 404 for a missing key in a folder the actor may write', async () => {
      await fx.as(cli).del('open/never-existed', 'en-US').expect(404)
    })
  })

  describe('authorisation', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { n: 1 } }).expect(200)
    })

    it('lets a read-only key read but never write', async () => {
      const read = await fx.key('content:read')
      await fx.as(read).get('landing/hero', 'en-US').expect(200)
      await fx.as(read).list().expect(200)
      await fx.as(read).versions('landing/hero', 'en-US').expect(200)

      const refused = await fx.as(read).put('landing/hero', 'en-US', { type: 'json', content: {} })
      expect(refused.status).toBe(403)
      expect(refused.body.message).toMatch(/content:write/)
      await fx.as(read).del('landing/hero', 'en-US').expect(403)
    })

    it('needs content:read even to read', async () => {
      const publishOnly = await fx.key('content:publish')
      const refused = await fx.as(publishOnly).get('landing/hero', 'en-US').expect(403)
      expect(refused.body.message).toMatch(/content:read/)
    })

    it('lets a viewer read and refuses them the write routes', async () => {
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/members`)
        .set('Cookie', fx.cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)

      const api = docs(app, viewer.cookie, fx.slug, 'prod')
      await api.get('landing/hero', 'en-US').expect(200)
      await api.put('landing/hero', 'en-US', { type: 'json', content: {} }).expect(403)
      await api.del('landing/hero', 'en-US').expect(403)
    })

    it('hides the whole environment from someone who is not a member', async () => {
      const stranger = await registerAndLogin(app)
      const api = docs(app, stranger.cookie, fx.slug, 'prod')
      await api.list().expect(404)
      await api.get('landing/hero', 'en-US').expect(404)
      await api.put('landing/hero', 'en-US', { type: 'json', content: {} }).expect(404)
    })

    it('answers 404 for an environment the project does not have', async () => {
      await docs(app, fx.cookie, fx.slug, 'nowhere').get('landing/hero', 'en-US').expect(404)
      await docs(app, fx.cookie, fx.slug, 'nowhere').list().expect(404)
    })
  })

  describe('concurrency', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('numbers two simultaneous writes 1 and 2 rather than colliding', async () => {
      const [first, second] = await Promise.all([
        fx.api.put('race/one', 'en-US', { type: 'json', content: { n: 1 } }),
        fx.api.put('race/one', 'en-US', { type: 'json', content: { n: 2 } }),
      ])
      expect([first.status, second.status]).toEqual([200, 200])

      const versions = await fx.api.versions('race/one', 'en-US', { bodies: 1 }).expect(200)
      expect(versions.body.items.map((v: { number: number }) => v.number)).toEqual([2, 1])
      // And the hashes are of the two bodies that were sent, in some order.
      expect(
        new Set(versions.body.items.map((v: { content: { n: number } }) => v.content.n)),
      ).toEqual(new Set([1, 2]))
    })

    it('keeps a single version when both writers send the same body', async () => {
      const results = await Promise.all([
        fx.api.put('race/same', 'en-US', { type: 'json', content: { n: 1 } }),
        fx.api.put('race/same', 'en-US', { type: 'json', content: { n: 1 } }),
      ])
      expect(results.map((r) => r.status)).toEqual([200, 200])

      const versions = await fx.api.versions('race/same', 'en-US').expect(200)
      expect(versions.body.items.map((v: { number: number }) => v.number)).toEqual([1])
    })

    it('answers 409 when a save has lost the race as often as it may', async () => {
      const connection = app.get<Connection>(getConnectionToken())
      // A duplicate key on the unique `(documentId, number)` index — the error
      // two writers appending to one document actually collide on, and the one
      // the driver's `withTransaction` does *not* retry, because a duplicate
      // key carries no `TransientTransactionError` label.
      const losing = {
        withTransaction: () =>
          Promise.reject(
            Object.assign(new Error('E11000 duplicate key error collection: document_versions'), {
              code: 11000,
              keyPattern: { documentId: 1, number: -1 },
            }),
          ),
        endSession: () => Promise.resolve(),
      } as unknown as ClientSession
      const sessions = jest
        .spyOn(connection, 'startSession')
        .mockImplementation(() => Promise.resolve(losing))

      try {
        const res = await fx.api
          .put('race/hopeless', 'en-US', { type: 'json', content: {} })
          .expect(409)
        // Nothing is wrong with the request, so it is not a 500 and there is
        // nothing to put under a `fields` map: just the instruction that helps.
        expect(res.body).toEqual({ error: 'conflict', message: SAVE_RACE_LOST })
        expect(sessions).toHaveBeenCalledTimes(MAX_ATTEMPTS)
      } finally {
        sessions.mockRestore()
      }
    })
  })

  /**
   * `mode` on a save (design §6.3): what `put_document` asks for, through the
   * service, because no HTTP route takes it — a `PUT` is an upsert, as it
   * always was.
   */
  describe('a save’s mode', () => {
    let api: DocumentsClient
    let ctx: ContentContext
    let documents: DocumentsService

    beforeAll(async () => {
      // Not `fixture()`: the context needs the owner's id, which it drops.
      const owner = await registerAndLogin(app)
      const project = await createProject(app, owner.cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US'],
      })
      api = docs(app, owner.cookie, project.slug, 'prod')
      const stored = await app.get(ProjectsService).bySlug(project.slug)
      ctx = {
        project: stored!,
        environment: await app.get(EnvironmentsService).byKey(project.id, 'prod'),
        actor: { kind: 'user', userId: owner.user.id, via: 'session' },
        role: 'owner',
      }
      documents = app.get(DocumentsService)
    })

    const save = (key: string, mode: WriteMode | undefined, content: unknown) =>
      documents.upsert(ctx, { key, locale: 'en-US', type: 'json', content, mode })

    it('creates only what is not there, updates only what is, and upserts either way', async () => {
      expect((await save('mode/page', 'create', { n: 1 })).version).toBe(1)
      await expect(save('mode/page', 'create', { n: 2 })).rejects.toMatchObject({
        status: 409,
        response: { error: 'conflict', message: DOCUMENT_EXISTS },
      })
      await expect(save('mode/missing', 'update', { n: 1 })).rejects.toMatchObject({
        status: 404,
        message: 'No such document.',
      })
      await api.get('mode/missing', 'en-US').expect(404)
      expect((await save('mode/page', 'update', { n: 2 })).version).toBe(2)
      // Left out, a save is the upsert it has always been, both ways.
      expect((await save('mode/page', undefined, { n: 3 })).version).toBe(3)
      expect((await save('mode/other', 'upsert', { n: 1 })).version).toBe(1)

      // A deleted document is not there: a create revives it, an update is
      // told it does not exist.
      await api.del('mode/page', 'en-US').expect(204)
      await expect(save('mode/page', 'update', { n: 4 })).rejects.toMatchObject({ status: 404 })
      expect((await save('mode/page', 'create', { n: 4 })).version).toBe(4)
    })

    it('lets exactly one of two simultaneous creates through', async () => {
      const outcomes = await Promise.allSettled([
        save('mode/race', 'create', { n: 1 }),
        save('mode/race', 'create', { n: 2 }),
      ])
      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected'])
      const refused = outcomes.find((outcome) => outcome.status === 'rejected')
      expect(refused).toMatchObject({ reason: { status: 409 } })

      const versions = await api.versions('mode/race', 'en-US').expect(200)
      expect(versions.body.items).toHaveLength(1)
    })
  })

  /**
   * Optimistic concurrency, from the one client that has a person waiting on it.
   *
   * The editor holds a `contentHash` from the moment it opened the document;
   * `If-Match` is how it says so, and the only way a save can be refused for
   * being late rather than silently winning over somebody else's work.
   */
  describe('If-Match on a save', () => {
    let fx: Fixture
    const key = 'landing/concurrent'

    beforeAll(async () => {
      fx = await fixture()
    })

    const put = (body: PutDocumentBody) => fx.api.put(key, 'en-US', body)

    it('saves when the header names the version the editor was holding', async () => {
      const first = await put({ type: 'json', content: { v: 1 } }).expect(200)
      const res = await put({ type: 'json', content: { v: 2 } })
        .set('If-Match', `W/"${first.body.contentHash}"`)
        .expect(200)
      expect(res.body.version).toBe(2)
    })

    it('refuses when somebody else has saved since', async () => {
      const stale = (await put({ type: 'json', content: { v: 3 } }).expect(200)).body.contentHash
      await put({ type: 'json', content: { v: 4 } }).expect(200)

      const res = await put({ type: 'json', content: { v: 5 } })
        .set('If-Match', `W/"${stale}"`)
        .expect(409)
      // The exact message, not merely a 409: a lost race answers the same status
      // with `SAVE_RACE_LOST`, so anything looser would still pass on the day
      // the `If-Match` branch stopped existing.
      expect(res.body).toEqual({ error: 'conflict', message: HEAD_MOVED })

      // Nothing was written: the head is still what the other writer left.
      const head = await fx.api.get(key, 'en-US').expect(200)
      expect(head.body.content).toEqual({ v: 4 })
      expect(head.body.version).toBe(4)
    })

    it('refuses a header naming a document that does not exist yet', async () => {
      await fx.api
        .put('landing/brand-new', 'en-US', { type: 'json', content: { v: 1 } })
        .set('If-Match', `W/"${'a'.repeat(64)}"`)
        .expect(409)
      // And the refusal created nothing on the way past.
      await fx.api.get('landing/brand-new', 'en-US').expect(404)
    })

    /**
     * 422 rather than a 409, and before the transaction: a validator this API
     * could not have issued is a request to fix rather than a race to retry,
     * and telling a client to "reload and try again" would send it round a loop
     * that can never end.
     */
    it('refuses a header this API could never have issued', async () => {
      const res = await put({ type: 'json', content: { v: 6 } })
        .set('If-Match', 'not-an-etag')
        .expect(422)
      expect(res.body.error).toBe('validation_failed')
      expect(res.body.fields._form).toBe(BAD_IF_MATCH)

      // Refused before anything was read, so the head has not moved.
      const head = await fx.api.get(key, 'en-US').expect(200)
      expect(head.body.content).toEqual({ v: 4 })
    })

    it('refuses `*`, which asks a question a save cannot answer', async () => {
      await put({ type: 'json', content: { v: 6 } })
        .set('If-Match', '*')
        .expect(422)
    })

    it('behaves exactly as before when the header is absent', async () => {
      const res = await put({ type: 'json', content: { v: 7 } }).expect(200)
      expect(res.body.content).toEqual({ v: 7 })
    })

    /**
     * A delete is the head moving, so a header naming what the document held
     * before it must not quietly bring the document back.
     *
     * The editor's copy is not stale in the usual sense — its hash really is
     * the last one this key had — but to every reader the document is a 404,
     * and a save that revived it would be the one surprise the header exists to
     * prevent. The route says a document that does not exist is never the head;
     * a deleted one does not exist.
     */
    it('refuses a header naming a document somebody has since deleted', async () => {
      const deletedKey = 'landing/deleted-under-me'
      const held = (
        await fx.api.put(deletedKey, 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      ).body.contentHash
      await fx.api.del(deletedKey, 'en-US').expect(204)

      const res = await fx.api
        .put(deletedKey, 'en-US', { type: 'json', content: { v: 2 } })
        .set('If-Match', `W/"${held}"`)
        .expect(409)
      expect(res.body).toEqual({ error: 'conflict', message: HEAD_MOVED })

      // Nothing was revived on the way past.
      await fx.api.get(deletedKey, 'en-US').expect(404)

      // And the header-less save still revives, exactly as it always has.
      const revived = await fx.api
        .put(deletedKey, 'en-US', { type: 'json', content: { v: 2 } })
        .expect(200)
      expect(revived.body.content).toEqual({ v: 2 })
      await fx.api.get(deletedKey, 'en-US').expect(200)
    })

    /**
     * The case a dashboard autosave hits constantly: the header is right and
     * there is nothing to append.
     *
     * The check sits above the `appended` decision and must not disturb it — a
     * conditional save of unchanged content is still a no-op, and metadata sent
     * with it is still applied.
     */
    it('leaves a matching header’s no-op a no-op, metadata included', async () => {
      const noop = 'landing/conditional-noop'
      const first = await fx.api.put(noop, 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      const etag = `W/"${first.body.contentHash}"`

      const again = await fx.api
        .put(noop, 'en-US', { type: 'json', content: { v: 1 } })
        .set('If-Match', etag)
        .expect(200)
      expect(again.body.version).toBe(1)

      const titled = await fx.api
        .put(noop, 'en-US', { type: 'json', content: { v: 1 }, title: 'Unchanged' })
        .set('If-Match', etag)
        .expect(200)
      expect(titled.body.title).toBe('Unchanged')
      expect(titled.body.version).toBe(1)
      expect(titled.body.contentHash).toBe(first.body.contentHash)
    })
  })

  it('reports no promotion origin on a version an ordinary save wrote', async () => {
    const fx = await fixture()
    await fx.api
      .put('landing/hero', 'en-US', { type: 'json', content: { headline: 'One' } })
      .expect(200)

    const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)

    expect(versions.body.items).toHaveLength(1)
    // Additive and `null` by absence: every version written before this field
    // existed reads the same as one a save writes today.
    expect(versions.body.items[0].promotedFrom).toBeNull()
  })
})
