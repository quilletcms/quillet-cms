import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { createProject, docs, registerAndLogin, type DocumentsClient } from './helpers/factory'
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

type Fixture = { api: DocumentsClient; cookie: string[]; slug: string }

describe('translation status', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const api = docs(app, cookie, project.slug, 'prod')
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    // Live, because a publish refuses a document whose schema is not.
    await api.publish([{ key: '_schemas/page' }]).expect(200)
    return { api, cookie, slug: project.slug }
  }

  function translations(it: Fixture, key: string): request.Test {
    return request(app.getHttpServer())
      .get(`/api/v1/projects/${it.slug}/envs/prod/translations/${key}`)
      .set('Cookie', it.cookie)
  }

  /** The review route: `locale` in the query, both expected versions in the body. */
  function review(
    it: Fixture,
    key: string,
    locale: string,
    body: { sourceVersion?: unknown; version?: unknown },
    cookie: string[] = it.cookie,
  ): request.Test {
    return request(app.getHttpServer())
      .post(`/api/v1/projects/${it.slug}/envs/prod/translations/${key}/review?locale=${locale}`)
      .set('Cookie', cookie)
      .send(body)
  }

  it('reports source, partial and missing, leaving shared fields out of the count', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', { type: 'json', content: { title: 'Frühling' } })
      .expect(200)

    const res = await translations(it, 'landing/spring').expect(200)
    expect(res.body).toEqual({
      key: 'landing/spring',
      defaultLocale: 'en-US',
      locales: [
        {
          locale: 'en-US',
          state: 'source',
          fallbacks: [],
          version: 1,
          publishedVersion: null,
          review: null,
        },
        {
          locale: 'de-DE',
          state: 'partial',
          fallbacks: ['body'],
          version: 1,
          publishedVersion: null,
          review: {
            needed: true,
            reason: 'never',
            reviewedSourceVersion: null,
            reviewedVersion: null,
            reviewedBy: null,
            reviewedAt: null,
            sourceVersion: 1,
          },
        },
        {
          locale: 'fr-FR',
          state: 'missing',
          fallbacks: [],
          version: null,
          publishedVersion: null,
          review: null,
        },
      ],
    })
  })

  it('becomes translated once every translatable field is supplied', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { title: 'Frühling', body: 'Hallo' },
      })
      .expect(200)
    await it.api.publish([{ key: 'landing/spring' }]).expect(200)

    const res = await translations(it, 'landing/spring').expect(200)
    expect(res.body.locales[0]).toEqual({
      locale: 'en-US',
      state: 'source',
      fallbacks: [],
      version: 1,
      publishedVersion: 1,
      review: null,
    })
    expect(res.body.locales[1]).toEqual({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
      version: 1,
      publishedVersion: null,
      review: expect.objectContaining({ needed: true, reason: 'never' }),
    })
  })

  it('measures the draft, not what is live', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { title: 'Frühling', body: 'Hallo' },
      })
      .expect(200)
    await it.api
      .publish([{ key: 'landing/spring' }, { key: 'landing/spring', locale: 'de-DE' }])
      .expect(200)
    // A second en-US draft adds a field the German draft does not have.
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', body: 'Hello', sku: 'A1' },
        schema: 'page',
      })
      .expect(200)
    const res = await translations(it, 'landing/spring').expect(200)
    // sku is shared, so de-DE is still complete…
    expect(res.body.locales[1].state).toBe('translated')
    // …but the numbers say the draft moved on.
    expect(res.body.locales[0]).toMatchObject({ version: 2, publishedVersion: 1 })
  })

  it('has no partial state for a markdown document: it exists or it does not', async () => {
    const it = await fixture()
    await it.api.put('guides/intro', 'en-US', { type: 'md', content: '# Hi' }).expect(200)
    await it.api.put('guides/intro', 'de-DE', { type: 'md', content: '# Hallo' }).expect(200)
    const res = await translations(it, 'guides/intro').expect(200)
    expect(res.body.locales.map((row: { state: string }) => row.state)).toEqual([
      'source',
      'translated',
      'missing',
    ])
  })

  it('reports a translation with no default locale as translated: there is nothing to inherit', async () => {
    const it = await fixture()
    await it.api
      .put('landing/only-de', 'de-DE', { type: 'json', content: { title: 'Nur' } })
      .expect(200)
    const res = await translations(it, 'landing/only-de').expect(200)
    expect(res.body.locales[0]).toMatchObject({ locale: 'en-US', state: 'missing' })
    expect(res.body.locales[1]).toMatchObject({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
    })
  })

  it('keeps a translation whole when the default locale is deleted', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { title: 'Frühling', body: 'Hallo' },
      })
      .expect(200)
    await it.api.del('landing/spring', 'en-US').expect(204)

    const res = await translations(it, 'landing/spring').expect(200)
    // A soft-deleted row still carries the key's binding, and reading it back
    // as a *base* would make every German field look inherited from a document
    // readers can no longer be served. There is nothing to inherit from now, so
    // the German row is whole on its own.
    expect(res.body.locales[0]).toMatchObject({
      locale: 'en-US',
      state: 'missing',
      fallbacks: [],
      version: null,
      publishedVersion: null,
    })
    expect(res.body.locales[1]).toMatchObject({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
    })
  })

  it('still knows which fields are shared when the default locale comes back', async () => {
    const it = await fixture()
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { title: 'Frühling', body: 'Hallo' },
      })
      .expect(200)
    await it.api.del('landing/spring', 'en-US').expect(204)
    // Written back with no `schema` of its own. What this pins is that the
    // binding survives the round trip at all: the delete does not clear
    // `schemaName`/`boundSchema`, and a write with nothing to say about the
    // schema revives the row with them still on it — so the shared paths are
    // still read from `page`. Lose them and `sku` — supplied in en-US, absent
    // in de-DE — becomes an inherited field, which would report the German
    // translation as `partial`. (The translations route's own reading of a
    // *still-deleted* row for its binding is not observable here: with no live
    // base there is no merge, so `sharedPathsFor` never asks.)
    await it.api
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { title: 'Spring', sku: 'A1', body: 'Hello' },
      })
      .expect(200)

    const res = await translations(it, 'landing/spring').expect(200)
    // The base is back, so this is a real merge rather than the "nothing to
    // inherit from" answer above. Still version 1: a write to a deleted key
    // revives the same row (`documents.service.ts`), and this one puts back
    // byte-identical content, so there is no new version to append.
    expect(res.body.locales[0]).toMatchObject({ locale: 'en-US', state: 'source', version: 1 })
    expect(res.body.locales[1]).toMatchObject({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
    })
  })

  describe('a plural field', () => {
    const CART = {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string' },
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      },
    }
    const ENGLISH = { one: '{{ count }} item', other: '{{ count }} items' }
    const UKRAINIAN = {
      one: '{{ count }} товар',
      few: '{{ count }} товари',
      many: '{{ count }} товарів',
      other: '{{ count }} товару',
    }

    /** A project in the two locales given, its default first, with `cart` saved in both. */
    async function cart(locales: [string, string], contents: [unknown, unknown]) {
      const { cookie } = await registerAndLogin(app)
      const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
      const api = docs(app, cookie, project.slug, 'prod')
      await api.put('_schemas/cart', locales[0], { type: 'json', content: CART }).expect(200)
      await api
        .put('shop/cart', locales[0], { type: 'json', schema: 'cart', content: contents[0] })
        .expect(200)
      await api.put('shop/cart', locales[1], { type: 'json', content: contents[1] }).expect(200)
      return translations({ api, cookie, slug: project.slug }, 'shop/cart').expect(200)
    }

    it('reports a translation that leaves it out as inheriting it once', async () => {
      const res = await cart(
        ['en-US', 'uk-UA'],
        [{ title: 'Cart', items: ENGLISH }, { title: 'Кошик' }],
      )
      expect(res.body.locales[1]).toMatchObject({
        locale: 'uk-UA',
        state: 'partial',
        fallbacks: ['items'],
      })
    })

    it('reports a translation with its own forms as translated, whatever forms the default has', async () => {
      const res = await cart(
        ['uk-UA', 'en-US'],
        [
          { title: 'Кошик', items: UKRAINIAN },
          { title: 'Cart', items: ENGLISH },
        ],
      )
      expect(res.body.locales[1]).toMatchObject({
        locale: 'en-US',
        state: 'translated',
        fallbacks: [],
      })
    })
  })

  it('answers 404 for a key with no document in any locale', async () => {
    const it = await fixture()
    const res = await translations(it, 'landing/nowhere').expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
  })

  describe('reviewing a translation', () => {
    /** A source and one German translation of it, both at version 1. */
    async function about(): Promise<Fixture> {
      const it = await fixture()
      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A1', body: 'Hello' },
          schema: 'page',
        })
        .expect(200)
      await it.api
        .put('pages/about', 'de-DE', { type: 'json', content: { title: 'Über', body: 'Hallo' } })
        .expect(200)
      return it
    }

    const localeOf = (res: request.Response, locale: string) =>
      res.body.locales.find((row: { locale: string }) => row.locale === locale)

    it('is never reviewed to begin with', async () => {
      const it = await about()
      const res = await translations(it, 'pages/about').expect(200)
      expect(localeOf(res, 'de-DE').review).toMatchObject({
        needed: true,
        reason: 'never',
        sourceVersion: 1,
        reviewedSourceVersion: null,
      })
      // The source is not reviewed against itself, and a locale with no row
      // has nothing to have been reviewed.
      expect(localeOf(res, 'en-US').review).toBeNull()
      expect(localeOf(res, 'fr-FR').review).toBeNull()
    })

    it('records the versions actually reviewed, and who', async () => {
      const it = await about()
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(200)
      const de = localeOf(res, 'de-DE')
      expect(de.review).toMatchObject({
        needed: false,
        reason: null,
        reviewedSourceVersion: 1,
        reviewedVersion: 1,
        reviewedBy: expect.stringMatching(/^user:/),
      })
      expect(typeof de.review.reviewedAt).toBe('string')
      // Completeness is a separate fact and the review left it alone.
      expect(de.state).toBe('translated')
    })

    it('needs review again when the source changes, saying so, and not when only its title does', async () => {
      const it = await about()
      await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)

      // A metadata-only save appends no version, so it cannot flag a review.
      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A1', body: 'Hello' },
          title: 'Renamed',
        })
        .expect(200)
      const unchanged = await translations(it, 'pages/about').expect(200)
      expect(localeOf(unchanged, 'de-DE').review).toMatchObject({ needed: false, reason: null })

      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A1', body: 'Hello again' },
        })
        .expect(200)
      const res = await translations(it, 'pages/about').expect(200)
      expect(localeOf(res, 'de-DE').review).toMatchObject({
        needed: true,
        reason: 'source-changed',
        reviewedSourceVersion: 1,
        sourceVersion: 2,
      })
    })

    it('needs review again when the translation is edited after the review', async () => {
      const it = await about()
      await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)
      await it.api
        .put('pages/about', 'de-DE', {
          type: 'json',
          content: { title: 'Über uns', body: 'Hallo' },
        })
        .expect(200)
      const res = await translations(it, 'pages/about').expect(200)
      expect(localeOf(res, 'de-DE').review).toMatchObject({
        needed: true,
        reason: 'translation-changed',
        reviewedVersion: 1,
      })
    })

    it('accepts a review of an unchanged translation against the moved source', async () => {
      const it = await about()
      await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)
      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A2', body: 'Hello' },
        })
        .expect(200)
      // A source change does not always need a rewrite: looking at v2 and
      // deciding the German is still right is a complete answer.
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 2,
        version: 1,
      }).expect(200)
      expect(localeOf(res, 'de-DE').review).toMatchObject({
        needed: false,
        reason: null,
        reviewedSourceVersion: 2,
        reviewedVersion: 1,
      })
    })

    it('refuses a review whose expected source version is stale, writing nothing', async () => {
      const it = await about()
      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A1', body: 'Moved on' },
        })
        .expect(200)
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(409)
      expect(res.body).toEqual({
        error: 'conflict',
        message: 'The source changed while you were reviewing. Refresh and look again.',
      })
      const after = await translations(it, 'pages/about').expect(200)
      expect(localeOf(after, 'de-DE').review).toMatchObject({ reason: 'never' })
    })

    it('refuses a review whose expected translation version is stale', async () => {
      const it = await about()
      await it.api
        .put('pages/about', 'de-DE', {
          type: 'json',
          content: { title: 'Über uns', body: 'Hallo' },
        })
        .expect(200)
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(409)
      expect(res.body).toEqual({
        error: 'conflict',
        message: 'This translation changed while you were reviewing. Refresh and look again.',
      })
    })

    it('names the source when both moved: that is the one to look at first', async () => {
      const it = await about()
      await it.api
        .put('pages/about', 'en-US', {
          type: 'json',
          content: { title: 'About', sku: 'A1', body: 'Moved on' },
        })
        .expect(200)
      await it.api
        .put('pages/about', 'de-DE', {
          type: 'json',
          content: { title: 'Über uns', body: 'Hallo' },
        })
        .expect(200)
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(409)
      expect(res.body.message).toBe(
        'The source changed while you were reviewing. Refresh and look again.',
      )
    })

    it('refuses to review the source locale', async () => {
      const it = await about()
      const res = await review(it, 'pages/about', 'en-US', {
        sourceVersion: 1,
        version: 1,
      }).expect(422)
      expect(res.body.fields).toEqual({
        locale: 'The source locale is not reviewed; translations are.',
      })
    })

    it('refuses a locale with no translation to review', async () => {
      const it = await about()
      const res = await review(it, 'pages/about', 'fr-FR', {
        sourceVersion: 1,
        version: 1,
      }).expect(404)
      expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
    })

    it('refuses a locale the project does not have, and a body that is not two versions', async () => {
      const it = await about()
      const locale = await review(it, 'pages/about', 'es-ES', {
        sourceVersion: 1,
        version: 1,
      }).expect(422)
      expect(locale.body.fields.locale).toMatch(/es-ES/)
      const body = await review(it, 'pages/about', 'de-DE', { sourceVersion: 0 }).expect(422)
      expect(Object.keys(body.body.fields).sort()).toEqual(['sourceVersion', 'version'])
    })

    it('reports a removed source, and refuses a review with nothing to review against', async () => {
      const it = await about()
      await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)
      await it.api.del('pages/about', 'en-US').expect(204)

      const res = await translations(it, 'pages/about').expect(200)
      expect(localeOf(res, 'de-DE').review).toMatchObject({
        needed: true,
        reason: 'source-removed',
        sourceVersion: null,
      })
      const refused = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(409)
      expect(refused.body.message).toBe(
        'The source changed while you were reviewing. Refresh and look again.',
      )
    })

    it('needs the editor role', async () => {
      const it = await about()
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${it.slug}/members`)
        .set('Cookie', it.cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      // A viewer may read the status and may not record a judgement on it.
      await translations({ ...it, cookie: viewer.cookie }, 'pages/about').expect(200)
      await review(
        it,
        'pages/about',
        'de-DE',
        { sourceVersion: 1, version: 1 },
        viewer.cookie,
      ).expect(403)
    })

    it('does not publish anything', async () => {
      const it = await about()
      const res = await review(it, 'pages/about', 'de-DE', {
        sourceVersion: 1,
        version: 1,
      }).expect(200)
      expect(localeOf(res, 'en-US').publishedVersion).toBeNull()
      expect(localeOf(res, 'de-DE').publishedVersion).toBeNull()
      const live = await translations(it, 'pages/about').expect(200)
      expect(
        live.body.locales.every(
          (row: { publishedVersion: number | null }) => row.publishedVersion === null,
        ),
      ).toBe(true)
    })
  })
})
