import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** Three fields: one translatable, one shared across locales, one optional. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    sku: { type: 'string', 'x-quillet': { translatable: false } },
    body: { type: 'string' },
  },
  required: ['title'],
  additionalProperties: false,
}

type Fixture = {
  api: DocumentsClient
  cookie: string[]
  slug: string
  key: (...scopes: string[]) => Promise<string>
}

type Item = {
  key: string
  locale: string
  title: string | null
  type: string
  effectiveSchema: string | null
  version: number | null
  publishedVersion: number | null
  updatedAt: string | null
  state: string
  fallbacks: string[]
  review: { reason: string | null; needed: boolean } | null
}

describe('the editorial work queue', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function project(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const created = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const api = docs(app, cookie, created.slug, 'prod')
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    // Live, because a publish refuses a document whose schema is not.
    await api.publish([{ key: '_schemas/page' }]).expect(200)
    return {
      api,
      cookie,
      slug: created.slug,
      key: async (...scopes) => {
        const minted = await createKey(app, cookie, created.slug, { name: 'CLI', scopes })
        return basicAuth(minted.keyId, minted.secret)
      },
    }
  }

  function queue(it: Fixture, params: Record<string, string>, cookie = it.cookie): request.Test {
    const search = new URLSearchParams(params).toString()
    return request(app.getHttpServer())
      .get(`/api/v1/projects/${it.slug}/envs/prod/work-queue?${search}`)
      .set('Cookie', cookie)
  }

  function review(it: Fixture, key: string, locale: string, body: unknown): request.Test {
    return request(app.getHttpServer())
      .post(`/api/v1/projects/${it.slug}/envs/prod/translations/${key}/review?locale=${locale}`)
      .set('Cookie', it.cookie)
      .send(body)
  }

  /**
   * Four keys, one of every kind of unfinished work:
   *
   * - `pages/a` — source live, German complete and reviewed, no French.
   * - `pages/b` — source edited since it went live, German partial, French
   *   complete but never reviewed.
   * - `pages/c` — source never published, no translations at all.
   * - `notes/x` — Markdown, English only, live.
   */
  async function seeded(): Promise<Fixture> {
    const it = await project()

    await it.api
      .put('pages/a', 'en-US', {
        type: 'json',
        content: { title: 'A', sku: 'A1', body: 'Body A' },
        title: 'A',
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('pages/a', 'de-DE', { type: 'json', content: { title: 'A de', body: 'Body A de' } })
      .expect(200)
    await it.api.publish([{ key: 'pages/a' }]).expect(200)
    await review(it, 'pages/a', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)

    await it.api
      .put('pages/b', 'en-US', {
        type: 'json',
        content: { title: 'B', sku: 'B1', body: 'Body B' },
        title: 'B',
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/b' }]).expect(200)
    await it.api
      .put('pages/b', 'en-US', {
        type: 'json',
        content: { title: 'B', sku: 'B1', body: 'Body B2' },
      })
      .expect(200)
    await it.api.put('pages/b', 'de-DE', { type: 'json', content: { title: 'B de' } }).expect(200)
    await it.api
      .put('pages/b', 'fr-FR', { type: 'json', content: { title: 'B fr', body: 'Body B fr' } })
      .expect(200)

    await it.api
      .put('pages/c', 'en-US', {
        type: 'json',
        content: { title: 'C', sku: 'C1', body: 'Body C' },
        title: 'C',
        schema: 'page',
      })
      .expect(200)

    await it.api.put('notes/x', 'en-US', { type: 'md', content: '# X', title: 'X' }).expect(200)
    await it.api.publish([{ key: 'notes/x' }]).expect(200)

    return it
  }

  const pairs = (items: Item[], ...fields: (keyof Item)[]) =>
    items.map((item) => fields.map((field) => item[field]))

  describe('the views', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await seeded()
    })

    it('lists rows with unpublished changes, in key order, with the numbers', async () => {
      const res = await queue(fx, { view: 'unpublished' }).expect(200)
      expect(pairs(res.body.items, 'key', 'locale', 'version', 'publishedVersion')).toEqual([
        ['pages/a', 'de-DE', 1, null],
        ['pages/b', 'en-US', 2, 1],
        ['pages/b', 'de-DE', 1, null],
        ['pages/b', 'fr-FR', 1, null],
        ['pages/c', 'en-US', 1, null],
      ])
      expect(res.body.nextCursor).toBeNull()
      expect(res.body.view).toBe('unpublished')
      expect(res.body.scanned).toBe(4)
    })

    it('says what else is true of an unpublished row, so the facts stay separate', async () => {
      const res = await queue(fx, { view: 'unpublished' }).expect(200)
      const partial = res.body.items.find(
        (item: Item) => item.key === 'pages/b' && item.locale === 'de-DE',
      )
      // Completeness, review and publication are three facts about one row.
      expect(partial).toMatchObject({
        state: 'partial',
        fallbacks: ['body'],
        effectiveSchema: 'page',
        type: 'json',
      })
      expect(partial.review).toMatchObject({ needed: true, reason: 'never' })
      expect(typeof partial.updatedAt).toBe('string')
    })

    it('lists the locales each key is missing', async () => {
      const res = await queue(fx, { view: 'missing' }).expect(200)
      expect(pairs(res.body.items, 'key', 'locale', 'title')).toEqual([
        ['notes/x', 'de-DE', 'X'],
        ['notes/x', 'fr-FR', 'X'],
        ['pages/a', 'fr-FR', 'A'],
        ['pages/c', 'de-DE', 'C'],
        ['pages/c', 'fr-FR', 'C'],
      ])
      // Nothing is there to carry a version or a time of its own.
      expect(res.body.items[0]).toMatchObject({
        version: null,
        publishedVersion: null,
        updatedAt: null,
        state: 'missing',
        review: null,
        type: 'md',
      })
    })

    it('narrows a missing view to one locale', async () => {
      const res = await queue(fx, { view: 'missing', locale: 'fr-FR' }).expect(200)
      expect(pairs(res.body.items, 'key', 'locale')).toEqual([
        ['notes/x', 'fr-FR'],
        ['pages/a', 'fr-FR'],
        ['pages/c', 'fr-FR'],
      ])
    })

    it('lists partial translations with what they inherit, shared fields left out', async () => {
      const res = await queue(fx, { view: 'partial' }).expect(200)
      expect(res.body.items).toEqual([
        expect.objectContaining({
          key: 'pages/b',
          locale: 'de-DE',
          state: 'partial',
          // `sku` is shared across locales, so it is never something to supply.
          fallbacks: ['body'],
        }),
      ])
    })

    it('lists translations needing review with the reason', async () => {
      const res = await queue(fx, { view: 'needs-review' }).expect(200)
      expect(
        res.body.items.map((item: Item) => [item.key, item.locale, item.review?.reason]),
      ).toEqual([
        ['pages/b', 'de-DE', 'never'],
        ['pages/b', 'fr-FR', 'never'],
      ])
    })

    it('narrows by folder and by content type', async () => {
      const folder = await queue(fx, { view: 'missing', prefix: 'pages/' }).expect(200)
      expect(pairs(folder.body.items, 'key', 'locale')).toEqual([
        ['pages/a', 'fr-FR'],
        ['pages/c', 'de-DE'],
        ['pages/c', 'fr-FR'],
      ])
      // The content type is the component in force for the key, so the
      // Markdown note has none and drops out.
      const typed = await queue(fx, { view: 'missing', schema: 'page' }).expect(200)
      expect(pairs(typed.body.items, 'key', 'locale')).toEqual([
        ['pages/a', 'fr-FR'],
        ['pages/c', 'de-DE'],
        ['pages/c', 'fr-FR'],
      ])
      expect(typed.body.items.every((item: Item) => item.effectiveSchema === 'page')).toBe(true)
    })

    it('refuses an unknown view, locale, limit or prefix', async () => {
      const view = await queue(fx, { view: 'everything' }).expect(422)
      expect(view.body.fields.view).toMatch(/unpublished/)
      const missingView = await queue(fx, {}).expect(422)
      expect(missingView.body.fields.view).toBeDefined()
      const locale = await queue(fx, { view: 'missing', locale: 'es-ES' }).expect(422)
      expect(locale.body.fields.locale).toMatch(/es-ES/)
      const limit = await queue(fx, { view: 'missing', limit: '500' }).expect(422)
      expect(limit.body.fields.limit).toMatch(/200/)
      const prefix = await queue(fx, { view: 'missing', prefix: 'pages' }).expect(422)
      expect(prefix.body.fields.prefix).toBeDefined()
      const cursor = await queue(fx, { view: 'missing', cursor: 'not-ours' }).expect(422)
      expect(cursor.body.fields.cursor).toBeDefined()
    })

    it('needs content:read', async () => {
      const publishOnly = await fx.key('content:publish')
      const refused = await request(app.getHttpServer())
        .get(`/api/v1/projects/${fx.slug}/envs/prod/work-queue?view=missing`)
        .set('Authorization', publishOnly)
        .expect(403)
      expect(refused.body.message).toMatch(/content:read/)

      const reader = await fx.key('content:read')
      await request(app.getHttpServer())
        .get(`/api/v1/projects/${fx.slug}/envs/prod/work-queue?view=missing`)
        .set('Authorization', reader)
        .expect(200)
    })

    it('lets a viewer read it', async () => {
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/members`)
        .set('Cookie', fx.cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      await queue(fx, { view: 'needs-review' }, viewer.cookie).expect(200)
    })
  })

  it('brings a translation back into the needs-review view when its source changes', async () => {
    const fx = await seeded()
    const before = await queue(fx, { view: 'needs-review' }).expect(200)
    expect(pairs(before.body.items, 'key', 'locale')).not.toContainEqual(['pages/a', 'de-DE'])

    await fx.api
      .put('pages/a', 'en-US', { type: 'json', content: { title: 'A', sku: 'A1', body: 'Moved' } })
      .expect(200)

    const after = await queue(fx, { view: 'needs-review' }).expect(200)
    expect(
      after.body.items.map((item: Item) => [item.key, item.locale, item.review?.reason]),
    ).toEqual([
      ['pages/a', 'de-DE', 'source-changed'],
      ['pages/b', 'de-DE', 'never'],
      ['pages/b', 'fr-FR', 'never'],
    ])
  })

  it('pages by keys scanned, not by matches, so a sparse view still ends', async () => {
    const fx = await project()
    // Twelve keys, live, except the first and the last, which have been edited
    // since: a page of one match has to cross ten keys with nothing in them
    // before it finds the second.
    const keys: string[] = []
    for (let n = 1; n <= 12; n++) {
      const key = `bulk/${String(n).padStart(2, '0')}`
      keys.push(key)
      await fx.api
        .put(key, 'en-US', {
          type: 'json',
          content: { title: key, sku: 'S', body: 'Body' },
          schema: 'page',
        })
        .expect(200)
    }
    await fx.api.publish(keys.map((key) => ({ key }))).expect(200)
    for (const key of ['bulk/01', 'bulk/12']) {
      await fx.api
        .put(key, 'en-US', { type: 'json', content: { title: key, sku: 'S', body: 'Edited' } })
        .expect(200)
    }

    const first = await queue(fx, { view: 'unpublished', prefix: 'bulk/', limit: '1' }).expect(200)
    expect(pairs(first.body.items, 'key', 'locale')).toEqual([['bulk/01', 'en-US']])
    expect(first.body.nextCursor).toEqual(expect.any(String))
    // Twelve keys were looked at to fill a page of one: the request is bounded
    // by the keys it scans, not by the matches it finds.
    expect(first.body.scanned).toBe(12)

    const second = await queue(fx, {
      view: 'unpublished',
      prefix: 'bulk/',
      limit: '1',
      cursor: first.body.nextCursor,
    }).expect(200)
    expect(pairs(second.body.items, 'key', 'locale')).toEqual([['bulk/12', 'en-US']])
    // Ten keys with nothing in them were crossed inside this one request, and
    // the key space ran out with it — so the view ends rather than handing back
    // a cursor that would answer nothing for ever.
    expect(second.body.scanned).toBe(11)
    expect(second.body.nextCursor).toBeNull()

    // A view with no matches at all still terminates in one request.
    const empty = await queue(fx, { view: 'partial', prefix: 'bulk/' }).expect(200)
    expect(empty.body.items).toEqual([])
    expect(empty.body.scanned).toBe(12)
    expect(empty.body.nextCursor).toBeNull()
    // A timeout of its own, as `jest.config.js` asks for: twelve keys is a
    // dozen writes and a publish before the first assertion, and the paging
    // rule cannot be shown with fewer keys than there are pages to cross.
  }, 30_000)

  it('resumes inside a key when a page ended in the middle of one', async () => {
    const fx = await project()
    await fx.api
      .put('multi/one', 'en-US', {
        type: 'json',
        content: { title: 'One', sku: 'S', body: 'Body' },
        schema: 'page',
      })
      .expect(200)
    for (const locale of ['de-DE', 'fr-FR']) {
      await fx.api.put('multi/one', locale, { type: 'json', content: { title: 'One' } }).expect(200)
    }

    const first = await queue(fx, { view: 'partial', limit: '1' }).expect(200)
    expect(pairs(first.body.items, 'key', 'locale')).toEqual([['multi/one', 'de-DE']])
    expect(first.body.nextCursor).toEqual(expect.any(String))

    const second = await queue(fx, {
      view: 'partial',
      limit: '1',
      cursor: first.body.nextCursor,
    }).expect(200)
    // The second locale of the same key, not the key after it: a cursor that
    // remembered only the key would drop everything past the page boundary.
    expect(pairs(second.body.items, 'key', 'locale')).toEqual([['multi/one', 'fr-FR']])
    expect(second.body.nextCursor).toBeNull()
  })

  it('leaves folder indexes out: they are settings, not content', async () => {
    const fx = await project()
    await fx.api
      .put('docs/_index', 'en-US', { type: 'json', content: { defaultSchema: 'page' } })
      .expect(200)
    await fx.api
      .put('docs/one', 'en-US', { type: 'json', content: { title: 'One', sku: 'S', body: 'B' } })
      .expect(200)

    const res = await queue(fx, { view: 'unpublished' }).expect(200)
    expect(pairs(res.body.items, 'key', 'locale')).toEqual([['docs/one', 'en-US']])
    // And the folder's default is the binding the content type filter reads.
    expect(res.body.items[0].effectiveSchema).toBe('page')
  })
})
