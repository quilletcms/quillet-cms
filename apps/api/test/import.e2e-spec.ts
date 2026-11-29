import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { createHash } from 'node:crypto'
import { Types, type Model } from 'mongoose'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { DOCUMENTS_IMPORTED } from '../src/import/import.events'
import request from 'supertest'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import {
  ASSET_STORE,
  importKey,
  originalKey,
  type AssetStore,
} from '../src/assets/store/asset-store'
import { BUSY_COMMITTING, ImportsService, VERSION_TOO_LARGE } from '../src/import/imports.service'
import { SchemasService } from '../src/schemas/schemas.service'
import {
  ImportDocument,
  type ImportDocumentDocument,
} from '../src/import/schemas/import-document.schema'
import {
  IMPORT_COMMIT_GRACE_MS,
  ProjectImport,
  type ProjectImportDocument,
} from '../src/import/schemas/import.schema'
import { contentHash } from '../src/documents/content-hash'
import { BAD_LAKE_PATH, lakePathInsideCopy } from '../src/documents/lake-rules'
import { RESERVED_REFERENCE } from '../src/schemas/references'
import { backup, documentPath, stageBody, type Archive } from './helpers/archive'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  imports,
  registerAndLogin,
  seedDocument,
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

  /** The target project's environments, as the API reports them. */
  async function environmentsOf(slug: string): Promise<{ id: string; key: string }[]> {
    const answer = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .expect(200)
    return answer.body as { id: string; key: string }[]
  }

  function envIdOf(environments: { id: string; key: string }[], key: string): string {
    const found = environments.find((one) => one.key === key)
    if (!found) throw new Error(`no environment ${key}`)
    return found.id
  }

  describe('the archive this suite builds', () => {
    it('names every document the way format 1 does', async () => {
      const source = await makeSource()
      // The CLI writes `envs/<env>/documents/<key>.<locale>.json`, and this
      // suite's fixture builder has to agree with that or it is proving the
      // round trip of a format nothing else writes.
      const paths = source.archive.documents.prod.map((entry) =>
        documentPath('prod', String(entry.document.key), String(entry.document.locale)),
      )
      expect(paths).toContain('envs/prod/documents/landing/spring.en-US.json')
      expect(paths).toContain('envs/prod/documents/landing/spring.de-DE.json')
      expect(paths).toContain('envs/prod/documents/_schemas/hero.en-US.json')
      // The `_index` the listing hides is in the archive all the same.
      expect(paths).toContain('envs/prod/documents/landing/_index.en-US.json')
    })
  })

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

    /**
     * The shape the CLI actually sends. An archive's metadata is every version
     * of every document with its body, so `restore` gzips it — and if the
     * parser were built with `inflate` off, this would arrive as bytes nothing
     * could read rather than as a refusal anybody would notice.
     */
    it('reads a gzipped body', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const packed = gzipSync(Buffer.from(JSON.stringify(stageBody(source.archive))))

      const staged = await request(app.getHttpServer())
        .post(`/api/v1/projects/${target.project.slug}/import`)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        // Superagent would otherwise run `JSON.stringify` over the Buffer and
        // send the text of it under a header promising gzip.
        .serialize((body: unknown) => body as string)
        .send(packed)
        .expect(201)
      expect(staged.body.environments).toEqual(['prod', 'staging'])
      expect(staged.body.assets.needed).toEqual(
        expect.arrayContaining([source.assetIds.logo, source.assetIds.secret]),
      )
    })

    /**
     * The other half of the same promise. A 200MB archive that loses its
     * connection arrives as bytes zlib cannot open, and that is the caller's
     * bad file rather than an outage — so it has to read as a refusal instead
     * of a 500 that pages somebody.
     */
    it('refuses a body that says gzip and is not', async () => {
      const target = await makeTarget()
      const answer = await request(app.getHttpServer())
        .post(`/api/v1/projects/${target.project.slug}/import`)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        .serialize((body: unknown) => body as string)
        .send(Buffer.from('{"manifest":{"format":1}}'))
        .expect(400)
      expect(answer.body.error).toBe('bad_request')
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

    it('refuses a folder tree with a loop in it', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      // Two folders, each the other's parent. `restoreFolders` resolves parents
      // before children, so a loop is a walk with no end — and this runs on a
      // shared process, so it has to be refused before anything is written.
      body.folders = [
        { id: 'f1', name: 'One', parentId: 'f2' },
        { id: 'f2', name: 'Two', parentId: 'f1' },
      ]
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['folders.f1.parentId']).toMatch(/loop/i)
    })

    it('refuses a folder that is its own parent', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      body.folders = [{ id: 'f1', name: 'One', parentId: 'f1' }]
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['folders.f1.parentId']).toMatch(/loop/i)
    })

    it('refuses a folder tree deeper than the cap', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      // Six deep, one past `MAX_FOLDER_DEPTH`.
      body.folders = Array.from({ length: 6 }, (_, at) => ({
        id: `f${at}`,
        name: `Level ${at}`,
        parentId: at === 0 ? null : `f${at - 1}`,
      }))
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['folders.f5.parentId']).toMatch(/deep/i)
    })

    it('refuses a folder named something this project would not accept', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      body.folders = [{ id: 'f1', name: 'Brand/Logos', parentId: null }]
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['folders.f1.name']).toMatch(/slash/i)
    })

    it('refuses a folder whose parent the archive does not carry', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      body.folders = [{ id: 'f1', name: 'One', parentId: 'nobody' }]
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['folders.f1.parentId']).toMatch(/no folder/i)
    })

    it('refuses a key that is not a legal key', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const docs_ = (body.documents as Record<string, Record<string, unknown>[]>).prod
      ;(docs_[0].document as Record<string, unknown>).key = 'Not A Key!'
      const answer = await target.api.stage(body).expect(422)
      expect(
        Object.keys(answer.body.fields as Record<string, string>).some((at) => at.endsWith('.key')),
      ).toBe(true)
    })

    /**
     * Every version, not the head: a commit writes the whole history, and a
     * restore that brought back a lake whose first version no write would have
     * accepted would hand that body to anyone who reads or rolls back to it.
     */
    it('refuses a data lake that breaks the rules in any version of its history', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find(
        (one) =>
          (one.document as { key: string; locale: string }).key === 'landing/spring' &&
          (one.document as { key: string; locale: string }).locale === 'en-US',
      )
      if (!spring) throw new Error('no landing/spring in the archive')
      const lake = structuredClone(spring) as {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      lake.document.key = '_lakes/broken'
      lake.published = null
      // Newest first, as the archive writes them.
      const bodies = [
        { ok: { $ref: 'landing/spring' } },
        { 'Bad Name': { $ref: 'landing/spring' } },
      ]
      lake.versions = bodies.map((one, at) => ({
        ...lake.versions[0],
        number: bodies.length - at,
        body: one,
        contentHash: contentHash(one),
      }))
      prod.push(lake)

      const answer = await target.api.stage(body).expect(422)
      const fields = answer.body.fields as Record<string, string>
      expect(fields['documents.prod._lakes/broken.en-US.versions.1.Bad Name']).toBe(BAD_LAKE_PATH)
      expect(
        Object.keys(fields).filter((at) => at.startsWith('documents.prod._lakes/broken.')),
      ).toEqual(['documents.prod._lakes/broken.en-US.versions.1.Bad Name'])
    })

    it('refuses a data lake whose history holds a copy inside a copy', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find(
        (one) =>
          (one.document as { key: string; locale: string }).key === 'landing/spring' &&
          (one.document as { key: string; locale: string }).locale === 'en-US',
      )
      if (!spring) throw new Error('no landing/spring in the archive')
      const lake = structuredClone(spring) as {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      lake.document.key = '_lakes/broken'
      lake.published = null
      const bodies = [
        {
          errors: { $ref: 'landing/spring' },
          'errors.card-declined': { $ref: 'landing/spring' },
        },
      ]
      lake.versions = bodies.map((one, at) => ({
        ...lake.versions[0],
        number: bodies.length - at,
        body: one,
        contentHash: contentHash(one),
      }))
      prod.push(lake)

      const answer = await target.api.stage(body).expect(422)
      expect(
        answer.body.fields['documents.prod._lakes/broken.en-US.versions.1.errors.card-declined'],
      ).toBe(lakePathInsideCopy('errors.card-declined', 'errors'))
    })

    it('stages a nested data lake without a refusal', async () => {
      // Review Focus 5
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find(
        (one) =>
          (one.document as { key: string; locale: string }).key === 'landing/spring' &&
          (one.document as { key: string; locale: string }).locale === 'en-US',
      )
      if (!spring) throw new Error('no landing/spring in the archive')
      const lake = structuredClone(spring) as {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      lake.document.key = '_lakes/nested'
      lake.published = null
      const bodies = [
        {
          'errors.card-declined': { $ref: 'landing/spring' },
          'page.home.hero': { $ref: 'landing/spring' },
        },
      ]
      lake.versions = bodies.map((one, at) => ({
        ...lake.versions[0],
        number: bodies.length - at,
        body: one,
        contentHash: contentHash(one),
      }))
      prod.push(lake)

      await target.api.stage(body).expect(201)
    })

    it('refuses a data lake archived in a locale other than the default', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find(
        (one) =>
          (one.document as { key: string; locale: string }).key === 'landing/spring' &&
          (one.document as { key: string; locale: string }).locale === 'en-US',
      )
      if (!spring) throw new Error('no landing/spring in the archive')
      const lake = structuredClone(spring) as {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      lake.document.key = '_lakes/translated'
      lake.document.locale = 'de-DE'
      lake.published = null
      const fields = { ok: { $ref: 'landing/spring' } }
      lake.versions = [
        { ...lake.versions[0], number: 1, body: fields, contentHash: contentHash(fields) },
      ]
      prod.push(lake)

      const answer = await target.api.stage(body).expect(422)
      const refused = answer.body.fields as Record<string, string>
      expect(
        Object.entries(refused).filter(([at]) =>
          at.startsWith('documents.prod._lakes/translated.'),
        ),
      ).toEqual([
        [
          'documents.prod._lakes/translated.de-DE.locale',
          'A data lake exists only in the default locale.',
        ],
      ])
    })

    it('names at most fifty of a lake’s bad fields, across all its versions', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find((one) => (one.document as { key: string }).key === 'landing/spring')
      if (!spring) throw new Error('no landing/spring in the archive')
      const lake = structuredClone(spring) as {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      lake.document.key = '_lakes/many'
      lake.document.locale = 'en-US'
      lake.document.schema = null
      lake.published = null
      // Three versions of sixty bad paths each: a hundred and eighty refusals.
      const fields = Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => [`bad path ${i}`, { $ref: 'landing/spring' }]),
      )
      lake.versions = [3, 2, 1].map((number) => ({
        ...lake.versions[0],
        number,
        body: fields,
        contentHash: contentHash(fields),
      }))
      prod.push(lake)

      const answer = await target.api.stage(body).expect(422)
      const named = Object.keys(answer.body.fields as Record<string, string>).filter((at) =>
        at.startsWith('documents.prod._lakes/many.'),
      )
      expect(named).toHaveLength(50)
      expect(named[0]).toBe('documents.prod._lakes/many.en-US.versions.3.bad path 0')
    })

    /**
     * The write path refuses `{ "$ref": "_lakes/…" }` in an ordinary document,
     * and an archive carrying the lake beside it is no dangling reference:
     * without its own check, staging would restore a slot delivery answers
     * `null` for and a lake nobody could delete.
     */
    it('refuses a document that references a data lake, as a save would', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const spring = prod.find(
        (one) =>
          (one.document as { key: string; locale: string }).key === 'landing/spring' &&
          (one.document as { key: string; locale: string }).locale === 'en-US',
      )
      if (!spring) throw new Error('no landing/spring in the archive')
      type Entry = {
        document: Record<string, unknown>
        published: number | null
        versions: { number: number; body: unknown; contentHash: string }[]
      }
      const withBody = (key: string, one: unknown): Entry => {
        const entry = structuredClone(spring) as Entry
        entry.document.key = key
        entry.published = 1
        entry.versions = [
          { ...entry.versions[0], number: 1, body: one, contentHash: contentHash(one) },
        ]
        return entry
      }
      prod.push(withBody('_lakes/promo', { ok: { $ref: 'landing/spring' } }))
      prod.push(withBody('landing/pointer', { slot: { $ref: '_lakes/promo' } }))

      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields).toEqual({
        'documents.prod.landing/pointer.en-US.versions.1.slot': RESERVED_REFERENCE,
      })
    })

    it('refuses a published pointer at a version the archive does not carry', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const prod = (body.documents as Record<string, Record<string, unknown>[]>).prod
      const entry = prod.find((one) => (one.document as { key: string }).key === 'landing/spring')
      if (!entry) throw new Error('no landing/spring in the archive')
      entry.published = 99
      const locale = (entry.document as { locale: string }).locale
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields[`documents.prod.landing/spring.${locale}.published`]).toMatch(
        /not one of/i,
      )
    })

    it('refuses an asset id that is not an asset id', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = (body.assets as Record<string, unknown>[])[0]
      archived.id = 'NOT-an-asset-id'
      const answer = await target.api.stage(body).expect(422)
      expect(answer.body.fields['assets.NOT-an-asset-id']).toMatch(/not an asset id/i)
    })

    it('counts a deleted document as an environment that is not empty', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // Written and then deleted: the row keeps its (project, env, key, locale)
      // slot under the unique index, so an archive carrying that key would lose
      // a race with the index rather than be refused by the rule.
      await target.documents('prod').put('landing/spring', undefined, {
        type: 'json',
        content: { headline: 'gone' },
      })
      await target.documents('prod').del('landing/spring').expect(204)

      const answer = await target.api.stage(stageBody(source.archive)).expect(409)
      expect(answer.body.error).toBe('not_empty')
      expect(answer.body.environments).toEqual([{ env: 'prod', documents: 1 }])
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

    it('refuses bytes whose length is not the length the archive recorded', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      // The right hash and the right type, described as empty: staging charges the
      // quota nothing for it, and the row would say 0 for a file that takes real space.
      archived[0].size = 0
      const staged = await target.api.stage({ ...body, assets: archived }).expect(201)
      const assetId = String(archived[0].id)

      const answer = await target.api
        .bytes(staged.body.id as string, assetId, source.archive.bytes.get(assetId) as Buffer)
        .expect(422)
      expect(answer.body.fields.file).toContain('the archive says 0')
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

  describe('committing', () => {
    /** Stages, uploads every needed byte, and commits — the whole restore. */
    async function restore(source: Source, target: Target) {
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      return { id, committed: await target.api.commit(id) }
    }

    it('puts the project back field for field', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const { id, committed } = await restore(source, target)
      expect(JSON.stringify(committed.body.failed ?? [])).toBe('[]')
      expect(committed.status).toBe(200)
      expect(committed.body.committed).toEqual(['prod', 'staging'])
      expect(committed.body.counts.published).toBe(2)

      const restored = await backup(app, cookie, {
        slug: target.project.slug,
        projectId: target.project.id,
        locales: LOCALES,
        environments: ['prod', 'staging'],
      })

      // Every archived document, field for field: keys, locales, titles, tags,
      // the schema binding, the publish pointer, and every version's number,
      // hash, message, author and timestamps.
      for (const env of ['prod', 'staging']) {
        const before = source.archive.documents[env]
        const after = restored.documents[env]
        expect(after.map((one) => one.document.key)).toEqual(before.map((one) => one.document.key))
        for (const [at, entry] of before.entries()) {
          expect({ env, at, ...entry.document }).toEqual({ env, at, ...after[at].document })
          expect(after[at].published).toBe(entry.published)
          expect(after[at].versions).toEqual(entry.versions)
        }
      }

      // The assets: the same ids, the same bytes, the same words around them —
      // and the same folder, by the name path a person reads. Folder *ids* are
      // deliberately not preserved (design §5.1): a folder is matched to an
      // existing one of the same name or created, so comparing the raw id would
      // be asserting the one thing the design says does not travel.
      expect(byFolderPath(restored)).toEqual(byFolderPath(source.archive))
      for (const [assetId, bytes] of source.archive.bytes) {
        expect(restored.bytes.get(assetId)).toEqual(bytes)
      }
      expect(restored.folders.map((one) => one.name)).toEqual(
        source.archive.folders.map((one) => one.name),
      )

      // The import is gone once nothing staged is left to write.
      await target.api.get(id).expect(404)
    })

    it('serves the published version delivery served before, not the head', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      await restore(source, target)

      const key = await createKey(app, cookie, target.project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const read = await delivery(
        app,
        target.project.slug,
        'prod',
        basicAuth(key.keyId, key.secret),
      )
        .content('landing/spring')
        .expect(200)
      expect((read.body.content as { headline: string }).headline).toBe('Spring sale')
      expect((read.body._meta as { version: number }).version).toBe(1)

      // The `$asset` pointer survived with its id, so delivery inlines the
      // restored file — the pointer, the row and the bytes all agreeing is the
      // whole reason asset ids are preserved rather than minted.
      const image = (read.body.content as { image: Record<string, unknown> }).image
      expect(image.id).toBe(source.assetIds.logo)
      expect(image.mime).toBe('image/png')
      expect(typeof image.url).toBe('string')
      expect((read.body._meta as { assets: { id: string }[] }).assets.map((one) => one.id)).toEqual(
        [source.assetIds.logo],
      )
      // And the url it answered actually serves the archived bytes.
      const url = new URL(String(image.url), 'http://localhost')
      const bytes = await request(app.getHttpServer())
        .get(url.pathname + url.search)
        .expect(200)
      expect(Buffer.from(bytes.body as Buffer)).toEqual(
        source.archive.bytes.get(source.assetIds.logo),
      )
    })

    it('restores a data lake that delivery then serves', async () => {
      // The design's lake minus `expired`: an archive carries no copy that was
      // never written, and staging refuses a `$ref` to a key it does not carry.
      const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: LOCALES })
      const prod = docs(app, cookie, project.slug, 'prod')
      await prod.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
      await prod
        .put('errors/card-declined', 'en-US', { type: 'text', content: 'Card declined' })
        .expect(200)
      await prod
        .put('_lakes/checkout-errors', 'en-US', {
          type: 'json',
          content: {
            done: { $ref: 'common/done' },
            cardDeclined: { $ref: 'errors/card-declined' },
          },
        })
        .expect(200)
      await prod
        .publish([
          { key: 'common/done', locale: 'en-US' },
          { key: 'errors/card-declined', locale: 'en-US' },
          { key: '_lakes/checkout-errors', locale: 'en-US' },
        ])
        .expect(200)
      const archive = await backup(app, cookie, {
        slug: project.slug,
        projectId: project.id,
        locales: LOCALES,
        environments: ['prod'],
      })

      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(archive)).expect(201)
      const committed = await target.api.commit(staged.body.id as string).expect(200)
      expect(committed.body.committed).toEqual(['prod'])

      const key = await createKey(app, cookie, target.project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const read = await delivery(
        app,
        target.project.slug,
        'prod',
        basicAuth(key.keyId, key.secret),
      )
        .lake('checkout-errors')
        .expect(200)
      expect(read.body.fields.done).toBe('Done')
      expect(read.body.fields.cardDeclined).toBe('Card declined')
    })

    /**
     * A project of one text copy whose history is `sizes` versions, each body
     * that many bytes of one repeated letter — written into the archive by
     * hand, since saving megabytes through the API eighteen times would be
     * the slow way to the same archive.
     */
    async function longHistory(sizes: number[]): Promise<Archive> {
      const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: LOCALES })
      // A document archived before the long one, so a part numbered across the
      // environment rather than within its document would not start at 0.
      await docs(app, cookie, project.slug, 'prod')
        .put('a/before', 'en-US', { type: 'text', content: 'short' })
        .expect(200)
      await docs(app, cookie, project.slug, 'prod')
        .put('notes/long', 'en-US', { type: 'text', content: 'first' })
        .expect(200)
      const archive = await backup(app, cookie, {
        slug: project.slug,
        projectId: project.id,
        locales: LOCALES,
        environments: ['prod'],
      })
      const entry = archive.documents.prod.find((one) => one.document.key === 'notes/long')
      if (!entry) throw new Error('no notes/long in the archive')
      const [first] = entry.versions
      entry.versions = sizes
        .map((size, at) => {
          const body = String.fromCharCode(97 + (at % 26)).repeat(size)
          return { ...first, number: at + 1, body, contentHash: contentHash(body) }
        })
        .reverse()
      entry.published = sizes.length
      return archive
    }

    it('restores a document whose versions together pass sixteen megabytes', async () => {
      // Eighteen versions of a megabyte: no one staging row could hold them,
      // which is what a 10,000-field lake saved twenty times comes to.
      const archive = await longHistory(Array.from({ length: 18 }, () => 1024 * 1024))
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(archive)).expect(201)
      // Staged as two rows of one document, each under the limit.
      const parts = await app
        .get<Model<ImportDocumentDocument>>(getModelToken(ImportDocument.name))
        .find({ importId: new Types.ObjectId(staged.body.id as string), key: 'notes/long' })
        .sort({ part: 1 })
        .lean<{ part: number; versions: unknown[] }[]>()
        .exec()
      expect(parts.map((row) => row.part)).toEqual([0, 1])
      expect(parts.reduce((total, row) => total + row.versions.length, 0)).toBe(18)

      const committed = await target.api.commit(staged.body.id as string).expect(200)
      expect(committed.body.committed).toEqual(['prod'])
      // The long history, and the one version of the document archived before it.
      expect(committed.body.counts.versions).toBe(18 + 1)

      const restored = await backup(app, cookie, {
        slug: target.project.slug,
        projectId: target.project.id,
        locales: LOCALES,
        environments: ['prod'],
      })
      const long = (from: Archive) => {
        const entry = from.documents.prod.find((one) => one.document.key === 'notes/long')
        if (!entry) throw new Error('no notes/long in the archive')
        return entry
      }
      const before = long(archive)
      const after = long(restored)
      expect(after.published).toBe(18)
      // Every version, in order, body and all.
      expect(after.versions.map((one) => one.number)).toEqual(
        before.versions.map((one) => one.number),
      )
      expect(after.versions).toEqual(before.versions)
    }, 120_000)

    it('refuses a version too large to restore, before writing anything', async () => {
      const archive = await longHistory([16 * 1024 * 1024])
      const target = await makeTarget()
      const refused = await target.api.stage(stageBody(archive)).expect(422)
      expect(refused.body.fields).toEqual({
        'documents.prod.notes/long.en-US.versions.1': VERSION_TOO_LARGE,
      })
      const rows = await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .countDocuments({ projectId: new Types.ObjectId(target.project.id) })
        .exec()
      expect(rows).toBe(0)
    }, 120_000)

    it('reuses a folder whose name only differs by the spacing around it', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // Made by hand first, exactly as somebody preparing the target would.
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${target.project.slug}/folders`)
        .set('Cookie', cookie)
        .send({ name: 'Brand' })
        .expect(201)

      const body = stageBody(source.archive) as Record<string, unknown>
      const folders = body.folders as Record<string, unknown>[]
      const brand = folders.find((one) => one.name === 'Brand')
      if (!brand) throw new Error('no Brand folder in the archive')
      // The service normalises this to `Brand` on the way in, so matching the
      // raw string would miss the folder that is already there.
      brand.name = '  Brand  '

      const staged = await target.api.stage(body).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      await target.api.commit(id).expect(200)

      const listed = await request(app.getHttpServer())
        .get(`/api/v1/projects/${target.project.slug}/folders`)
        .set('Cookie', cookie)
        .expect(200)
      const named = (listed.body.items as { id: string; name: string }[]).filter(
        (one) => one.name === 'Brand',
      )
      expect(named).toHaveLength(1)
      // And the restored file went into it rather than to the root.
      const file = await target.files.get(source.assetIds.logo).expect(200)
      expect(file.body.folderId).toBe(named[0].id)
    })

    it('keeps an environment committed when a listener throws', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }

      // The cache invalidation and the after-the-fact validation both run on an
      // environment whose transaction has already committed. Neither can undo
      // it, so neither may report it as rolled back — and if one did, the
      // `markCommitted` below would be skipped and the retry the answer invites
      // would collide with the rows this attempt just wrote.
      const events = app.get(EventEmitter2)
      const explode = () => {
        throw new Error('a listener that cannot cope')
      }
      events.on(DOCUMENTS_IMPORTED, explode)
      try {
        const answer = await target.api.commit(id, { environments: ['staging'] }).expect(200)
        expect(answer.body.committed).toEqual(['staging'])
        expect(answer.body.failed ?? []).toEqual([])
      } finally {
        events.off(DOCUMENTS_IMPORTED, explode)
      }

      // Recorded as written, so the remaining environment is all a retry does.
      const state = await target.api.get(id).expect(200)
      expect(state.body.committed).toEqual(['staging'])
      expect((await target.documents('staging').list().expect(200)).body.items).toHaveLength(1)
    })

    it('says so in the warnings when the schema check could not run', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }

      // `warnings: []` is how an operator reads "the schemas in force are happy
      // with everything that arrived". A run where the check never happened
      // must not answer with the same thing.
      const schemas = app.get(SchemasService)
      const spy = jest
        .spyOn(schemas, 'namesIn')
        .mockRejectedValue(new Error('the schema reader is down'))
      let answer
      try {
        answer = await target.api.commit(id, { environments: ['staging'] }).expect(200)
      } finally {
        spy.mockRestore()
      }

      expect(answer.body.committed).toEqual(['staging'])
      expect(answer.body.warnings).toEqual([
        {
          env: 'staging',
          key: '',
          locale: '',
          errors: { schema: 'Schema validation could not run: the schema reader is down' },
        },
      ])
    })

    it('refuses a second commit while one is already running', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      // Standing in for the other request's claim, which is the state it would
      // have left the row in.
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()

      const answer = await target.api.commit(id).expect(409)
      expect(answer.body.error).toBe('conflict')
    })

    it('lets one import of a project commit at a time, not one per import', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive)
      const first = await target.api.stage(body).expect(201)
      const second = await target.api.stage(body).expect(201)
      for (const staged of [first, second]) {
        for (const assetId of staged.body.assets.needed as string[]) {
          await target.api
            .bytes(staged.body.id as string, assetId, source.archive.bytes.get(assetId) as Buffer)
            .expect(200)
        }
      }
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      const holding = { state: 'committing', committingSince: new Date() }
      await model.updateOne({ _id: new Types.ObjectId(first.body.id as string) }, { $set: holding })

      // The two archives name the same asset ids, and the commit that is
      // running is moving those very objects into place: the second waits.
      const refused = await target.api.commit(second.body.id as string).expect(409)
      expect(refused.body.error).toBe('conflict')

      await model
        .updateOne(
          { _id: new Types.ObjectId(first.body.id as string) },
          { $set: { state: 'staging', committingSince: null } },
        )
        .exec()
      await target.api.commit(second.body.id as string).expect(200)
    })

    it('refuses to commit while an asset’s bytes are missing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)

      const answer = await target.api.commit(staged.body.id as string).expect(409)
      expect(answer.body).toMatchObject({
        error: 'assets_missing',
        assets: expect.arrayContaining([source.assetIds.logo]),
      })
      // Nothing was written.
      const listed = await target.documents('prod').list().expect(200)
      expect(listed.body.items).toEqual([])
    })

    it('refuses a second import that names a committed id for different bytes, and leaves those bytes alone', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const first = await target.api.stage(body).expect(201)
      const assetId = (first.body.assets.needed as string[])[0]
      const original = source.archive.bytes.get(assetId) as Buffer
      // The same file with a byte appended: it still sniffs as the type the
      // archive records, and hashes to something else.
      const altered = Buffer.concat([original, Buffer.from([0])])
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      const entry = archived.find((one) => one.id === assetId) as Record<string, unknown>
      entry.sha256 = createHash('sha256').update(altered).digest('hex')
      entry.size = altered.length
      // Both staged before either commits: neither can see the other's id.
      const second = await target.api.stage({ ...body, assets: archived }).expect(201)
      expect(second.body.assets.needed).toContain(assetId)

      for (const id of first.body.assets.needed as string[]) {
        await target.api
          .bytes(first.body.id as string, id, source.archive.bytes.get(id) as Buffer)
          .expect(200)
      }
      await target.api.commit(first.body.id as string).expect(200)

      // The second import's bytes land in its own area, not on the live object …
      // Every needed id, or the commit is refused for the ones still on the
      // client rather than for the one it cannot have.
      await target.api.bytes(second.body.id as string, assetId, altered).expect(200)
      for (const id of second.body.assets.needed as string[]) {
        if (id === assetId) continue
        await target.api
          .bytes(second.body.id as string, id, source.archive.bytes.get(id) as Buffer)
          .expect(200)
      }
      const store = app.get<AssetStore>(ASSET_STORE)
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      // … and its commit is refused for the id it cannot have.
      const answer = await target.api.commit(second.body.id as string).expect(409)
      expect(answer.body.error).toBe('asset_conflict')
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      // Aborting it removes its own area and nothing else.
      await target.api.abort(second.body.id as string).expect(204)
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      expect(
        await store.head(importKey(target.project.id, second.body.id as string, assetId)),
      ).toBeNull()
    })

    it('lets two imports of the same archive race without one removing the other’s bytes', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive)
      const first = await target.api.stage(body).expect(201)
      const second = await target.api.stage(body).expect(201)
      const upload = async (importId: string) => {
        for (const id of first.body.assets.needed as string[]) {
          await target.api.bytes(importId, id, source.archive.bytes.get(id) as Buffer).expect(200)
        }
      }
      await upload(first.body.id as string)
      await upload(second.body.id as string)
      await target.api.commit(first.body.id as string).expect(200)
      await target.api.abort(second.body.id as string).expect(204)

      const store = app.get<AssetStore>(ASSET_STORE)
      for (const id of first.body.assets.needed as string[]) {
        expect(await store.head(originalKey(target.project.id, id))).not.toBeNull()
      }
    })

    it('commits one environment at a time when asked', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }

      const first = await target.api.commit(id, { environments: ['staging'] }).expect(200)
      expect(first.body.committed).toEqual(['staging'])
      const state = await target.api.get(id).expect(200)
      expect(state.body.committed).toEqual(['staging'])
      expect((await target.documents('prod').list().expect(200)).body.items).toEqual([])

      const second = await target.api.commit(id).expect(200)
      expect(second.body.committed).toEqual(['prod'])
      await target.api.get(id).expect(404)
    })

    it('commits the other environment when one of them fails', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      // `prod` is made impossible to write between the staging and the commit:
      // the unique (project, env, key, locale) index refuses the archive's own
      // `landing/spring`, which aborts that transaction and nothing else.
      await seedDocument(app, {
        projectId: target.project.id,
        envId: envIdOf(await environmentsOf(target.project.slug), 'prod'),
        key: 'landing/spring',
        content: { headline: 'in the way' },
      })

      const answer = await target.api.commit(id).expect(207)
      expect(answer.body.committed).toEqual(['staging'])
      expect(answer.body.failed).toHaveLength(1)
      expect(answer.body.failed[0].env).toBe('prod')
      // The import survives, so the failed environment can be retried on its own.
      const state = await target.api.get(id).expect(200)
      expect(state.body.committed).toEqual(['staging'])
      expect(state.body.state).toBe('staging')
    })

    it('reports what the schemas now in force refuse, without refusing the restore', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = structuredClone(body.documents) as Record<string, unknown[]>
      // The component gains a required field the archived bodies do not carry:
      // exactly what happens to a backup taken before a schema moved on.
      const schema = documents.prod.find(
        (one) => (one as { document: { key: string } }).document.key === '_schemas/hero',
      ) as { versions: { body: Record<string, unknown>; contentHash: string }[] }
      schema.versions[0].body = {
        ...schema.versions[0].body,
        required: ['headline', 'subtitle'],
        properties: {
          ...(schema.versions[0].body.properties as object),
          subtitle: { type: 'string' },
        },
      }
      schema.versions[0].contentHash = contentHash(schema.versions[0].body)

      const staged = await target.api.stage({ ...body, documents }).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      const answer = await target.api.commit(id).expect(200)
      expect(answer.body.warnings.length).toBeGreaterThan(0)
      expect(answer.body.warnings).toContainEqual(
        expect.objectContaining({ env: 'prod', key: 'landing/spring' }),
      )
      // And the document is there all the same: a restore is not refused over
      // a rule that arrived after it was written.
      await target.documents('prod').get('landing/spring').expect(200)
    })
  })

  describe('aborting and expiry', () => {
    /** Whether the store holds the bytes an asset id would be served from. */
    async function stored(projectId: string, assetId: string): Promise<boolean> {
      const store = app.get<AssetStore>(ASSET_STORE)
      return (await store.head(originalKey(projectId, assetId))) !== null
    }

    /** Whether the store still holds what an import received, before its commit. */
    async function staging(projectId: string, importId: string, assetId: string): Promise<boolean> {
      const store = app.get<AssetStore>(ASSET_STORE)
      return (await store.head(importKey(projectId, importId, assetId))) !== null
    }

    it('deletes the staged rows and the bytes it received', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      expect(await staging(target.project.id, id, assetId)).toBe(true)

      await target.api.abort(id).expect(204)
      await target.api.get(id).expect(404)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      expect(await stored(target.project.id, assetId)).toBe(false)
      expect(
        await app
          .get<Model<ImportDocumentDocument>>(getModelToken(ImportDocument.name))
          .countDocuments({ importId: new Types.ObjectId(id) })
          .exec(),
      ).toBe(0)
    })

    it('leaves a reused file’s bytes alone', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = (body.assets as Record<string, unknown>[])[0]
      await seedAsset(app, target.project.id, archived, source.archive.bytes)
      const staged = await target.api.stage(body).expect(201)

      await target.api.abort(staged.body.id as string).expect(204)
      // The row that owns those bytes is still there, and so are they.
      expect(await stored(target.project.id, String(archived.id))).toBe(true)
      await target.files.get(String(archived.id)).expect(200)
    })

    it('leaves the bytes of a row a half-finished commit already wrote', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      // `prod` is made impossible to write, so the commit is a 207: `staging`
      // goes in — and with it the asset rows, which are written by whichever
      // environment gets there first — while `prod` rolls back and the import
      // stays staged.
      await seedDocument(app, {
        projectId: target.project.id,
        envId: envIdOf(await environmentsOf(target.project.slug), 'prod'),
        key: 'landing/spring',
        content: { headline: 'in the way' },
      })
      await target.api.commit(id).expect(207)

      // Giving up on the environment that failed must not take the one that
      // worked with it: those bytes now belong to asset rows, and the pages
      // `staging` is serving point at them.
      await target.api.abort(id).expect(204)
      for (const assetId of source.archive.bytes.keys()) {
        expect(await stored(target.project.id, assetId)).toBe(true)
        await target.files.get(assetId).expect(200)
      }
    })

    it('takes back a file it promoted before the rows that would have named it', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      // A commit that died between the move and the transaction that writes the
      // rows: the flag says the bytes are at the final key, and no row names
      // them. Nothing else can put an import in that state, so it is made here.
      const assetId = (staged.body.assets.needed as string[])[0]
      const service = app.get(ImportsService)
      const record = await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .findById(new Types.ObjectId(id))
        .exec()
      await service.markPromoted(record as ProjectImportDocument, assetId)
      const store = app.get<AssetStore>(ASSET_STORE)
      await store.move(
        importKey(target.project.id, id, assetId),
        originalKey(target.project.id, assetId),
      )
      expect(await stored(target.project.id, assetId)).toBe(true)

      // Its own, and nobody else's: the abort takes the final key back because
      // this import put the bytes there and no row ever named them.
      await target.api.abort(id).expect(204)
      expect(await stored(target.project.id, assetId)).toBe(false)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      for (const other of staged.body.assets.needed as string[]) {
        expect(await staging(target.project.id, id, other)).toBe(false)
      }
    })

    /** An import with every needed file received and one of them moved to its final key. */
    async function promoted(target: Target, source: Source) {
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      const assetId = (staged.body.assets.needed as string[])[0]
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      const record = await model.findById(new Types.ObjectId(id)).exec()
      await app.get(ImportsService).markPromoted(record as ProjectImportDocument, assetId)
      await app
        .get<AssetStore>(ASSET_STORE)
        .move(importKey(target.project.id, id, assetId), originalKey(target.project.id, assetId))
      return { id, assetId, model }
    }

    /** Puts a sibling back the way a finished commit does, claim field and all. */
    async function release(model: Model<ProjectImportDocument>, importId: string) {
      const record = await model.findById(new Types.ObjectId(importId)).exec()
      await app.get(ImportsService).setState(record as ProjectImportDocument, 'staging')
    }

    it('refuses to abort an import that promoted while a sibling of the project is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      // The sibling is mid-commit: it may be moving onto, or writing rows for,
      // the very key the abort would delete.
      await first.model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const answer = await target.api.abort(first.id).expect(409)
      expect(answer.body.message).toContain('Another import of this project')
      // And what to do about it, which is the only thing an operator can act on.
      expect(answer.body.message).toContain('abort that import if it has died')
      expect(await stored(target.project.id, first.assetId)).toBe(true)

      await release(first.model, second.body.id as string)
      await target.api.abort(first.id).expect(204)
      expect(await stored(target.project.id, first.assetId)).toBe(false)
    })

    it('aborts an import whose sibling holds a claim nothing is behind', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      // The sibling holds the project's commit lock with a claim older than the
      // grace period, which is what a process that died mid-commit leaves. The
      // abort must not be told to come back for the rest of that hour.
      await first.model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          {
            $set: {
              state: 'committing',
              committingSince: new Date(Date.now() - IMPORT_COMMIT_GRACE_MS - 1),
            },
          },
        )
        .exec()

      await target.api.abort(first.id).expect(204)
      expect(await stored(target.project.id, first.assetId)).toBe(false)
      // And the claim it took over was put back, not left for the next sweep.
      const sibling = await first.model
        .findById(new Types.ObjectId(second.body.id as string))
        .lean<{ state: string; committingSince: Date | null } | null>()
        .exec()
      expect(sibling?.state).toBe('staging')
      expect(sibling?.committingSince ?? null).toBeNull()
    })

    it('leaves a final key that a staged sibling has promoted too', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await promoted(target, source)
      expect(second.assetId).toBe(first.assetId)
      // The sibling's move landed after ours, so the key is its to keep.
      await target.api.abort(first.id).expect(204)
      expect(await stored(target.project.id, first.assetId)).toBe(true)
      await target.api.commit(second.id).expect(200)
      await target.files.get(second.assetId).expect(200)
    })

    it('sweeps an expired import that promoted only once no sibling is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      const past = new Date(Date.now() - 1)
      await first.model
        .updateOne({ _id: new Types.ObjectId(first.id) }, { $set: { expiresAt: past } })
        .exec()
      await first.model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      // What the pass did to *this* import, not what it counted: `sweep` is not
      // project-scoped, so a count is a fact about the whole database and the
      // other sweep tests in this file ask it the same way.
      const service = app.get(ImportsService)
      await service.sweep(new Date())
      await target.api.get(first.id).expect(200)
      expect(await stored(target.project.id, first.assetId)).toBe(true)

      await release(first.model, second.body.id as string)
      expect(await service.sweep(new Date())).toBeGreaterThanOrEqual(1)
      await target.api.get(first.id).expect(404)
      expect(await stored(target.project.id, first.assetId)).toBe(false)
    })

    it('finishes a commit that had already moved a file when it died', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      // The same half-done state the abort above reclaims, retried instead of
      // given up on: the bytes are at the final key and no row names them yet.
      const assetId = (staged.body.assets.needed as string[])[0]
      const record = await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .findById(new Types.ObjectId(id))
        .exec()
      await app.get(ImportsService).markPromoted(record as ProjectImportDocument, assetId)
      const store = app.get<AssetStore>(ASSET_STORE)
      await store.move(
        importKey(target.project.id, id, assetId),
        originalKey(target.project.id, assetId),
      )

      await target.api.commit(id).expect(200)

      // The row describes the archive's file, and it names the object the dead
      // attempt moved rather than one this attempt had to send again.
      const archived = source.archive.assets.find((one) => one.id === assetId) as Record<
        string,
        unknown
      >
      const row = await app
        .get<Model<AssetDocument>>(getModelToken(Asset.name))
        .findById(assetId)
        .lean<{ sha256: string; size: number } | null>()
        .exec()
      expect(row).toMatchObject({ sha256: archived.sha256, size: archived.size })
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(archived.size)
      await target.files.get(assetId).expect(200)
      // And the import is gone, staging area and all.
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      await target.api.get(id).expect(404)
    })

    it('refuses a retry whose final object another import replaced with bytes of the same length', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const first = await target.api.stage(body).expect(201)
      const assetId = (first.body.assets.needed as string[])[0]
      const original = source.archive.bytes.get(assetId) as Buffer
      // The same length, one byte different at the very end: sniffs the same,
      // measures the same, hashes differently — the one shape a length check
      // cannot tell apart.
      const altered = Buffer.from(original)
      altered[altered.length - 1] ^= 0xff
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      const entry = archived.find((one) => one.id === assetId) as Record<string, unknown>
      entry.sha256 = createHash('sha256').update(altered).digest('hex')
      const second = await target.api.stage({ ...body, assets: archived }).expect(201)
      const bytesOf = (id: string) =>
        id === assetId ? altered : (source.archive.bytes.get(id) as Buffer)
      for (const id of first.body.assets.needed as string[]) {
        await target.api
          .bytes(first.body.id as string, id, source.archive.bytes.get(id) as Buffer)
          .expect(200)
        await target.api.bytes(second.body.id as string, id, bytesOf(id)).expect(200)
      }

      // Both promoted, both then lost every environment: the first moved its
      // bytes to the final key, the second moved its own over them. Made here
      // through the services, because no request sequence pauses a commit
      // between its move and its rows.
      const service = app.get(ImportsService)
      const store = app.get<AssetStore>(ASSET_STORE)
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      for (const importId of [first.body.id as string, second.body.id as string]) {
        const record = await model.findById(new Types.ObjectId(importId)).exec()
        await service.markPromoted(record as ProjectImportDocument, assetId)
        await store.move(
          importKey(target.project.id, importId, assetId),
          originalKey(target.project.id, assetId),
        )
      }

      // The first import's retry finds its flag set and an object of the right
      // length — and it is not its file.
      const refused = await target.api.commit(first.body.id as string).expect(409)
      expect(refused.body.error).toBe('asset_conflict')
      // The second import's retry is looking at its own bytes.
      await target.api.commit(second.body.id as string).expect(200)
      const row = await app
        .get<Model<AssetDocument>>(getModelToken(Asset.name))
        .findById(assetId)
        .lean<{ sha256: string }>()
        .exec()
      expect(row?.sha256).toBe(entry.sha256)
    })

    it('refuses to abort an import that is being committed', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()

      // The commit is writing the rows these bytes belong to, and there is no
      // lock to wait on: refused now, and it works a moment later.
      await target.api.abort(id).expect(409)
      expect(await staging(target.project.id, id, assetId)).toBe(true)
    })

    it('refuses an abort whose snapshot predates a commit that has since claimed the import', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      const assetId = (staged.body.assets.needed as string[])[0]
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      const service = app.get(ImportsService)
      // The abort reads the import at `staging` …
      const snapshot = (await model
        .findById(new Types.ObjectId(id))
        .exec()) as ProjectImportDocument
      // … and a commit claims it before the abort gets any further. Nothing has
      // promoted, so until now the abort took no claim of its own and went on
      // to delete the rows and bytes that commit was reading.
      await model
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const stale = jest.spyOn(service, 'rowOf').mockResolvedValueOnce(snapshot)
      try {
        const answer = await target.api.abort(id).expect(409)
        expect(answer.body.message).toBe(BUSY_COMMITTING)
      } finally {
        stale.mockRestore()
      }
      // Nothing was removed: the staged rows, the staging bytes, the import.
      const rows = app.get<Model<ImportDocumentDocument>>(getModelToken(ImportDocument.name))
      expect(
        await rows.countDocuments({ importId: new Types.ObjectId(id) }).exec(),
      ).toBeGreaterThan(0)
      expect(await staging(target.project.id, id, assetId)).toBe(true)
      await release(model, id)
      await target.api.get(id).expect(200)
    })

    it('leaves an expired import that promoted nothing while a sibling is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      await model
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { expiresAt: new Date(Date.now() - 1) } },
        )
        .exec()
      await model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const service = app.get(ImportsService)
      // The sibling's commit reads staged rows of its own, not this import's —
      // but the lock is the project's, and a sweep that cannot have it waits.
      await service.sweep(new Date())
      await target.api.get(id).expect(200)
      expect(await staging(target.project.id, id, assetId)).toBe(true)

      await release(model, second.body.id as string)
      expect(await service.sweep(new Date())).toBeGreaterThanOrEqual(1)
      await target.api.get(id).expect(404)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
    })

    it('reclaims a commit whose process died, bytes and all', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      // A process that died holding the claim: the state it left behind is the
      // same one a live commit leaves, and nothing is coming back to move it.
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          {
            $set: {
              state: 'committing',
              committingSince: new Date(Date.now() - IMPORT_COMMIT_GRACE_MS - 1000),
              expiresAt: new Date(0),
            },
          },
        )
        .exec()

      expect(await app.get(ImportsService).sweep()).toBeGreaterThanOrEqual(1)
      await target.api.get(id).expect(404)
      // The whole point: without this the TTL index would remove the row and
      // orphan these bytes with it.
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      expect(await stored(target.project.id, assetId)).toBe(false)
    })

    it('lets an abandoned commit be aborted by hand', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          {
            $set: {
              state: 'committing',
              committingSince: new Date(Date.now() - IMPORT_COMMIT_GRACE_MS - 1000),
            },
          },
        )
        .exec()

      // Still inside its hour, so the sweeper will not reach it: an operator
      // who knows the restore is dead must be able to clear it now.
      await target.api.abort(id).expect(204)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      expect(await stored(target.project.id, assetId)).toBe(false)
    })

    it('lets an abandoned commit be retried', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          {
            $set: {
              state: 'committing',
              committingSince: new Date(Date.now() - IMPORT_COMMIT_GRACE_MS - 1000),
            },
          },
        )
        .exec()

      // The claim is going spare, so a fresh commit takes it rather than
      // getting the 409 a live one earns.
      const answer = await target.api.commit(id).expect(200)
      expect(answer.body.committed).toEqual(['prod', 'staging'])
    })

    it('leaves an import that is being committed for the next pass', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { state: 'committing', committingSince: new Date(), expiresAt: new Date(0) } },
        )
        .exec()

      // A long restore can outlive its own hour; sweeping it would pull the
      // bytes out from under a transaction still using them.
      await app.get(ImportsService).sweep()
      await target.api.get(id).expect(200)
      expect(await staging(target.project.id, id, assetId)).toBe(true)
    })

    it('sweeps an import that has run out of time, bytes and all', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)

      // Expired by hand rather than by waiting an hour: what the sweeper reads
      // is `expiresAt`, and the interval it runs on is the module's.
      await app
        .get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
        .updateOne({ _id: new Types.ObjectId(id) }, { $set: { expiresAt: new Date(0) } })
        .exec()
      expect(await app.get(ImportsService).sweep()).toBeGreaterThanOrEqual(1)

      await target.api.get(id).expect(404)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
      expect(await stored(target.project.id, assetId)).toBe(false)
    })
  })

  describe('who may import', () => {
    /** A CLI key of the target project, as the `Authorization` header value. */
    async function keyFor(target: Target, scopes: string[], env?: string): Promise<string> {
      const key = await createKey(app, cookie, target.project.slug, {
        kind: 'cli',
        scopes,
        ...(env ? { env } : {}),
      })
      return basicAuth(key.keyId, key.secret)
    }

    it('lets a key holding both write and publish stage and commit', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const auth = await keyFor(target, ['content:read', 'content:write', 'content:publish'])
      const api = imports(app, auth, target.project.slug)

      const staged = await api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      await api.commit(id).expect(200)
    })

    it('refuses a key that may write but not publish', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const auth = await keyFor(target, ['content:read', 'content:write'])

      await imports(app, auth, target.project.slug).stage(stageBody(source.archive)).expect(403)
    })

    it('refuses a key bound to another environment', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // Bound to `staging`, and the archive names `prod` as well.
      const auth = await keyFor(
        target,
        ['content:read', 'content:write', 'content:publish'],
        'staging',
      )

      await imports(app, auth, target.project.slug).stage(stageBody(source.archive)).expect(403)
    })

    it('refuses a bound key every later step of an import staged for another environment', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // Staged by the owner's session, naming both environments.
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      const auth = await keyFor(
        target,
        ['content:read', 'content:write', 'content:publish'],
        'staging',
      )
      const bound = imports(app, auth, target.project.slug)

      await bound.get(id).expect(403)
      await bound.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(403)
      await bound.commit(id, { environments: ['staging'] }).expect(403)
      await bound.abort(id).expect(403)
      // And nothing happened to it.
      const state = await target.api.get(id).expect(200)
      expect(state.body.assets.received).toEqual([])
    })

    it('lets a bound key finish an import that names only its environment', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = body.documents as Record<string, unknown>
      const staged = await target.api
        .stage({ ...body, documents: { staging: documents.staging } })
        .expect(201)
      const id = staged.body.id as string
      const auth = await keyFor(
        target,
        ['content:read', 'content:write', 'content:publish'],
        'staging',
      )
      const bound = imports(app, auth, target.project.slug)
      for (const assetId of staged.body.assets.needed as string[]) {
        await bound.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      await bound.commit(id).expect(200)
    })

    it('refuses an archive that would not fit the project’s quota', async () => {
      const source = await makeSource()
      const narrow = await withTestApp({ env: { ASSET_PROJECT_QUOTA_BYTES: '1' } })
      try {
        const owner = await registerAndLogin(narrow.app)
        const project = await createProject(narrow.app, owner.cookie, {
          defaultLocale: 'en-US',
          locales: LOCALES,
        })
        await request(narrow.app.getHttpServer())
          .post(`/api/v1/projects/${project.slug}/environments`)
          .set('Cookie', owner.cookie)
          .send({ key: 'staging', name: 'Staging' })
          .expect(201)

        const answer = await imports(narrow.app, owner.cookie, project.slug)
          .stage(stageBody(source.archive))
          .expect(409)
        expect(answer.body.error).toBe('quota_exceeded')
      } finally {
        await narrow.close()
      }
    }, 30_000)
  })
})

/**
 * The one route in the API with a body limit of its own.
 *
 * Both numbers are set small so the suite proves the configured pair is what is
 * in force rather than a default that happens to be generous. What is asserted
 * about `POST /import` is only that the *parser* let the body through — the
 * archive is nonsense and staging refuses it — because a 413 and a 422 are
 * exactly what tells the raised ceiling from the ordinary one.
 */
describe('the import route’s own body limit', () => {
  let harness: TestApp | undefined
  let app: INestApplication
  let slug: string
  let cookie: string[]

  /** A JSON body comfortably over `JSON_BODY_LIMIT` and under `IMPORT_MAX_BYTES`. */
  const oversized = { manifest: { format: 1 }, padding: 'x'.repeat(128 * 1024) }

  beforeAll(async () => {
    harness = await withTestApp({
      env: { JSON_BODY_LIMIT: '32kb', IMPORT_MAX_BYTES: '1mb' },
    })
    app = harness.app
    const owner = await registerAndLogin(app)
    cookie = owner.cookie
    slug = (await createProject(app, cookie)).slug
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('takes a staging body the rest of the API would refuse', async () => {
    const answer = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/import`)
      .set('Cookie', cookie)
      .send(oversized)
    expect(answer.status).not.toBe(413)
    expect(answer.status).toBe(422)
  })

  it('holds every other import route to the ordinary limit', async () => {
    // The commit route shares the prefix and not the allowance: the middleware
    // is mounted on `POST /import` alone, so a body this size is a 413 here.
    const answer = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/import/${new Types.ObjectId().toString()}/commit`)
      .set('Cookie', cookie)
      .send(oversized)
      .expect(413)
    expect(answer.body.error).toBe('payload_too_large')
  })

  it('refuses a staging body over its own ceiling', async () => {
    const answer = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/import`)
      .set('Cookie', cookie)
      .send({ manifest: { format: 1 }, padding: 'x'.repeat(2 * 1024 * 1024) })
      .expect(413)
    expect(answer.body.error).toBe('payload_too_large')
  })
})

/**
 * An archive's assets with each `folderId` replaced by the folder's name path.
 *
 * What a round trip can actually promise about a folder: the tree is matched by
 * name, so `Brand/Logos` comes back as `Brand/Logos` under a different id.
 */
function byFolderPath(archive: Archive): Record<string, unknown>[] {
  const byId = new Map(archive.folders.map((folder) => [String(folder.id), folder]))
  const pathOf = (id: string | null): string | null => {
    const parts: string[] = []
    let at = id
    while (at !== null) {
      const folder = byId.get(at)
      if (!folder) break
      parts.unshift(String(folder.name))
      at = folder.parentId === null ? null : String(folder.parentId)
    }
    return parts.length > 0 ? parts.join('/') : null
  }
  return archive.assets.map((asset) => ({
    ...asset,
    folderId: pathOf(asset.folderId === null ? null : String(asset.folderId)),
  }))
}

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
