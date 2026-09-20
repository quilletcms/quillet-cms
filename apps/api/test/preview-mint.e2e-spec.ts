import type { INestApplication } from '@nestjs/common'
import type { LookupAddress } from 'node:dns'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import { PreviewTokenSigner } from '../src/preview/preview-token'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('minting a preview token', () => {
  let harness: TestApp
  let app: INestApplication
  let slug: string
  let projectId: string
  let envId: string
  let cookie: string[]
  let api: DocumentsClient
  let editorCookie: string[]
  let viewerCookie: string[]
  let cliAuth: string

  /**
   * The preview URL is resolved before it is saved, by the same
   * `WebhookHttpClient.resolveForSave` a webhook URL is — so a table, as
   * `environments.e2e-spec.ts` uses, rather than whatever public DNS says
   * about `example.com` on the machine running the suite.
   */
  const RESOLVES: Record<string, LookupAddress[]> = {
    'www.example.com': [{ address: '93.184.216.34', family: 4 }],
  }

  const mint = (auth: string[] | string, body: unknown, env = 'prod') => {
    const req = request(app.getHttpServer()).post(
      `/api/v1/projects/${slug}/envs/${env}/preview-tokens`,
    )
    return (Array.isArray(auth) ? req.set('Cookie', auth) : req.set('Authorization', auth)).send(
      body,
    )
  }

  const setPreviewUrl = (previewUrl: string | null, env = 'prod') =>
    request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}/environments/${env}`)
      .set('Cookie', cookie)
      .send({ previewUrl })
      .expect(200)

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    jest.spyOn(app.get(DnsResolver), 'lookup').mockImplementation((hostname, _o, callback) => {
      const found = RESOLVES[hostname]
      if (found) callback(null, found)
      else
        callback(
          Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
          [],
        )
    })

    const owner = await registerAndLogin(app)
    cookie = owner.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    api = docs(app, cookie, slug, 'prod')

    for (const [role, target] of [
      ['editor', 'editorCookie'],
      ['viewer', 'viewerCookie'],
    ] as const) {
      const member = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/members`)
        .set('Cookie', cookie)
        .send({ email: member.user.email, role })
        .expect(201)
      if (target === 'editorCookie') editorCookie = member.cookie
      else viewerCookie = member.cookie
    }

    const cli = await createKey(app, cookie, slug, { kind: 'cli', scopes: ['content:write'] })
    cliAuth = basicAuth(cli.keyId, cli.secret)

    // Saved and never published: a preview is for exactly this document.
    await api.put('landing/draft', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hi' } }).expect(200)
    await api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
  }, 60_000)

  afterAll(async () => {
    jest.restoreAllMocks()
    await harness?.close()
  })

  it('refuses until the environment has a preview URL', async () => {
    const res = await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(422)
    expect(res.body).toEqual({
      error: 'validation_failed',
      message: 'Could not open the preview.',
      fields: { _form: 'Set a website preview URL for this environment first.' },
    })
  })

  it('names the missing preview URL before a locale the project does not have', async () => {
    // The order of the refusals, pinned: the `_form` sentence is the one with
    // an instruction attached and is true whatever was asked for.
    const res = await mint(cookie, { key: 'landing/draft', locale: 'fr-FR' }).expect(422)
    expect(res.body.fields).toEqual({
      _form: 'Set a website preview URL for this environment first.',
    })
  })

  it('mints for an editor and for an owner, and composes the url', async () => {
    await setPreviewUrl('https://www.example.com/api/preview')

    for (const who of [cookie, editorCookie]) {
      const res = await mint(who, { key: 'landing/draft', locale: 'en-US' }).expect(201)
      expect(Object.keys(res.body).sort()).toEqual(['expiresAt', 'token', 'url'])

      const scope = app.get(PreviewTokenSigner).verify(res.body.token)
      expect(scope).toMatchObject({
        projectId,
        envId,
        key: 'landing/draft',
        locale: 'en-US',
      })

      // Fifteen minutes, give or take the round trip.
      const ahead = new Date(res.body.expiresAt).getTime() - Date.now()
      expect(ahead).toBeGreaterThan(890_000)
      expect(ahead).toBeLessThanOrEqual(900_000)

      const url = new URL(res.body.url)
      expect(url.origin + url.pathname).toBe('https://www.example.com/api/preview')
      expect(url.searchParams.get('token')).toBe(res.body.token)
      expect(url.searchParams.get('key')).toBe('landing/draft')
      expect(url.searchParams.get('locale')).toBe('en-US')
    }
  })

  it('keeps a query the preview URL already carries', async () => {
    await setPreviewUrl('https://www.example.com/api/preview?secret=abc')
    const res = await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
    const url = new URL(res.body.url)
    expect(url.searchParams.get('secret')).toBe('abc')
    expect(url.searchParams.get('key')).toBe('landing/draft')
    await setPreviewUrl('https://www.example.com/api/preview')
  })

  it('mints for a published document as readily as for a draft', async () => {
    await mint(cookie, { key: 'landing/hero', locale: 'en-US' }).expect(201)
  })

  it('answers 404 for a key this environment does not have', async () => {
    const res = await mint(cookie, { key: 'landing/nothing', locale: 'en-US' }).expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'No such document.' })
    // A key that exists in another locale only is still not this document.
    const other = await mint(cookie, { key: 'landing/draft', locale: 'de-DE' }).expect(404)
    expect(other.body.message).toBe('No such document.')
  })

  it('answers 422 for a locale the project does not have', async () => {
    const res = await mint(cookie, { key: 'landing/draft', locale: 'fr-FR' }).expect(422)
    expect(res.body).toMatchObject({
      message: 'Could not open the preview.',
      fields: { locale: 'This project does not have a fr-FR locale.' },
    })
  })

  it('refuses a viewer, and refuses a key however scoped', async () => {
    await mint(viewerCookie, { key: 'landing/draft', locale: 'en-US' }).expect(403)

    const res = await mint(cliAuth, { key: 'landing/draft', locale: 'en-US' }).expect(403)
    expect(res.body).toEqual({
      error: 'forbidden',
      message: 'This needs a person: sign in or use a personal token.',
    })
  })

  it('stops at thirty a minute for one person', async () => {
    const fresh = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: fresh.user.email, role: 'editor' })
      .expect(201)

    for (let i = 0; i < 30; i++) {
      await mint(fresh.cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
    }
    const over = await mint(fresh.cookie, { key: 'landing/draft', locale: 'en-US' }).expect(429)
    expect(over.body.error).toBe('rate_limited')
    expect(over.headers['retry-after']).toBe('60')
    // Somebody else's budget is untouched: the counter is per actor.
    await mint(cookie, { key: 'landing/draft', locale: 'en-US' }).expect(201)
  }, 30_000)

  it('answers 404 for an environment the project does not have', async () => {
    await mint(cookie, { key: 'landing/draft', locale: 'en-US' }, 'nope').expect(404)
  })
})
