import { NotFoundException } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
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
    expect(res.body).toEqual({ deleted: { documents: 3, versions: 4, keys: 2 } })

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
    expect(Number(await ctx.redis.get(`gen:${stagingId}`))).toBe(generationBefore + 1)
  })

  it('deleting twice answers 404 the second time', async () => {
    await http()
      .delete(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(404)
  })
})
