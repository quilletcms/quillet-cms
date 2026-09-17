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
        { locale: 'en-US', state: 'source', fallbacks: [], version: 1, publishedVersion: null },
        {
          locale: 'de-DE',
          state: 'partial',
          fallbacks: ['body'],
          version: 1,
          publishedVersion: null,
        },
        { locale: 'fr-FR', state: 'missing', fallbacks: [], version: null, publishedVersion: null },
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
    })
    expect(res.body.locales[1]).toEqual({
      locale: 'de-DE',
      state: 'translated',
      fallbacks: [],
      version: 1,
      publishedVersion: null,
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

  it('answers 404 for a key with no document in any locale', async () => {
    const it = await fixture()
    const res = await translations(it, 'landing/nowhere').expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
  })
})
