import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { EnvironmentsService } from '../../src/environments/environments.service'
import { ApiKey, type ApiKeyDocument } from '../../src/keys/schemas/api-key.schema'
import { Project, type ProjectDocument } from '../../src/projects/schemas/project.schema'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  type DeliveryClient,
  type DocumentsClient,
  type TestKey,
} from './factory'

// The access-limits fixture the delivery, lake and search suites share.
//
// One builder rather than a copy in each suite, so all three read the same
// project: the folder `email/` and the lake `mail` are limited to the group
// `mail`; `site/` and the lake `all` are public. A suite that changes a limit
// or moves a key does so on this project after its read-only cases have run.

/** What a delivery read of the fixture can be asked as. */
export type AccessReader = 'M' | 'W' | 'N'

/** One project with groups, limits, content and a key in each place a key can be. */
export type AccessFixture = {
  slug: string
  projectId: string
  envId: string
  /** The owner's management client for `prod`. */
  api: DocumentsClient
  /** `M` is in `mail`, `W` in `web`, `N` in no group. */
  keys: Record<AccessReader, TestKey>
  /** A delivery client per key. */
  d: Record<AccessReader, DeliveryClient>
  /** A delivery client for a key minted on the spot, in `group` or none. */
  mint: (group?: string) => Promise<{ key: TestKey; d: DeliveryClient }>
  /** Sets one limit, as the owner. */
  setLimit: (
    kind: 'folder' | 'lake',
    path: string,
    access: 'public' | 'limited',
    groups?: string[],
  ) => Promise<void>
  /** Moves a key to another group, or to none, as the owner. */
  moveKey: (keyId: string, group: string | null) => Promise<void>
  /**
   * Takes a group out of the project's groups, straight in Mongo, and nothing
   * else: every key in it and every limit naming it still hold its id.
   */
  dropGroup: (name: string) => Promise<void>
  /** Removes `groupId` from a key's row, as a row minted before access groups has none. */
  forgetKeyGroup: (keyId: string) => Promise<void>
}

/**
 * Groups `mail` and `web`. Folder `email/` and lake `mail` limited to `mail`.
 * Published: `email/welcome` and `site/home` (Markdown, both holding the word
 * "unicorn"), `site/card` holding `{ "$ref": "email/welcome" }`, the lake
 * `mail` holding `email/welcome` and the public lake `all` holding both pages.
 */
export async function seedAccessProject(
  app: INestApplication,
  cookie: string[],
): Promise<AccessFixture> {
  const http = () => request(app.getHttpServer())
  const project = await createProject(app, cookie)
  const base = `/api/v1/projects/${project.slug}`
  const api = docs(app, cookie, project.slug, 'prod')

  for (const name of ['mail', 'web']) {
    await http().post(`${base}/access/groups`).set('Cookie', cookie).send({ name }).expect(201)
  }

  const setLimit: AccessFixture['setLimit'] = async (kind, path, access, groups) => {
    await http()
      .put(`${base}/access/limits`)
      .set('Cookie', cookie)
      .send({ kind, path, access, ...(groups ? { groups } : {}) })
      .expect(200)
  }
  await setLimit('folder', 'email/', 'limited', ['mail'])
  await setLimit('lake', 'mail', 'limited', ['mail'])

  await api
    .put('email/welcome', undefined, { type: 'md', content: 'A unicorn writes to you.' })
    .expect(200)
  await api
    .put('site/home', undefined, { type: 'md', content: 'A unicorn lives here.' })
    .expect(200)
  await api
    .put('site/card', undefined, { type: 'json', content: { $ref: 'email/welcome' } })
    .expect(200)
  await api
    .put('_lakes/mail', undefined, {
      type: 'json',
      content: { welcome: { $ref: 'email/welcome' } },
    })
    .expect(200)
  await api
    .put('_lakes/all', undefined, {
      type: 'json',
      content: { welcome: { $ref: 'email/welcome' }, home: { $ref: 'site/home' } },
    })
    .expect(200)
  await api
    .publish(
      ['email/welcome', 'site/home', 'site/card', '_lakes/mail', '_lakes/all'].map((key) => ({
        key,
      })),
    )
    .expect(200)

  const moveKey: AccessFixture['moveKey'] = async (keyId, group) => {
    await http().patch(`${base}/keys/${keyId}`).set('Cookie', cookie).send({ group }).expect(200)
  }
  const mint: AccessFixture['mint'] = async (group) => {
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    if (group) await moveKey(key.keyId, group)
    return { key, d: delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret)) }
  }

  const [m, w, n] = [await mint('mail'), await mint('web'), await mint()]
  const keyRows = () => app.get<Model<ApiKeyDocument>>(getModelToken(ApiKey.name))

  return {
    slug: project.slug,
    projectId: project.id,
    envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
    api,
    keys: { M: m.key, W: w.key, N: n.key },
    d: { M: m.d, W: w.d, N: n.d },
    mint,
    setLimit,
    moveKey,
    dropGroup: async (name) => {
      const projects = app.get<Model<ProjectDocument>>(getModelToken(Project.name))
      await projects.updateOne({ slug: project.slug }, { $pull: { accessGroups: { name } } })
    },
    forgetKeyGroup: async (keyId) => {
      await keyRows().collection.updateOne({ keyId }, { $unset: { groupId: '' } })
    },
  }
}
