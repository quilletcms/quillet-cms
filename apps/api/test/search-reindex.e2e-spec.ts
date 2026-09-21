import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('the search toggle and the rebuild route', () => {
  let harness: TestApp
  let app: INestApplication
  let entries: Model<SearchEntryDocument>
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let cliAuth: string
  let content: ReturnType<typeof docs>
  let read: ReturnType<typeof delivery>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    content = docs(app, cookie, slug, 'prod')
    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    read = delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret))
    const cli = await createKey(app, cookie, slug, { kind: 'cli' })
    cliAuth = basicAuth(cli.keyId, cli.secret)
  })

  const reindex = () =>
    request(app.getHttpServer()).post(`/api/v1/projects/${slug}/envs/prod/search/reindex`)

  const page = async (key: string, body: string) => {
    await content.put(key, 'en-US', { type: 'md', content: body }).expect(200)
    await content.publish([{ key, locale: 'en-US' }]).expect(200)
  }

  const patch = (body: unknown) =>
    request(app.getHttpServer()).patch(`/api/v1/projects/${slug}`).set('Cookie', cookie).send(body)

  it('refuses a settings.search that is not { enabled: boolean }, on the dotted path', async () => {
    const res = await patch({ settings: { search: { enabled: 'yes' } } }).expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      fields: { 'settings.search.enabled': 'Choose yes or no.' },
    })
    await patch({ settings: { search: { enabled: true, extra: 1 } } }).expect(422)
    // Everything else in `settings` stays opaque.
    await patch({ settings: { theme: { anything: [1, 2, 3] } } }).expect(200)
  })

  it('turns search off into a 404, takes the text out of the database, and turns it back on', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)

    await patch({ settings: { search: { enabled: false } } }).expect(200)
    // Awaited, so the 200 on the PATCH is already evidence.
    expect(await entries.countDocuments({ projectId })).toBe(0)
    const refused = await read.search({ q: 'unicorn' }).expect(404)
    expect(refused.body).toMatchObject({ error: 'not_found', message: 'Not found.' })

    await patch({ settings: { search: { enabled: true } } }).expect(200)
    // The backfill is not awaited; the rebuild route is how an owner makes it so.
    const rebuilt = await reindex().set('Cookie', cookie).expect(200)
    expect(rebuilt.body).toEqual({ documents: 1, entries: 1 })
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('rebuilds idempotently, and repairs a row deleted out from under the index', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.\n\n## More\n\nAnother unicorn.')
    const first = await reindex().set('Cookie', cookie).expect(200)
    const second = await reindex().set('Cookie', cookie).expect(200)
    expect(second.body).toEqual(first.body)
    expect(first.body.entries).toBe(2)

    // Straight through the model, which is the damage a missed event does.
    await entries.deleteMany({ projectId })
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(0)
    await reindex().set('Cookie', cookie).expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(2)

    // And an entry for a page that is no longer published is swept.
    await content.unpublish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    await entries.create({
      projectId,
      envId,
      key: 'docs/ghost',
      locale: 'en-US',
      sectionId: '',
      title: 'Ghost',
      heading: '',
      text: 'A unicorn that is not there.',
      language: 'english',
      tags: [],
      folders: ['', 'docs/'],
      publishedVersionId: projectId,
      updatedAt: new Date(0),
    })
    const swept = await reindex().set('Cookie', cookie).expect(200)
    expect(swept.body).toEqual({ documents: 0, entries: 0 })
  })

  it('counts a two-locale page as one document and two entries', async () => {
    const other = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const both = docs(app, cookie, other.slug, 'prod')
    for (const [locale, body] of [
      ['en-US', '# Intro\n\nA unicorn.'],
      ['de-DE', '# Einleitung\n\nEin Einhorn.'],
    ] as const) {
      await both.put('docs/intro', locale, { type: 'md', content: body }).expect(200)
      await both.publish([{ key: 'docs/intro', locale }]).expect(200)
    }

    const rebuilt = await request(app.getHttpServer())
      .post(`/api/v1/projects/${other.slug}/envs/prod/search/reindex`)
      .set('Cookie', cookie)
      .expect(200)
    // One document, two translations: `documents` counts distinct keys and
    // `entries` is where the translations show up.
    expect(rebuilt.body).toEqual({ documents: 1, entries: 2 })
  })

  it('is owners only, and is not a route a key may reach', async () => {
    const editor = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    await reindex().set('Cookie', editor.cookie).expect(403)
    // An API key never holds the owner role, whatever its scopes — and this
    // one authenticates, so the refusal is the role's 403, not a 401.
    await reindex().set('Authorization', cliAuth).expect(403)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/nope/search/reindex`)
      .set('Cookie', cookie)
      .expect(404)
  })

  it('refuses a rebuild while search is off, on _form, with the exact sentence', async () => {
    await patch({ settings: { search: { enabled: false } } }).expect(200)
    const res = await reindex().set('Cookie', cookie).expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not rebuild the search index.',
      fields: { _form: 'Turn search on for this project first.' },
    })
  })

  it('allows five rebuilds an hour per environment, and refuses the sixth', async () => {
    for (let attempt = 0; attempt < 5; attempt++) await reindex().set('Cookie', cookie).expect(200)
    const over = await reindex().set('Cookie', cookie).expect(429)
    expect(over.body).toMatchObject({ error: 'rate_limited' })
    expect(over.headers['retry-after']).toBe('3600')

    // The budget belongs to the environment, not to the credential: a second
    // owner must not buy five more passes over the same content.
    const second = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: second.user.email, role: 'owner' })
      .expect(201)
    await reindex().set('Cookie', second.cookie).expect(429)
  })
})
