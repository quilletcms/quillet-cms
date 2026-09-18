import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import { ASSET_STORE, originalKey, type AssetStore } from '../src/assets/store/asset-store'
import { contentHash } from '../src/documents/content-hash'
import { backup, stageBody, type Archive } from './helpers/archive'
import {
  assets,
  createProject,
  docs,
  imports,
  registerAndLogin,
  type AssetsClient,
  type DocumentsClient,
  type ImportClient,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** A project built by hand, and the archive read back off it. */
type Source = {
  project: TestProject
  archive: Archive
  /** The asset ids, in the order the fixture created them. */
  assetIds: { logo: string; secret: string }
  /** The asset rows as they stood, captured before the source gave its ids up. */
  assetRows: Record<string, unknown>[]
}

/** Somewhere to restore into: a project with the same locales and empty environments. */
type Target = {
  project: TestProject
  api: ImportClient
  documents: (env: string) => DocumentsClient
  files: AssetsClient
}

const LOCALES = ['en-US', 'de-DE']

describe('importing a project archive', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    cookie = (await registerAndLogin(app)).cookie
  }, 30_000)

  afterAll(async () => {
    await harness.close()
  })

  /** A project with two environments, folders, assets, history and a schema. */
  async function makeSource(): Promise<Source> {
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: LOCALES,
    })
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const files = assets(app, cookie, project.slug)
    const brand = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/folders`)
      .set('Cookie', cookie)
      .send({ name: 'Brand' })
      .expect(201)
    const logo = await files
      .upload('pixel.png', { alt: 'A pixel', folder: brand.body.id as string })
      .expect(201)
    const secret = await files.upload('wide.png', { visibility: 'private' }).expect(201)

    const prod = docs(app, cookie, project.slug, 'prod')
    await prod
      .put('_schemas/hero', undefined, {
        type: 'json',
        content: {
          type: 'object',
          required: ['headline'],
          properties: { headline: { type: 'string' }, image: { type: 'object' } },
          'x-quillet': { preview: 'headline' },
        },
      })
      .expect(200)
    await prod
      .put('landing/_index', undefined, { type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)
    await prod
      .put('landing/spring', undefined, {
        type: 'json',
        title: 'Spring',
        tags: ['campaign'],
        content: { headline: 'Spring sale', image: { $asset: logo.body.id as string } },
        message: 'first cut',
      })
      .expect(200)
    // Published, and then moved on, so the publish pointer is not at the head —
    // the one shape a lossy restore cannot reproduce.
    await prod.publish([{ key: '_schemas/hero' }, { key: 'landing/spring' }]).expect(200)
    await prod
      .put('landing/spring', undefined, {
        type: 'json',
        title: 'Spring',
        tags: ['campaign'],
        content: { headline: 'Spring sale, extended', image: { $asset: logo.body.id as string } },
        message: 'second cut',
      })
      .expect(200)
    await prod
      .put('landing/spring', 'de-DE', {
        type: 'json',
        content: { headline: 'Frühlingsaktion' },
      })
      .expect(200)
    await prod
      .put('guides/intro', undefined, { type: 'md', content: '# Intro\n\nHello.' })
      .expect(200)
    await prod
      .put('guides/private', undefined, {
        type: 'json',
        content: { headline: 'Behind the curtain', image: { $asset: secret.body.id as string } },
        schema: 'hero',
      })
      .expect(200)

    const staging = docs(app, cookie, project.slug, 'staging')
    await staging
      .put('notes/first', undefined, { type: 'text', content: 'staging only' })
      .expect(200)

    const archive = await backup(app, cookie, {
      slug: project.slug,
      projectId: project.id,
      locales: LOCALES,
      environments: ['prod', 'staging'],
    })

    // `Asset._id` is the primary key of the whole collection, so an asset id is
    // unique across the instance rather than within a project: a restore can
    // only reuse the archive's ids once the project they came from has given
    // them up. Standing in for "the source instance is gone", which is the
    // situation a restore is for — and the rows are captured first, because
    // they are what the round trip is diffed against.
    const model = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
    const assetRows = await model
      .find({ projectId: new Types.ObjectId(project.id) })
      .lean<Record<string, unknown>[]>()
      .exec()
    await model.deleteMany({ projectId: new Types.ObjectId(project.id) }).exec()

    return {
      project,
      archive,
      assetIds: { logo: logo.body.id as string, secret: secret.body.id as string },
      assetRows,
    }
  }

  /** An empty project with the same locales and an environment per source one. */
  async function makeTarget(): Promise<Target> {
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: LOCALES,
    })
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    return {
      project,
      api: imports(app, cookie, project.slug),
      documents: (env: string) => docs(app, cookie, project.slug, env),
      files: assets(app, cookie, project.slug),
    }
  }

  describe('staging', () => {
    it('accepts a whole archive and says which bytes it still needs', async () => {
      const source = await makeSource()
      const target = await makeTarget()

      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      expect(staged.body).toMatchObject({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        environments: ['prod', 'staging'],
        assets: {
          needed: expect.arrayContaining([source.assetIds.logo, source.assetIds.secret]),
          reused: [],
        },
      })
      expect(new Date(staged.body.expiresAt as string).getTime()).toBeGreaterThan(Date.now())

      const state = await target.api.get(staged.body.id as string).expect(200)
      expect(state.body).toMatchObject({
        state: 'staging',
        committed: [],
        assets: { received: [], missing: expect.arrayContaining([source.assetIds.logo]) },
      })
    })

    it('refuses an archive written in a format it cannot read', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive)
      const answer = await target.api
        .stage({ ...body, manifest: { ...(body.manifest as object), format: 2 } })
        .expect(422)
      expect(answer.body.fields).toHaveProperty(['manifest.format'])
    })

    it('refuses an environment that already holds documents', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      await target
        .documents('prod')
        .put('already/here', undefined, { type: 'text', content: 'mine' })
        .expect(200)

      const answer = await target.api.stage(stageBody(source.archive)).expect(409)
      expect(answer.body).toMatchObject({
        error: 'not_empty',
        environments: [{ env: 'prod', documents: 1 }],
      })
    })

    it('refuses an environment the project does not have', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive)
      const documents = body.documents as Record<string, unknown>
      const answer = await target.api
        .stage({ ...body, documents: { ...documents, nowhere: documents.prod } })
        .expect(422)
      expect(answer.body.fields['documents.nowhere']).toContain('No such environment')
    })

    it('names every locale the project is missing', async () => {
      const source = await makeSource()
      const narrow = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US'],
      })
      const answer = await imports(app, cookie, narrow.slug)
        .stage(stageBody(source.archive))
        .expect(422)
      expect(answer.body.fields.locales).toContain('de-DE')
    })

    it('recomputes every contentHash and refuses one that does not match', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = structuredClone(body.documents) as Record<string, unknown[]>
      const entry = documents.prod.find(
        (one) =>
          (one as { document: { key: string; locale: string } }).document.key ===
            'landing/spring' &&
          (one as { document: { key: string; locale: string } }).document.locale === 'en-US',
      ) as { document: { key: string; locale: string }; versions: { body: unknown }[] }
      entry.versions[0].body = { headline: 'Tampered with' }

      const answer = await target.api.stage({ ...body, documents }).expect(422)
      expect(
        Object.keys(answer.body.fields as Record<string, string>).some((field) =>
          field.startsWith('documents.prod.landing/spring.en-US.versions.'),
        ),
      ).toBe(true)
    })

    it('refuses a version history with a gap in it', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = structuredClone(body.documents) as Record<string, unknown[]>
      const entry = documents.prod.find(
        (one) =>
          (one as { document: { key: string; locale: string } }).document.key ===
            'landing/spring' &&
          (one as { document: { key: string; locale: string } }).document.locale === 'en-US',
      ) as { versions: { number: number }[] }
      entry.versions[0].number = 9

      const answer = await target.api.stage({ ...body, documents }).expect(422)
      expect(
        (answer.body.fields as Record<string, string>)[
          'documents.prod.landing/spring.en-US.versions'
        ],
      ).toBeDefined()
    })

    it('refuses a reference to a key the same environment does not carry', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = structuredClone(body.documents) as Record<string, unknown[]>
      const entry = documents.prod.find(
        (one) =>
          (one as { document: { key: string; locale: string } }).document.key ===
            'landing/spring' &&
          (one as { document: { key: string; locale: string } }).document.locale === 'en-US',
      ) as { versions: { body: Record<string, unknown>; contentHash: string }[] }
      entry.versions[0].body = { ...entry.versions[0].body, hero: { $ref: 'nothing/here' } }
      entry.versions[0].contentHash = contentHash(entry.versions[0].body)

      const answer = await target.api.stage({ ...body, documents }).expect(422)
      expect(
        Object.values(answer.body.fields as Record<string, string>).some((message) =>
          message.includes('nothing/here'),
        ),
      ).toBe(true)
    })

    it('refuses a pointer at an asset neither the archive nor the project holds', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = structuredClone(body.documents) as Record<string, unknown[]>
      const entry = documents.prod.find(
        (one) =>
          (one as { document: { key: string; locale: string } }).document.key ===
            'landing/spring' &&
          (one as { document: { key: string; locale: string } }).document.locale === 'en-US',
      ) as { versions: { body: Record<string, unknown>; contentHash: string }[] }
      entry.versions[0].body = {
        ...entry.versions[0].body,
        image: { $asset: 'aaaaaaaaaaaaaaaaaaaaaaaaaa' },
      }
      entry.versions[0].contentHash = contentHash(entry.versions[0].body)

      const answer = await target.api.stage({ ...body, documents }).expect(422)
      expect(
        Object.values(answer.body.fields as Record<string, string>).some((message) =>
          message.includes('aaaaaaaaaaaaaaaaaaaaaaaaaa'),
        ),
      ).toBe(true)
    })

    it('refuses an asset id the project already holds with different bytes', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // The same id, different bytes: uploaded here and then given the
      // archive's id, which is the collision the archive cannot resolve.
      const mine = await target.files.upload('noise.jpg').expect(201)
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      archived[0].id = mine.body.id as string

      const answer = await target.api.stage({ ...body, assets: archived }).expect(409)
      expect(answer.body.error).toBe('asset_conflict')
    })

    it('reuses an asset the project already holds with the same id and bytes', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = (body.assets as Record<string, unknown>[])[0]
      // Seeded straight through the model: an upload would mint a new id, and
      // what is being proven is that the *archived* id is reused.
      await seedAsset(app, target.project.id, archived, source.archive.bytes)

      const staged = await target.api.stage(body).expect(201)
      expect(staged.body.assets.reused).toEqual([archived.id])
      expect(staged.body.assets.needed).not.toContain(archived.id)
    })
  })

  describe('uploading bytes', () => {
    it('takes each file, verifies it and marks it received', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string

      for (const assetId of staged.body.assets.needed as string[]) {
        const answer = await target.api
          .bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer)
          .expect(200)
        expect(answer.body.assets.received).toContain(assetId)
      }
      const state = await target.api.get(id).expect(200)
      expect(state.body.assets.missing).toEqual([])
    })

    it('refuses bytes that do not hash to what the archive recorded', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const assetId = (staged.body.assets.needed as string[])[0]

      const answer = await target.api
        .bytes(staged.body.id as string, assetId, Buffer.from('not the file'))
        .expect(422)
      expect(answer.body.fields.file).toContain('the archive says')
      const state = await target.api.get(staged.body.id as string).expect(200)
      expect(state.body.assets.received).toEqual([])
    })

    it('refuses bytes whose sniffed type is not the one the archive recorded', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      // The same bytes, described as something they are not: the hash agrees
      // and the sniff does not.
      archived[0].mime = 'application/pdf'
      const staged = await target.api.stage({ ...body, assets: archived }).expect(201)
      const assetId = String(archived[0].id)

      const answer = await target.api
        .bytes(staged.body.id as string, assetId, source.archive.bytes.get(assetId) as Buffer)
        .expect(422)
      expect(answer.body.fields.file).toContain('application/pdf')
    })

    it('answers 404 for an asset the archive does not carry', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)

      await target.api
        .bytes(staged.body.id as string, 'aaaaaaaaaaaaaaaaaaaaaaaaaa', Buffer.from('x'))
        .expect(404)
    })

    it('treats a re-sent file as a no-op', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      const bytes = source.archive.bytes.get(assetId) as Buffer

      await target.api.bytes(id, assetId, bytes).expect(200)
      // Nonsense the second time, and still a 200: a received asset is never
      // read again, which is what makes a resumed upload safe to overlap.
      const answer = await target.api.bytes(id, assetId, Buffer.from('nonsense')).expect(200)
      expect(answer.body.assets.received).toContain(assetId)
    })
  })
})

/** One asset row and its bytes, written exactly as the archive describes them. */
async function seedAsset(
  app: INestApplication,
  projectId: string,
  archived: Record<string, unknown>,
  bytes: Map<string, Buffer>,
): Promise<void> {
  const model = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
  const id = String(archived.id)
  const buffer = bytes.get(id)
  if (!buffer) throw new Error(`seedAsset: no bytes for ${id}`)
  const directory = await mkdtemp(join(tmpdir(), 'quillet-import-test-'))
  const path = join(directory, 'bytes')
  await writeFile(path, buffer)
  const store = app.get<AssetStore>(ASSET_STORE)
  await store.put(originalKey(projectId, id), {
    path,
    size: buffer.length,
    mime: String(archived.mime),
  })
  await model.create({
    _id: id,
    projectId: new Types.ObjectId(projectId),
    name: archived.name,
    filename: archived.name,
    mime: archived.mime,
    size: archived.size,
    sha256: archived.sha256,
    width: archived.width,
    height: archived.height,
    animated: archived.animated,
    alt: archived.alt,
    visibility: archived.visibility,
    folderId: null,
    storageKey: originalKey(projectId, id),
    createdBy: archived.createdBy,
  })
}
