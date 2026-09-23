import { NotFoundException } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { LookupAddress } from 'node:dns'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { KEY_BOUND_TO_OTHER_ENV } from '../src/documents/environment-param'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { EnvironmentDeletionService } from '../src/environments/environment-deletion.service'
import {
  Environment,
  type EnvironmentDocument,
} from '../src/environments/schemas/environment.schema'
import { ApiKey, type ApiKeyDocument } from '../src/keys/schemas/api-key.schema'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import { PRIVATE_ADDRESS } from '../src/webhooks/egress-guard'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  seedIndex,
  type TestKey,
  type TestProject,
} from './helpers/factory'
import { withTestApp, testKeys } from './setup'

describe('environment deletion', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let editorCookie: string[]
  let project: TestProject
  let stagingId: string
  let boundDelivery: TestKey
  let boundCli: TestKey
  let anywhere: TestKey

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    project = await createProject(ctx.app, cookie, { slug: 'envs', name: 'Envs' })

    const editor = await registerAndLogin(ctx.app)
    editorCookie = editor.cookie
    await http()
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    const created = await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    stagingId = created.body.id

    // Two documents in staging, one of them saved twice, one published; one
    // document in prod that must survive.
    const staging = docs(ctx.app, cookie, project.slug, 'staging')
    await staging.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await staging.put('landing/hero', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
    await staging.put('docs/intro', 'en-US', { type: 'md', content: '# Intro' }).expect(200)
    await staging.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    const prod = docs(ctx.app, cookie, project.slug, 'prod')
    await prod.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)

    // Folder metadata, which neither the management listing nor the count
    // calls a document — and which the deletion still has to remove.
    await seedIndex(ctx.app, {
      projectId: project.id,
      envId: stagingId,
      folder: 'docs/',
      settings: { defaultSchema: null },
    })

    boundDelivery = await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging site',
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    boundCli = await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging CI',
      scopes: ['content:read', 'content:write'],
      env: 'staging',
    })
    anywhere = await createKey(ctx.app, cookie, project.slug, {
      name: 'Anywhere',
      scopes: ['content:read'],
    })
  }, 30_000)
  afterAll(async () => {
    await ctx?.close()
  })

  it('reports how many live documents and unrevoked keys an environment holds', async () => {
    const staging = await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(staging.body).toMatchObject({
      id: stagingId,
      key: 'staging',
      name: 'Staging',
      isDefault: false,
      // Two, not three: staging also holds a `docs/_index`, and folder
      // metadata is not a document anywhere else in this API either — the
      // management listing excludes it by the same rule.
      documents: 2,
      keys: 2,
    })
    // The project-wide key belongs to no environment, so prod counts none.
    const prod = await http()
      .get(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Cookie', cookie)
      .expect(200)
    expect(prod.body).toMatchObject({ key: 'prod', documents: 1, keys: 0 })

    // A key may read it, like the list; an unknown key is a 404.
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Authorization', basicAuth(anywhere.keyId, anywhere.secret))
      .expect(200)
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/nope`)
      .set('Cookie', cookie)
      .expect(404)
  })

  it('serves a bound key its own environment and refuses it another', async () => {
    // A key minted for one environment is that environment's hands and no
    // other's, which is what `EnvironmentParamGuard` says on every other route
    // addressed by `:env` — counts of content the key may not read are still
    // that content.
    const bound = basicAuth(boundCli.keyId, boundCli.secret)
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Authorization', bound)
      .expect(200)
    const res = await http()
      .get(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Authorization', bound)
      .expect(403)
    expect(res.body).toEqual({ error: 'forbidden', message: KEY_BOUND_TO_OTHER_ENV })
  })

  it('refuses to delete the default environment, on the env field', async () => {
    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Cookie', cookie)
      .expect(422)
    expect(res.body).toEqual({
      error: 'validation_failed',
      message: 'Could not delete the environment.',
      fields: { env: 'The default environment cannot be deleted.' },
    })
  })

  it('answers 404 for an environment the project does not have, and 403 for an editor', async () => {
    await http()
      .delete(`/api/v1/projects/${project.slug}/environments/nope`)
      .set('Cookie', cookie)
      .expect(404)
    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', editorCookie)
      .expect(403)
    expect(res.body).toEqual({ error: 'forbidden', message: 'This needs the owner role.' })
  })

  it('aborts the whole cascade when the row is gone by the time it is written', async () => {
    // The one branch that can abort the transaction, and the one thing that
    // guarantees a lost race does not commit a half-cascade. "Deleting twice"
    // below never reaches it: the guard's `byKey` answers 404 first.
    const created = await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'doomed', name: 'Doomed' })
      .expect(201)
    const envId: string = created.body.id
    const doomed = docs(ctx.app, cookie, project.slug, 'doomed')
    await doomed.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await doomed.put('landing/hero', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
    await createKey(ctx.app, cookie, project.slug, {
      name: 'Doomed CI',
      scopes: ['content:read'],
      env: 'doomed',
    })

    const environments = ctx.app.get<Model<EnvironmentDocument>>(getModelToken(Environment.name))
    const environment = await environments.findById(envId).orFail().exec()
    // Somebody else's delete lands between the guard's lookup and the write.
    await environments.deleteOne({ _id: environment._id })

    await expect(ctx.app.get(EnvironmentDeletionService).remove(environment)).rejects.toThrow(
      NotFoundException,
    )

    // And nothing the callback had already written survives the abort.
    const scope = {
      projectId: new Types.ObjectId(project.id),
      envId: new Types.ObjectId(envId),
    }
    const documents = ctx.app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    const versions = ctx.app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersion.name),
    )
    const keys = ctx.app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))
    expect(await documents.countDocuments(scope)).toBe(1)
    expect(await versions.countDocuments(scope)).toBe(2)
    expect(await keys.countDocuments({ ...scope, revokedAt: null })).toBe(1)
  })

  it('deletes the environment, its content and its keys, and forgets its cache', async () => {
    // Warm the delivery cache so there is something to forget.
    const site = delivery(
      ctx.app,
      project.slug,
      'staging',
      basicAuth(boundDelivery.keyId, boundDelivery.secret),
    )
    await site.content('landing/hero', { locale: 'en-US' }).expect(200)
    expect(await testKeys(ctx.redis, `c:${project.id}:${stagingId}:*`)).not.toEqual([])
    const generationBefore = Number((await ctx.redis.get(`gen:${stagingId}`)) ?? 0)

    const res = await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    // Three documents, where the count said two: `deleted` reports rows
    // removed, and the `docs/_index` the count left out is a row.
    // `promotions: 0` because nothing has promoted into staging; the count is
    // on every deletion's answer all the same.
    expect(res.body).toEqual({ deleted: { documents: 3, versions: 4, keys: 2, promotions: 0 } })

    // The row is gone, from the list and by key.
    const list = await http()
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .expect(200)
    expect(list.body.map((env: { key: string }) => env.key)).toEqual(['prod'])
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(404)

    // Main's content is untouched — its history as well as its listing, which
    // is the half an over-broad `deleteMany` scope would take while leaving
    // the rows that make the listing look right.
    const prod = docs(ctx.app, cookie, project.slug, 'prod')
    const listed = await prod.list().expect(200)
    expect(listed.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])
    const history = await prod.versions('landing/hero', 'en-US').expect(200)
    expect(history.body.items).toHaveLength(1)

    // The bound keys are revoked and, their environment being gone, unnamed —
    // but `envDeleted` keeps them apart from a key that was never bound to
    // one, because `env: null` alone reads as "every environment", which is a
    // reach neither of these ever had. The project-wide key still works.
    const keys = await http()
      .get(`/api/v1/projects/${project.slug}/keys`)
      .set('Cookie', cookie)
      .expect(200)
    const byName = new Map(keys.body.map((key: { name: string }) => [key.name, key]))
    expect(byName.get('Staging site')).toMatchObject({
      revokedAt: expect.any(String),
      env: null,
      envDeleted: true,
    })
    expect(byName.get('Staging CI')).toMatchObject({
      revokedAt: expect.any(String),
      env: null,
      envDeleted: true,
    })
    expect(byName.get('Anywhere')).toMatchObject({
      revokedAt: null,
      env: null,
      envDeleted: false,
    })
    // Asserted by authenticating with it, not only by reading its row: an
    // over-broad `updateMany` scope would revoke it and still list it as live
    // in the answer this request had already read.
    await http()
      .get(`/api/v1/projects/${project.slug}`)
      .set('Authorization', basicAuth(anywhere.keyId, anywhere.secret))
      .expect(200)
    await http()
      .get(`/api/v1/projects/${project.slug}`)
      .set('Authorization', basicAuth(boundCli.keyId, boundCli.secret))
      .expect(401)
    await site.content('landing/hero', { locale: 'en-US' }).expect(401)

    // And the cache no longer holds an answer for it.
    expect(await testKeys(ctx.redis, `c:${project.id}:${stagingId}:*`)).toEqual([])
    // Two listeners answer this deletion, and both bump: `DeliveryInvalidation`
    // retires the listings, and `SearchIndexListener` bumps again after its own
    // write so the order the two run in cannot matter. So at least two, and
    // `toBe` would be an assertion about that order rather than about what a
    // reader depends on — which is that nothing cached under the old generation
    // is addressable any more.
    expect(Number(await ctx.redis.get(`gen:${stagingId}`))).toBeGreaterThanOrEqual(
      generationBefore + 2,
    )
  })

  it('deleting twice answers 404 the second time', async () => {
    await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(404)
  })

  it('counts the promotion records it removed with the environment', async () => {
    // Its own project, because the one above has already lost its `staging`.
    const fresh = await createProject(ctx.app, cookie)
    await http()
      .post(`/api/v1/projects/${fresh.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const deleted = await http()
      .delete(`/api/v1/projects/${fresh.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)

    // Zero, because nothing has promoted into it — but the field is there, and
    // Task 6's suite is what proves it counts.
    expect(deleted.body.deleted.promotions).toBe(0)
  })
})

/**
 * Its own application and its own project, rather than another case inside the
 * suite above: that one deletes `staging` halfway through and counts what
 * `prod` holds, and a preview URL test that renamed an environment or outlived
 * the deletion would be reading its fixtures. The routes under test are the
 * same ones.
 */
describe('an environment’s preview URL', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let slug: string
  let cliAuth: string

  /**
   * The preview URL is resolved before it is saved, by the same
   * `WebhookHttpClient.resolveForSave` a webhook URL is — so a table, as
   * `webhook-egress.e2e-spec.ts` uses, rather than whatever public DNS says
   * about `example.com` on the machine running the suite.
   */
  const RESOLVES: Record<string, LookupAddress[]> = {
    'www.example.com': [{ address: '93.184.216.34', family: 4 }],
    'staging.example.com': [{ address: '93.184.216.34', family: 4 }],
    'example.com': [{ address: '93.184.216.34', family: 4 }],
  }

  beforeAll(async () => {
    ctx = await withTestApp()
    jest.spyOn(ctx.app.get(DnsResolver), 'lookup').mockImplementation((hostname, _o, callback) => {
      const found = RESOLVES[hostname]
      if (found) callback(null, found)
      else
        callback(
          Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
          [],
        )
    })
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    const project = await createProject(ctx.app, cookie, {
      slug: 'preview-urls',
      name: 'Preview URLs',
    })
    slug = project.slug
    await http()
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const cli = await createKey(ctx.app, cookie, slug, { kind: 'cli' })
    cliAuth = basicAuth(cli.keyId, cli.secret)
  }, 30_000)
  afterAll(async () => {
    jest.restoreAllMocks()
    await ctx?.close()
  })

  it('is null until an owner sets one, and comes back on the view', async () => {
    const before = await http()
      .get(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .expect(200)
    expect(before.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'prod', previewUrl: null })]),
    )

    const patched = await http()
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)
    expect(patched.body).toMatchObject({
      key: 'prod',
      previewUrl: 'https://www.example.com/api/preview',
    })

    // And it is readable through the detail route the dialog opens on.
    const detail = await http()
      .get(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .expect(200)
    expect(detail.body.previewUrl).toBe('https://www.example.com/api/preview')
  })

  it('renames without touching the URL, and clears the URL without touching the name', async () => {
    await http()
      .patch(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://staging.example.com/api/preview' })
      .expect(200)

    const renamed = await http()
      .patch(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .send({ name: 'Staging area' })
      .expect(200)
    expect(renamed.body).toMatchObject({
      name: 'Staging area',
      previewUrl: 'https://staging.example.com/api/preview',
    })

    const cleared = await http()
      .patch(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .send({ previewUrl: null })
      .expect(200)
    expect(cleared.body).toMatchObject({ name: 'Staging area', previewUrl: null })
  })

  it('holds the URL to the webhook rules, with the webhook sentences', async () => {
    // The harness boots with WEBHOOK_ALLOW_HTTP=1 and
    // WEBHOOK_ALLOW_PRIVATE_NETWORKS=1, so the two switchable rules are
    // proved in `webhook-egress.e2e-spec.ts` against a suite booted without
    // them; what is checked here is that this route asks the same function.
    const refuse = async (previewUrl: unknown, sentence: string) => {
      const res = await http()
        .patch(`/api/v1/projects/${slug}/environments/prod`)
        .set('Cookie', cookie)
        .send({ previewUrl })
        .expect(422)
      expect(res.body).toMatchObject({
        error: 'validation_failed',
        message: 'Could not save the environment.',
        fields: { previewUrl: sentence },
      })
    }

    await refuse('', 'Enter a URL.')
    await refuse('  ', 'Enter a URL.')
    await refuse(`https://example.com/${'a'.repeat(2048)}`, 'Use at most 2048 characters.')
    await refuse('ftp://example.com/hook', 'Use an http:// or https:// URL.')
    await refuse('not a url at all', 'Use an http:// or https:// URL.')
    await refuse(
      'https://user:pass@example.com/preview',
      'Do not put a username or password in the URL.',
    )
    await refuse(42, 'Enter a URL.')
    // And the lookup half of the rule: the route asks `resolveForSave`, which
    // is the only way this host can be refused at all.
    await refuse('https://nowhere.example.com/preview', 'This host could not be resolved.')
  })

  it('is owners only, and answers 404 for an environment the project does not have', async () => {
    const editor = await registerAndLogin(ctx.app)
    await http()
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    await http()
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', editor.cookie)
      .send({ previewUrl: null })
      .expect(403)

    // An API key never has the owner role, whatever its scopes.
    await http()
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Authorization', cliAuth)
      .send({ previewUrl: null })
      .expect(403)

    await http()
      .patch(`/api/v1/projects/${slug}/environments/nope`)
      .set('Cookie', cookie)
      .send({ previewUrl: null })
      .expect(404)
  })
})

/**
 * The two rules the harness switches off, on the route that reuses them.
 *
 * `webhook-egress.e2e-spec.ts` proves the rules themselves; what is proved
 * here is that the preview URL is held to the installation's settings rather
 * than to a second, laxer copy of them — which a suite booted with both
 * switches on cannot show at all.
 */
describe('a preview URL under the installation’s egress settings', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let slug: string

  beforeAll(async () => {
    ctx = await withTestApp({
      env: { WEBHOOK_ALLOW_HTTP: '0', WEBHOOK_ALLOW_PRIVATE_NETWORKS: '0' },
    })
    jest.spyOn(ctx.app.get(DnsResolver), 'lookup').mockImplementation((hostname, _o, callback) =>
      callback(null, [
        {
          address: hostname === 'private.example.test' ? '10.0.0.1' : '93.184.216.34',
          family: 4,
        },
      ]),
    )
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    const project = await createProject(ctx.app, cookie, {
      slug: 'preview-egress',
      name: 'Preview egress',
    })
    slug = project.slug
  }, 30_000)
  afterAll(async () => {
    jest.restoreAllMocks()
    await ctx?.close()
  })

  const patch = (previewUrl: unknown) =>
    http()
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .send({ previewUrl })

  it('refuses http, a private literal and a name that resolves to a private address', async () => {
    const refuse = async (previewUrl: string, sentence: string) => {
      const res = await patch(previewUrl).expect(422)
      expect(`${previewUrl}: ${res.body.fields.previewUrl}`).toBe(`${previewUrl}: ${sentence}`)
      expect(res.body.message).toBe('Could not save the environment.')
    }

    await refuse('http://www.example.test/api/preview', 'Use an https:// URL.')
    await refuse('https://10.0.0.1/api/preview', PRIVATE_ADDRESS)
    await refuse('https://localhost/api/preview', PRIVATE_ADDRESS)
    await refuse('https://private.example.test/api/preview', PRIVATE_ADDRESS)

    // And a public name still saves, so the refusals above are the rule and
    // not the route being broken.
    await patch('https://www.example.test/api/preview').expect(200)
  })
})
