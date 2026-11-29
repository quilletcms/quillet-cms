import type { INestApplication } from '@nestjs/common'
import {
  BAD_LAKE_KEY,
  BAD_LAKE_NAME,
  BAD_LAKE_PATH,
  LAKE_DEFAULT_LOCALE_ONLY,
  LAKE_FIELD_IS_REFERENCE,
  LAKE_HAS_NO_SCHEMA,
  LAKE_IS_JSON,
  LAKE_PATH_TOO_DEEP,
  LAKE_PATH_TOO_LONG,
  RESERVED_PATH_SEGMENT,
  TOO_MANY_LAKE_FIELDS,
  lakeCannotHold,
  lakePathInsideCopy,
} from '../src/documents/lake-rules'
import request from 'supertest'
import { SOURCE_NOT_REVIEWED } from '../src/documents/translations.service'
import { RESERVED_REFERENCE } from '../src/schemas/references'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  seedDocument,
  sync,
  type DeliveryClient,
  type DocumentsClient,
  type PutDocumentBody,
  type SyncClient,
} from './helpers/factory'
import { seedLakeProject, type LakeFixture } from './helpers/lakes'
import { countQueries } from './helpers/queries'
import { withTestApp, type TestApp } from './setup'

/** A component a folder can default to, so the default has something to bind. */
const HERO = {
  type: 'object',
  properties: { headline: { type: 'string' } },
  required: ['headline'],
  additionalProperties: false,
}

/** A lake of `count` fields, each pointing at a copy of its own. */
function lakeOf(count: number): Record<string, { $ref: string }> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, { $ref: `c/k${i}` }]))
}

describe('data lakes, end to end', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  describe('writing a data lake', () => {
    let cookie: string[]
    let slug: string
    let api: DocumentsClient
    let pushing: SyncClient

    // One project for the whole block: the tests read as one author's session.
    beforeAll(async () => {
      cookie = (await registerAndLogin(app)).cookie
      const project = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US', 'uk-UA', 'de-DE'],
      })
      slug = project.slug
      api = docs(app, cookie, project.slug, 'prod')
      pushing = sync(app, cookie, project.slug, 'prod')
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      await api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)
    })

    it('saves the design’s lake, holding a copy that does not exist yet', async () => {
      await api
        .put('_lakes/checkout-errors', 'en-US', {
          type: 'json',
          title: 'Checkout errors',
          content: {
            done: { $ref: 'common/done' },
            cardDeclined: { $ref: 'errors/card-declined' },
            expired: { $ref: 'errors/expired' },
          },
        })
        .expect(200)
      // Whatever else the block has saved by now, the listing holds the lake and
      // nothing from outside the folder.
      const listed = await api.list({ prefix: '_lakes/' }).expect(200)
      const keys: string[] = listed.body.items.map((i: { key: string }) => i.key)
      expect(keys).toContain('_lakes/checkout-errors')
      expect(keys.filter((key) => !key.startsWith('_lakes/'))).toEqual([])
    })

    it.each<[string, string, PutDocumentBody, Record<string, string>]>([
      ['_lakes/a/b', 'en-US', { type: 'json', content: {} }, { key: BAD_LAKE_KEY }],
      ['_lakes/x', 'en-US', { type: 'text', content: 'x' }, { type: LAKE_IS_JSON }],
      ['_lakes/x', 'uk-UA', { type: 'json', content: {} }, { locale: LAKE_DEFAULT_LOCALE_ONLY }],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: {}, schema: 'hero' },
        { schema: LAKE_HAS_NO_SCHEMA },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { done: 'Done' } },
        { 'content.done': LAKE_FIELD_IS_REFERENCE },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { 'card declined': { $ref: 'a/b' } } },
        { 'content.card declined': BAD_LAKE_PATH },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { 'a.b.c.d.e.f.g.h.i': { $ref: 'a/b' } } },
        { 'content.a.b.c.d.e.f.g.h.i': LAKE_PATH_TOO_DEEP },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { ['a'.repeat(257)]: { $ref: 'a/b' } } },
        { [`content.${'a'.repeat(257)}`]: LAKE_PATH_TOO_LONG },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { 'errors.__proto__': { $ref: 'a/b' } } },
        { 'content.errors.__proto__': RESERVED_PATH_SEGMENT },
      ],
      [
        '_lakes/x',
        'en-US',
        {
          type: 'json',
          content: { errors: { $ref: 'a/b' }, 'errors.card-declined': { $ref: 'a/b' } },
        },
        { 'content.errors.card-declined': lakePathInsideCopy('errors.card-declined', 'errors') },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { s: { $ref: '_schemas/hero' } } },
        { 'content.s': lakeCannotHold('_schemas/hero') },
      ],
    ])('refuses %s in %s with a 422 naming the field', async (key, locale, body, fields) => {
      const res = await api.put(key, locale, body).expect(422)
      expect(res.body.fields).toEqual(fields)
    })

    // Sent as raw JSON: an object literal in the test would set a prototype,
    // and the body would arrive without the field it is about.
    it('refuses a field named __proto__, by its own name', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/projects/${slug}/envs/prod/documents/_lakes/proto?locale=en-US`)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/json')
        .send('{"type":"json","content":{"__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}}')
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.__proto__': RESERVED_PATH_SEGMENT })
    })

    it('saves a nested lake and reads it back as stored, dotted names and all', async () => {
      const content = {
        'errors.card-declined': { $ref: 'errors/card-declined' },
        'general.buttons.add': { $ref: 'general/buttons/add' },
        done: { $ref: 'common/done' },
      }
      await api.put('_lakes/nested', 'en-US', { type: 'json', content }).expect(200)
      const read = await api.get('_lakes/nested', 'en-US').expect(200)
      expect(read.body.content).toEqual(content)
      expect(Object.keys(read.body.content)).toEqual(Object.keys(content))
    })

    it('still saves a lake of 1.4.0 field names', async () => {
      await api
        .put('_lakes/flat', 'en-US', {
          type: 'json',
          content: {
            cardDeclined: { $ref: 'errors/card-declined' },
            _private: { $ref: 'common/done' },
            ['a'.repeat(64)]: { $ref: 'common/done' },
          },
        })
        .expect(200)
    })

    it('refuses the 10001st field and accepts the 10000th', async () => {
      const refused = await api
        .put('_lakes/wide', 'en-US', { type: 'json', content: lakeOf(10001) })
        .expect(422)
      expect(refused.body.fields).toEqual({ content: TOO_MANY_LAKE_FIELDS })
      await api.put('_lakes/wide', 'en-US', { type: 'json', content: lakeOf(10000) }).expect(200)
    })

    it('applies the same rules to every entry of a push', async () => {
      const res = await pushing
        .bulk({ documents: [{ key: '_lakes/x', type: 'json', content: { done: 'Done' } }] })
        .expect(422)
      expect(res.body.fields).toEqual({ 'documents.0.content.done': LAKE_FIELD_IS_REFERENCE })
    })

    it('refuses a copy inside a copy in a push, by entry', async () => {
      const res = await pushing
        .bulk({
          documents: [
            {
              key: '_lakes/x',
              type: 'json',
              content: { errors: { $ref: 'a/b' }, 'errors.card-declined': { $ref: 'a/b' } },
            },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.content.errors.card-declined': lakePathInsideCopy(
          'errors.card-declined',
          'errors',
        ),
      })
    })

    it('ignores a root defaultSchema: a folder default is inert under _lakes/', async () => {
      await api
        .put('_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      try {
        const saved = await api
          .put('_lakes/buttons', 'en-US', {
            type: 'json',
            content: { ok: { $ref: 'common/done' } },
          })
          .expect(200)
        expect(saved.body.effectiveSchema).toBeNull()
      } finally {
        // Every later test writes outside `_lakes/`, where this default binds.
        await api.del('_index', 'en-US').expect(204)
      }
    })

    it('refuses a document that references a lake', async () => {
      const res = await api
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { l: { $ref: '_lakes/checkout-errors' } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.l': RESERVED_REFERENCE })
    })

    // The CLI's pull asks for every folder's `_index` in every locale, and
    // reads a 404 as "none": a 422 here would stop a pull of `_lakes/`.
    it('answers 404 for the folder’s own _index, in every locale', async () => {
      await api.get('_lakes/_index', 'en-US').expect(404)
      await api.get('_lakes/_index', 'uk-UA').expect(404)
    })
  })

  describe('where a lake is not', () => {
    /** The design's lake: one copy translated, one in English only, one never written. */
    const CHECKOUT_ERRORS = {
      done: { $ref: 'common/done' },
      cardDeclined: { $ref: 'errors/card-declined' },
      expired: { $ref: 'errors/expired' },
    }

    type Fixture = { cookie: string[]; slug: string; api: DocumentsClient }

    /** A project holding only `common/done`, in both locales, and the lake. */
    async function fixture(): Promise<Fixture> {
      const { cookie } = await registerAndLogin(app)
      const project = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US', 'uk-UA'],
      })
      const api = docs(app, cookie, project.slug, 'prod')
      await api.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
      await api.put('common/done', 'uk-UA', { type: 'text', content: 'Готово' }).expect(200)
      await api
        .put('_lakes/checkout-errors', 'en-US', { type: 'json', content: CHECKOUT_ERRORS })
        .expect(200)
      return { cookie, slug: project.slug, api }
    }

    let shared: Fixture
    let published: DeliveryClient

    beforeAll(async () => {
      shared = await fixture()
      await shared.api
        .put('errors/card-declined', 'en-US', { type: 'text', content: 'Card declined' })
        .expect(200)
      await shared.api
        .publish([
          { key: 'common/done', locale: 'en-US' },
          { key: 'common/done', locale: 'uk-UA' },
          { key: 'errors/card-declined', locale: 'en-US' },
          { key: '_lakes/checkout-errors', locale: 'en-US' },
        ])
        .expect(200)
      const key = await createKey(app, shared.cookie, shared.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      published = delivery(app, shared.slug, 'prod', basicAuth(key.keyId, key.secret))
    })

    const workQueue = (view: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/projects/${shared.slug}/envs/prod/work-queue?view=${view}`)
        .set('Cookie', shared.cookie)
    const translations = (key: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/projects/${shared.slug}/envs/prod/translations/${key}`)
        .set('Cookie', shared.cookie)

    it('is never served as content, and never listed', async () => {
      await published.content('_lakes/checkout-errors').expect(404)
      const all = await published.list({ depth: 10 }).expect(200)
      expect(JSON.stringify(all.body)).not.toContain('_lakes')
      const under = await published.list({ prefix: '_lakes/' }).expect(200)
      expect(under.body.items).toEqual([])
    })

    it('is not unfinished work, and has no translations', async () => {
      const queue = await workQueue('missing').expect(200)
      expect(queue.body.items.map((i: { key: string }) => i.key)).not.toContain(
        '_lakes/checkout-errors',
      )
      await translations('_lakes/checkout-errors').expect(404)
    })

    it('refuses to move the default locale while a lake exists, naming it', async () => {
      // Its own project, so the lake is the only binding there is to move.
      const fresh = await fixture()
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/projects/${fresh.slug}`)
        .set('Cookie', fresh.cookie)
        .send({ defaultLocale: 'uk-UA' })
        .expect(409)
      expect(res.body.error).toBe('in_use')
      expect(res.body.usedBy).toContainEqual(
        expect.objectContaining({ key: '_lakes/checkout-errors' }),
      )
    })
  })

  describe('the fields route', () => {
    let cookie: string[]
    let slug: string
    let projectId: string
    let envId: string
    let api: DocumentsClient

    /** A text copy longer than a preview, so the cut can be seen. */
    const LONG = 'x'.repeat(150)

    // The shared fixture, plus `errors/expired` as an en-US draft and a long
    // copy in `landing`. The tests run in order: two of them save on top.
    beforeAll(async () => {
      cookie = (await registerAndLogin(app)).cookie
      const fx = await seedLakeProject(app, cookie)
      slug = fx.slug
      projectId = fx.projectId
      envId = fx.envId
      api = fx.api
      await api.put('errors/expired', 'en-US', { type: 'text', content: 'Expired' }).expect(200)
      await api.put('long/one', 'en-US', { type: 'text', content: LONG }).expect(200)
      await api.publish([{ key: 'long/one', locale: 'en-US' }]).expect(200)
      await api
        .put('_lakes/landing', 'en-US', {
          type: 'json',
          content: {
            hero: { $ref: 'copy/hero' },
            again: { $ref: 'copy/hero' },
            long: { $ref: 'long/one' },
          },
        })
        .expect(200)
    }, 60_000)

    it('answers each field’s four states, per project locale', async () => {
      const res = await api.lakeFields('checkout-errors').expect(200)
      expect(res.body).toMatchObject({ name: 'checkout-errors', version: 1, publishedVersion: 1 })
      const [done, card, expired] = res.body.fields
      expect(done).toEqual({
        name: 'done',
        key: 'common/done',
        exists: true,
        type: 'text',
        title: null,
        locales: {
          'en-US': { state: 'published', preview: 'Done' },
          'uk-UA': { state: 'published', preview: 'Готово' },
          'de-DE': { state: 'inherited', preview: 'Done' },
        },
      })
      expect(card.locales['uk-UA']).toEqual({ state: 'inherited', preview: 'Card declined' })
      expect(expired.locales).toEqual({
        'en-US': { state: 'draft' },
        'uk-UA': { state: 'missing' },
        'de-DE': { state: 'missing' },
      })
    })

    it('says draft for a translation saved but not published, previewing what delivery serves', async () => {
      await api
        .put('errors/card-declined', 'uk-UA', { type: 'text', content: 'Картку відхилено' })
        .expect(200)
      const card = (await api.lakeFields('checkout-errors').expect(200)).body.fields[1]
      expect(card.locales['uk-UA']).toEqual({ state: 'draft', preview: 'Card declined' })
    })

    it('reads the draft head of the lake, and marks a copy that does not exist', async () => {
      await api
        .put('_lakes/checkout-errors', 'en-US', {
          type: 'json',
          content: { gone: { $ref: 'no/such' } },
        })
        .expect(200)
      const res = await api.lakeFields('checkout-errors').expect(200)
      expect(res.body).toMatchObject({ version: 2, publishedVersion: 1 })
      expect(res.body.fields).toEqual([
        { name: 'gone', key: 'no/such', exists: false, type: null, title: null, locales: {} },
      ])
    })

    it('omits the preview of a json copy and cuts a long one to 120', async () => {
      const res = await api.lakeFields('landing').expect(200)
      expect(res.body).toMatchObject({ version: 2, publishedVersion: 1 })
      const [hero, again, long] = res.body.fields
      expect(hero).toEqual({
        name: 'hero',
        key: 'copy/hero',
        exists: true,
        type: 'json',
        title: null,
        locales: {
          'en-US': { state: 'published' },
          'uk-UA': { state: 'published' },
          'de-DE': { state: 'inherited' },
        },
      })
      expect(again).toEqual({ ...hero, name: 'again' })
      expect(long.locales['en-US']).toEqual({ state: 'published', preview: 'x'.repeat(120) })
      expect(long.locales['de-DE']).toEqual({ state: 'inherited', preview: 'x'.repeat(120) })
    })

    it('names each field by its path, in stored order', async () => {
      await api
        .put('_lakes/paths', 'en-US', {
          type: 'json',
          content: {
            'errors.card-declined': { $ref: 'errors/card-declined' },
            done: { $ref: 'common/done' },
            'errors.expired': { $ref: 'errors/expired' },
          },
        })
        .expect(200)
      const res = await api.lakeFields('paths').expect(200)
      expect(res.body.fields.map((f: { name: string; key: string }) => [f.name, f.key])).toEqual([
        ['errors.card-declined', 'errors/card-declined'],
        ['done', 'common/done'],
        ['errors.expired', 'errors/expired'],
      ])
    })

    it('answers 404 for an unknown lake and 422 for a bad name', async () => {
      expect((await api.lakeFields('nope').expect(404)).body.message).toBe('No such document.')
      const bad = await api.lakeFields('Bad_Name').expect(422)
      expect(bad.body.message).toBe('Could not read the data lake.')
      expect(bad.body.fields).toEqual({ name: BAD_LAKE_NAME })
    })

    it('reads a stored lake that breaks the rules with the bad entries left out, not a 500', async () => {
      await seedDocument(app, {
        projectId,
        envId,
        key: '_lakes/broken',
        content: {
          ok: { $ref: 'common/done' },
          'Bad Name': { $ref: 'common/done' },
          text: 'Done',
          reserved: { $ref: '_schemas/hero' },
        },
      })
      const res = await api.lakeFields('broken').expect(200)
      expect(res.body.fields.map((f: { name: string }) => f.name)).toEqual(['ok', 'reserved'])
      expect(res.body.fields[0]).toMatchObject({ key: 'common/done', exists: true })
      expect(res.body.fields[1]).toEqual({
        name: 'reserved',
        key: '_schemas/hero',
        exists: false,
        type: null,
        title: null,
        locales: {},
      })
    })

    it('reads a lake of thirty copies from the queries a lake of two takes', async () => {
      const keys = Array.from({ length: 30 }, (_, i) => `wide/k${i}`)
      await sync(app, cookie, slug, 'prod')
        .bulk({
          documents: keys.map((key) => ({ key, type: 'text', content: key })),
        })
        .expect(200)
      const lakeOver = (some: string[]) =>
        Object.fromEntries(some.map((key, i) => [`f${i}`, { $ref: key }]))
      await api
        .put('_lakes/narrow', 'en-US', { type: 'json', content: lakeOver(keys.slice(0, 2)) })
        .expect(200)
      await api.put('_lakes/wide', 'en-US', { type: 'json', content: lakeOver(keys) }).expect(200)

      // One call first, so whatever the guards cache is warm for both counts.
      await api.lakeFields('narrow').expect(200)
      const narrow = await countQueries(app, () => api.lakeFields('narrow').expect(200))
      const wide = await countQueries(app, () => api.lakeFields('wide').expect(200))
      expect(wide).toBe(narrow)
    })

    // A json copy has no preview, so its versions are never read: the one
    // query a lake of published text copies spends on their bodies is the
    // query a lake of published json copies does not make.
    it('reads no version of a json copy, which it never previews', async () => {
      const text = ['bodies/t0', 'bodies/t1']
      const json = ['bodies/j0', 'bodies/j1']
      await sync(app, cookie, slug, 'prod')
        .bulk({
          documents: [
            ...text.map((key) => ({ key, type: 'text', content: key })),
            ...json.map((key) => ({ key, type: 'json', content: { key } })),
          ],
        })
        .expect(200)
      await api.publish([...text, ...json].map((key) => ({ key, locale: 'en-US' }))).expect(200)
      const lakeOver = (some: string[]) =>
        Object.fromEntries(some.map((key, i) => [`f${i}`, { $ref: key }]))
      await api
        .put('_lakes/of-text', 'en-US', { type: 'json', content: lakeOver(text) })
        .expect(200)
      await api
        .put('_lakes/of-json', 'en-US', { type: 'json', content: lakeOver(json) })
        .expect(200)

      await api.lakeFields('of-text').expect(200)
      const ofText = await countQueries(app, () => api.lakeFields('of-text').expect(200))
      const ofJson = await countQueries(app, () => api.lakeFields('of-json').expect(200))
      expect(ofJson).toBe(ofText - 1)
    })

    it('is readable by a viewer and a cli key, and by no delivery key', async () => {
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/members`)
        .set('Cookie', cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      await docs(app, viewer.cookie, slug, 'prod').lakeFields('landing').expect(200)

      const cli = await createKey(app, cookie, slug, { kind: 'cli', scopes: ['content:read'] })
      await docs(app, basicAuth(cli.keyId, cli.secret), slug, 'prod')
        .lakeFields('landing')
        .expect(200)

      const key = await createKey(app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      await docs(app, basicAuth(key.keyId, key.secret), slug, 'prod')
        .lakeFields('landing')
        .expect(403)
    })
  })

  // §10: a lake is a document, so what keys on documents and their references
  // works for it with no lake code. One proof each, on the shared fixture. The
  // tests run in order: the nested referrer test adds the draft `_lakes/site`,
  // the reuse test adds `_lakes/buttons`, and the delete test, last, empties
  // every lake holding `common/done`.
  describe('what travels for free', () => {
    let cookie: string[]
    let fx: LakeFixture

    beforeAll(async () => {
      cookie = (await registerAndLogin(app)).cookie
      fx = await seedLakeProject(app, cookie)
    }, 60_000)

    /** The "Used by" read. */
    const references = (key: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/projects/${fx.slug}/envs/prod/references/${key}`)
        .set('Cookie', cookie)
    /** What a publish of one document in one locale would change. */
    const impact = (key: string, locale: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/projects/${fx.slug}/envs/prod/publish-impact/${key}?locale=${locale}`)
        .set('Cookie', cookie)
    /** The request the translations suite's review helper sends. */
    const review = (key: string, locale: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/envs/prod/translations/${key}/review?locale=${locale}`)
        .set('Cookie', cookie)
        .send({ sourceVersion: 1, version: 1 })

    it('lists a lake as a referrer, with the field’s path as the path', async () => {
      const res = await references('common/done').expect(200)
      expect(res.body.usedBy).toContainEqual(
        expect.objectContaining({ key: '_lakes/checkout-errors', path: 'done' }),
      )
    })

    it('lists a nested lake as a referrer, with the field’s path as the path', async () => {
      await fx.api
        .put('_lakes/site', 'en-US', {
          type: 'json',
          content: { 'general.buttons.done': { $ref: 'common/done' } },
        })
        .expect(200)
      const res = await references('common/done').expect(200)
      expect(res.body.usedBy).toContainEqual(
        expect.objectContaining({ key: '_lakes/site', path: 'general.buttons.done' }),
      )
    })

    it('names the published lakes a copy’s publish will change, and no draft-only lake', async () => {
      await fx.api
        .put('_lakes/draft-only', 'en-US', {
          type: 'json',
          content: { d: { $ref: 'common/done' } },
        })
        .expect(200)
      const res = await impact('common/done', 'uk-UA').expect(200)
      expect(res.body.affects).toContainEqual({ key: '_lakes/checkout-errors', locale: 'uk-UA' })
      // `affects` reads published bodies: a lake never published changes nothing.
      expect(res.body.affects).not.toContainEqual(
        expect.objectContaining({ key: '_lakes/draft-only' }),
      )
      // Gone again, so the delete test below meets only the holders it sets up.
      await fx.api.del('_lakes/draft-only', 'en-US').expect(204)
    })

    // In the default locale, where a lake does exist: an ordinary document is
    // refused there as the source locale, so only the lake rule can answer 404.
    it('answers the review route 404 for a lake, where a document gets the source-locale refusal', async () => {
      const lake = await review('_lakes/checkout-errors', 'en-US').expect(404)
      expect(lake.body).toEqual({ error: 'not_found', message: 'No such document.' })
      const document = await review('copy/hero', 'en-US').expect(422)
      expect(document.body.fields).toEqual({ locale: SOURCE_NOT_REVIEWED })
    })

    // Success criterion 3.
    it('serves one copy in two lakes under two names, and still on its own', async () => {
      await fx.api
        .put('_lakes/buttons', 'en-US', { type: 'json', content: { ok: { $ref: 'common/done' } } })
        .expect(200)
      await fx.api.publish([{ key: '_lakes/buttons', locale: 'en-US' }]).expect(200)
      expect((await fx.d.lake('buttons', { locale: 'uk-UA' }).expect(200)).body.fields.ok).toBe(
        'Готово',
      )
      expect(
        (await fx.d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)).body.fields.done,
      ).toBe('Готово')
      expect(
        (await fx.d.content('common/done', { locale: 'uk-UA' }).expect(200)).body.content,
      ).toBe('Готово')
    })

    it('refuses to delete a copy a draft lake holds, naming the lake', async () => {
      await fx.api
        .put('_lakes/draft-holder', 'en-US', {
          type: 'json',
          content: { x: { $ref: 'common/done' } },
        })
        .expect(200)
      // The other holders emptied first, so this draft is all that is left.
      for (const holder of ['_lakes/checkout-errors', '_lakes/buttons', '_lakes/site']) {
        await fx.api.put(holder, 'en-US', { type: 'json', content: {} }).expect(200)
      }
      const res = await fx.api.del('common/done').expect(409)
      expect(res.body).toMatchObject({
        error: 'in_use',
        usedBy: [{ key: '_lakes/draft-holder', locale: 'en-US' }],
      })

      // The guard reads the lake's current version, so saving the field away frees the copy.
      await fx.api.put('_lakes/draft-holder', 'en-US', { type: 'json', content: {} }).expect(200)
      await fx.api.del('common/done').expect(204)
    })

    it('treats a published _lakes/_index as folder settings, listing nothing under it', async () => {
      // Its own project, so the folder settings touch no other lake. A real
      // lake beside the settings, so there is something the listing must drop.
      const project = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US', 'uk-UA'],
      })
      const api = docs(app, cookie, project.slug, 'prod')
      await api.put('c/a', 'en-US', { type: 'text', content: 'A' }).expect(200)
      await api
        .put('_lakes/x', 'en-US', { type: 'json', content: { a: { $ref: 'c/a' } } })
        .expect(200)
      await api
        .put('_lakes/_index', 'en-US', { type: 'json', content: { title: 'Lakes', order: 9 } })
        .expect(200)
      await api
        .put('_schemas/_index', 'en-US', { type: 'json', content: { title: 'Schemas', order: 9 } })
        .expect(200)
      await api
        .publish([
          { key: 'c/a', locale: 'en-US' },
          { key: '_lakes/x', locale: 'en-US' },
          { key: '_lakes/_index', locale: 'en-US' },
          { key: '_schemas/_index', locale: 'en-US' },
        ])
        .expect(200)
      const key = await createKey(app, cookie, project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const d = delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))

      // A leaked lake would show as an item here, and as a `_lakes/` folder at the root.
      const lakes = await d.list({ prefix: '_lakes/' }).expect(200)
      expect(lakes.body.items).toEqual([])
      const root = await d.list().expect(200)
      expect(JSON.stringify(root.body.folders)).not.toContain('_lakes')
      // The folder's own settings still come back as `folder`, exactly as
      // `_schemas/_index` does today: the reserved folder is described, its documents are not.
      const folder = { title: 'Lakes', description: null, order: 9 }
      expect(lakes.body).toEqual({
        prefix: '_lakes/',
        locale: 'en-US',
        folder,
        folders: [],
        items: [],
      })
      const schemas = await d.list({ prefix: '_schemas/' }).expect(200)
      expect(schemas.body).toEqual({
        prefix: '_schemas/',
        locale: 'en-US',
        folder: { ...folder, title: 'Schemas' },
        folders: [],
        items: [],
      })
    })
  })
})
