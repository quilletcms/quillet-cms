import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection } from 'mongoose'
import { Types } from 'mongoose'
import request from 'supertest'
import { ASSET_STORE, originalKey, type AssetStore } from '../src/assets/store/asset-store'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  seedWebhook,
  type TestProject,
} from './helpers/factory'
import { withTestApp } from './setup'

/**
 * Deleting a project, with everything in it.
 *
 * Owners only. The project, its environments, documents and versions, its
 * assets and their files, its keys, webhooks and their deliveries, its folders,
 * imports, search entries, promotion records and memberships all go; its slug
 * and every old one are free again.
 */
describe('deleting a project', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  let cookie: string[]

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
  })
  afterAll(async () => {
    await ctx?.close()
  })

  const remove = (slug: string, auth = cookie) =>
    http().delete(`/api/v1/projects/${slug}`).set('Cookie', auth)

  /** How many rows of each collection still name this project. */
  async function rowsOf(projectId: string): Promise<Record<string, number>> {
    const db = ctx.app.get<Connection>(getConnectionToken()).db!
    const id = new Types.ObjectId(projectId)
    const names = [
      'environments',
      'memberships',
      'documents',
      'document_versions',
      'assets',
      'asset_folders',
      'api_keys',
      'webhook_subscriptions',
      'webhook_deliveries',
      'search_entries',
      'promotions',
      'imports',
    ]
    const counts: Record<string, number> = {}
    for (const name of names) {
      counts[name] = await db.collection(name).countDocuments({ projectId: id })
    }
    counts.projects = await db.collection('projects').countDocuments({ _id: id })
    return counts
  }

  /** A project with something in every place a project keeps things. */
  async function aFullProject(): Promise<{ project: TestProject; assetId: string }> {
    const project = await createProject(ctx.app, cookie)
    const prod = docs(ctx.app, cookie, project.slug, 'prod')
    await prod.put('guides/intro', 'en-US', { type: 'md', content: '# Intro\n' }).expect(200)
    await prod.publish([{ key: 'guides/intro', locale: 'en-US' }]).expect(200)
    const asset = (await assets(ctx.app, cookie, project.slug).upload('pixel.png').expect(201))
      .body as { id: string }
    await createKey(ctx.app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    await seedWebhook(ctx.app, { projectId: project.id, events: ['content.published'] })
    return { project, assetId: asset.id }
  }

  it('removes the project and everything in it, files included', async () => {
    const { project, assetId } = await aFullProject()
    const store = ctx.app.get<AssetStore>(ASSET_STORE)
    expect(await store.head(originalKey(project.id, assetId))).not.toBeNull()

    await remove(project.slug).expect(204)

    await http().get(`/api/v1/projects/${project.slug}`).set('Cookie', cookie).expect(404)
    const listed = await http().get('/api/v1/projects').set('Cookie', cookie).expect(200)
    expect(listed.body.map((one: { id: string }) => one.id)).not.toContain(project.id)

    const left = await rowsOf(project.id)
    expect(Object.entries(left).filter(([, count]) => count > 0)).toEqual([])
    expect(await store.head(originalKey(project.id, assetId))).toBeNull()
  })

  it('stops the project’s keys working', async () => {
    const project = await createProject(ctx.app, cookie)
    const key = await createKey(ctx.app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    await remove(project.slug).expect(204)

    const read = await http()
      .get(`/d/v1/${project.slug}/prod/content/guides/intro`)
      .set('Authorization', basicAuth(key.keyId, key.secret))
    expect([401, 404]).toContain(read.status)
  })

  it('frees the slug and every old one', async () => {
    const project = await createProject(ctx.app, cookie)
    const renamed = `${project.slug}-renamed`
    await http()
      .patch(`/api/v1/projects/${project.slug}`)
      .set('Cookie', cookie)
      .send({ slug: renamed })
      .expect(200)

    await remove(renamed).expect(204)

    await createProject(ctx.app, cookie, { slug: project.slug })
    await createProject(ctx.app, cookie, { slug: renamed })
  })

  it('leaves the other projects alone', async () => {
    const { project: kept } = await aFullProject()
    const before = await rowsOf(kept.id)
    const { project: gone } = await aFullProject()

    await remove(gone.slug).expect(204)

    expect(await rowsOf(kept.id)).toEqual(before)
  })

  it('is for owners only', async () => {
    const project = await createProject(ctx.app, cookie)
    const editor = await registerAndLogin(ctx.app)
    await http()
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', cookie)
      .send({ email: editor.user.email, role: 'editor' })
      .expect(201)

    await remove(project.slug, editor.cookie).expect(403)
    await http().get(`/api/v1/projects/${project.slug}`).set('Cookie', cookie).expect(200)
  })

  it('answers 404 for a project that is not there, or not the caller’s', async () => {
    await remove('never-was').expect(404)
    const project = await createProject(ctx.app, cookie)
    const stranger = await registerAndLogin(ctx.app)
    await remove(project.slug, stranger.cookie).expect(404)
  })
})
