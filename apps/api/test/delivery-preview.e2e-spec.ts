import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import { PreviewTokenSigner, type PreviewScope } from '../src/preview/preview-token'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type DeliveryClient,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('previewing drafts through delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let api: DocumentsClient
  let d: DeliveryClient
  let signer: PreviewTokenSigner
  let scope: Omit<PreviewScope, 'key' | 'locale'>
  let slug: string
  let stagingEnvId: string

  /** A live token for one document and locale of this environment. */
  const tokenFor = (key: string, locale = 'en-US', now?: Date) =>
    signer.mint({ ...scope, key, locale }, now).token

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    signer = app.get(PreviewTokenSigner)

    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    api = docs(app, cookie, slug, 'prod')
    d = delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret))
    scope = {
      projectId: project.id,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
    }
    stagingEnvId = (await app.get(EnvironmentsService).byKey(project.id, 'staging'))._id.toString()

    // Published, then edited: the classic "unpublished changes" case.
    await api.put('landing/hero', 'en-US', {
      type: 'json',
      content: { title: 'Live', cta: 'Buy' },
    })
    await api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    await api.put('landing/hero', 'en-US', {
      type: 'json',
      content: { title: 'Drafted', cta: 'Buy now' },
    })
    // A German translation saved and never published, over an English default.
    await api.put('landing/hero', 'de-DE', { type: 'json', content: { title: 'Entwurf' } })

    // Never published at all, and pointing at a component that is also a draft.
    await api.put('components/cta', 'en-US', { type: 'json', content: { label: 'Draft CTA' } })
    await api.put('landing/new', 'en-US', {
      type: 'json',
      content: { title: 'Brand new', cta: { $ref: 'components/cta' } },
    })
    // A reference to a key nothing has ever written: a broken reference, in a
    // preview exactly as in a published read.
    await api.put('landing/broken', 'en-US', {
      type: 'json',
      content: { cta: { $ref: 'components/missing' } },
    })
    // A folder whose `_index` is a draft, holding a draft page.
    await api.put('guides/_index', 'en-US', { type: 'json', content: { title: 'Guides' } })
    await api.put('guides/first', 'en-US', { type: 'json', content: { body: 'first' } })

    // Published, and never touched again: the current version is the
    // published one, unlike `landing/hero` above. Kept off `landing/` so the
    // prefix listings below still enumerate exactly what they expect.
    await api.put('pages/current', 'en-US', { type: 'json', content: { title: 'Current' } })
    await api.publish([{ key: 'pages/current', locale: 'en-US' }]).expect(200)
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('serves the draft, and says so', async () => {
    const res = await d
      .content('landing/hero', { locale: 'en-US', preview: tokenFor('landing/hero') })
      .expect(200)
    expect(res.body.content).toEqual({ title: 'Drafted', cta: 'Buy now' })
    expect(res.body._meta.preview).toBe(true)
    expect(res.body._meta.version).toBe(2)
    // `publishedAt` is that *version*'s instant, as it is on a published read,
    // and version 2 is the unpublished edit: the page is live, this draft of it
    // is not. `_meta.preview` is what says the body is not what a reader gets.
    expect(res.body._meta.publishedAt).toBeNull()

    // And without the token, the reader still gets what is live.
    const live = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    expect(live.body.content).toEqual({ title: 'Live', cta: 'Buy' })
    expect(live.body._meta.preview).toBeUndefined()
    expect(live.body._meta.publishedAt).not.toBeNull()

    // Previewing a document whose current version *is* the published one:
    // `preview` is still `true` — it came in over `?preview=` — but there is
    // no unpublished edit, so `publishedAt` carries the published instant.
    const current = await d
      .content('pages/current', { preview: tokenFor('pages/current') })
      .expect(200)
    expect(current.body._meta.preview).toBe(true)
    expect(current.body._meta.publishedAt).not.toBeNull()
  })

  it('serves a document that has never been published, with a null publishedAt', async () => {
    await d.content('landing/new').expect(404)
    const res = await d.content('landing/new', { preview: tokenFor('landing/new') }).expect(200)
    expect(res.body._meta.publishedAt).toBeNull()
    expect(res.body._meta.preview).toBe(true)
  })

  it('inlines references from the referenced documents’ drafts', async () => {
    const res = await d.content('landing/new', { preview: tokenFor('landing/new') }).expect(200)
    expect(res.body.content.cta).toEqual({ label: 'Draft CTA' })
    expect(res.body._meta.refs).toEqual([
      expect.objectContaining({ path: 'cta', key: 'components/cta' }),
    ])
  })

  it('leaves a reference to a key with no draft broken, as a published read does', async () => {
    const res = await d
      .content('landing/broken', { preview: tokenFor('landing/broken') })
      .expect(200)
    expect(res.body.content.cta).toBeNull()
    expect(res.body._meta.refs).toEqual([
      expect.objectContaining({ key: 'components/missing', missing: true }),
    ])
  })

  it('merges a draft translation over the default locale’s current version', async () => {
    const res = await d
      .content('landing/hero', { locale: 'de-DE', preview: tokenFor('landing/hero', 'de-DE') })
      .expect(200)
    // `title` is the German draft; `cta` falls through to the English *draft*,
    // not to what is published — the preview is one consistent moment.
    expect(res.body.content).toEqual({ title: 'Entwurf', cta: 'Buy now' })
    expect(res.body._meta.resolvedLocale).toBe('de-DE')
    expect(res.body._meta.fallbacks).toEqual(['cta'])
  })

  it('refuses a token minted for another key, locale, environment or project', async () => {
    const sentence = 'The preview token is not valid for this request.'
    const refuse = async (token: string, key = 'landing/hero', locale = 'en-US') => {
      const res = await d.content(key, { locale, preview: token }).expect(401)
      expect(res.body).toEqual({ error: 'unauthorized', message: sentence })
      // The token is nowhere in the answer.
      expect(JSON.stringify(res.body)).not.toContain(token.slice(3, 20))
    }

    await refuse(tokenFor('landing/new'))
    await refuse(tokenFor('landing/hero', 'de-DE'))
    await refuse(
      signer.mint({ ...scope, envId: stagingEnvId, key: 'landing/hero', locale: 'en-US' }).token,
    )
    await refuse(
      signer.mint({ ...scope, projectId: scope.envId, key: 'landing/hero', locale: 'en-US' }).token,
    )
    await refuse('qp_not-a-token.at-all')
    // A real token with one character of its signature changed.
    const tampered = tokenFor('landing/hero')
    await refuse(tampered.slice(0, -1) + (tampered.endsWith('A') ? 'B' : 'A'))
  })

  it('reads an empty `preview=` as no preview at all, as it reads an empty `at=`', async () => {
    const res = await d.content('landing/hero', { preview: '' }).expect(200)
    expect(res.body.content).toEqual({ title: 'Live', cta: 'Buy' })
    expect(res.body._meta.preview).toBeUndefined()
  })

  it('refuses an expired token with the same sentence', async () => {
    const stale = tokenFor('landing/hero', 'en-US', new Date(Date.now() - 901_000))
    const res = await d.content('landing/hero', { preview: stale }).expect(401)
    expect(res.body.message).toBe('The preview token is not valid for this request.')
  })

  it('matches the locale after defaulting, so an omitted locale is the project default', async () => {
    // The token names `en-US`; the request names none, which *is* `en-US`.
    await d.content('landing/hero', { preview: tokenFor('landing/hero') }).expect(200)
  })

  it('refuses a preview and an instant together', async () => {
    const res = await d
      .content('landing/hero', { preview: tokenFor('landing/hero'), at: '2026-09-20T09:00:00Z' })
      .expect(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not read the content.',
      fields: { preview: 'Choose a preview or an instant, not both.' },
    })

    const listed = await d
      .list({ prefix: 'landing/', preview: tokenFor('landing/hero'), at: '2026-09-20T09:00:00Z' })
      .expect(422)
    expect(listed.body).toMatchObject({
      message: 'Could not list the content.',
      fields: { preview: 'Choose a preview or an instant, not both.' },
    })
  })

  it('answers no-store and no ETag, and never a 304', async () => {
    const token = tokenFor('landing/hero')
    const res = await d.content('landing/hero', { preview: token }).expect(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers.etag).toBeUndefined()

    // `*` matches any entity that exists; a published read answers 304 for it.
    await d.content('landing/hero', { preview: token }).set('If-None-Match', '*').expect(200)

    const listed = await d.list({ prefix: 'landing/', preview: token }).expect(200)
    expect(listed.headers['cache-control']).toBe('no-store')
    expect(listed.headers.etag).toBeUndefined()
  })

  it('leaves the delivery cache untouched, in both directions', async () => {
    const token = tokenFor('landing/hero')

    // Warm the cache and record what a reader holds.
    const before = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    const beforeList = await d.list({ prefix: 'landing/' }).expect(200)

    await d.content('landing/hero', { locale: 'en-US', preview: token }).expect(200)
    await d.list({ prefix: 'landing/', preview: token }).expect(200)

    // The published answer is the same answer, byte for byte: the preview
    // neither read an entry nor wrote one, so there is nothing for a reader's
    // conditional request to have been invalidated by.
    const after = await d.content('landing/hero', { locale: 'en-US' }).expect(200)
    expect(after.headers.etag).toBe(before.headers.etag)
    expect(after.body.content).toEqual({ title: 'Live', cta: 'Buy' })
    const afterList = await d.list({ prefix: 'landing/' }).expect(200)
    expect(afterList.headers.etag).toBe(beforeList.headers.etag)

    // And the reader's own copy is still current.
    await d
      .content('landing/hero', { locale: 'en-US' })
      .set('If-None-Match', before.headers.etag)
      .expect(304)
  })

  it('lists drafts, with publishedAt null for the unpublished', async () => {
    const token = tokenFor('landing/hero')
    const live = await d.list({ prefix: 'landing/' }).expect(200)
    expect(live.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])

    const preview = await d.list({ prefix: 'landing/', preview: token }).expect(200)
    const items = preview.body.items as {
      key: string
      version: number
      publishedAt: string | null
    }[]
    expect(items.map((item) => item.key).sort()).toEqual([
      'landing/broken',
      'landing/hero',
      'landing/new',
    ])
    expect(items.find((item) => item.key === 'landing/new')?.publishedAt).toBeNull()
    expect(items.find((item) => item.key === 'landing/hero')?.version).toBe(2)
  })

  it('draws folders from the current `_index` drafts', async () => {
    const token = tokenFor('landing/hero')
    const pathsOf = (body: { folders: { path: string }[] }) =>
      body.folders.map((folder) => folder.path)

    // Nothing under `guides/` is published, so a reader sees no such folder.
    expect(pathsOf((await d.list({}).expect(200)).body)).not.toContain('guides/')

    const preview = await d.list({ preview: token }).expect(200)
    expect(preview.body.folders).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'guides/', title: 'Guides' })]),
    )
  })

  it('lets a `list` token name any key of the environment, because a listing is not one document', async () => {
    // The scope's key and locale are checked on `content` only (§6); a listing
    // has no single key to compare against, and the token still binds the
    // project and the environment.
    await d.list({ prefix: 'guides/', preview: tokenFor('landing/new') }).expect(200)
  })

  it('never serves a folder `_index` or a schema as content, preview or not', async () => {
    await d.content('guides/_index', { preview: tokenFor('guides/_index') }).expect(404)
  })

  it('still needs the delivery key', async () => {
    await request(app.getHttpServer())
      .get(`/d/v1/${slug}/prod/content/landing/new?preview=${tokenFor('landing/new')}`)
      .expect(401)
  })
})
