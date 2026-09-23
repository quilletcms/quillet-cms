import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { AssetUrls } from '../src/assets/asset-urls'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { setClonePause } from '../src/promotion/clone.service'
import { MAX_SCOPE_DOCUMENTS } from '../src/promotion/inputs'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  promotion,
  registerAndLogin,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** A project with `prod` seeded, and the owner's clients for it. */
type Fixture = {
  cookie: string[]
  slug: string
  projectId: string
  prod: ReturnType<typeof docs>
}

describe('cloning an environment', () => {
  let harness: TestApp
  let app: INestApplication
  let documents: Model<DocumentDocument>
  let versions: Model<DocumentVersionDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    versions = app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersionSchemaClass.name),
    )
  }, 60_000)

  afterAll(async () => {
    setClonePause(null)
    await harness?.close()
  })

  afterEach(() => {
    setClonePause(null)
  })

  /** `POST …/environments`, the one route a clone is created through (§6). */
  const createEnvironment = (fx: Fixture, body: unknown) =>
    request(app.getHttpServer())
      .post(`/api/v1/projects/${fx.slug}/environments`)
      .set('Cookie', fx.cookie)
      .send(body)

  const listEnvironments = (fx: Fixture) =>
    request(app.getHttpServer())
      .get(`/api/v1/projects/${fx.slug}/environments`)
      .set('Cookie', fx.cookie)

  const envIdOf = async (fx: Fixture, key: string): Promise<Types.ObjectId> =>
    (await app.get(EnvironmentsService).byKey(fx.projectId, key))._id

  /**
   * Three published documents and one that was never published — the shape
   * cases 1 to 3 are all read off.
   */
  async function seedProd(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    const fx: Fixture = {
      cookie,
      slug: project.slug,
      projectId: project.id,
      prod: docs(app, cookie, project.slug, 'prod'),
    }

    for (const [key, content] of [
      ['landing/hero', { headline: 'Live' }],
      ['landing/footer', { legal: '© Acme' }],
      ['landing/about', { headline: 'About' }],
    ] as const) {
      await fx.prod.put(key, 'en-US', { type: 'json', content, title: key }).expect(200)
      await fx.prod.publish([{ key, locale: 'en-US' }]).expect(200)
    }
    // Never published: nobody could read it on the source, so nothing about it
    // is a published head to copy.
    await fx.prod
      .put('landing/secret', 'en-US', { type: 'json', content: { headline: 'Unreleased' } })
      .expect(200)

    return fx
  }

  it('copies every published document as version 1', async () => {
    const fx = await seedProd()

    const created = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
    }).expect(201)
    expect(created.body).toMatchObject({ key: 'preview', name: 'Preview', isDefault: false })
    expect(created.body.id).toEqual(expect.any(String))

    const preview = docs(app, fx.cookie, fx.slug, 'preview')
    for (const key of ['landing/hero', 'landing/footer', 'landing/about']) {
      const history = await preview.versions(key, 'en-US').expect(200)
      // Exactly one: a clone without drafts copies the published head and
      // nothing else, so the target's history starts at 1.
      expect(history.body.items).toHaveLength(1)
      expect(history.body.items[0]).toMatchObject({
        number: 1,
        message: 'Cloned from prod',
        promotedFrom: { env: 'prod', version: 1, kind: 'clone' },
      })
      expect(history.body.items[0].publishedAt).not.toBeNull()

      const head = await preview.get(key, 'en-US').expect(200)
      expect(head.body.version).toBe(1)
      expect(head.body.publishedVersion).toBe(1)
    }

    // The bodies travelled, field for field.
    expect((await preview.get('landing/hero', 'en-US').expect(200)).body.content).toEqual({
      headline: 'Live',
    })
    expect((await preview.get('landing/hero', 'en-US').expect(200)).body.title).toBe('landing/hero')
  })

  it('leaves a document nobody could read behind', async () => {
    const fx = await seedProd()
    await createEnvironment(fx, { key: 'preview', name: 'Preview', cloneFrom: 'prod' }).expect(201)

    await docs(app, fx.cookie, fx.slug, 'preview').get('landing/secret', 'en-US').expect(404)
    expect(
      await documents
        .countDocuments({ envId: await envIdOf(fx, 'preview'), key: 'landing/secret' })
        .exec(),
    ).toBe(0)
  })

  it('copies the draft as a second version with includeDrafts', async () => {
    const fx = await seedProd()
    // Published at v1, edited to v2: the two heads are different rows.
    await fx.prod
      .put('landing/hero', 'en-US', { type: 'json', content: { headline: 'Draft' } })
      .expect(200)

    await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
      includeDrafts: true,
    }).expect(201)

    const preview = docs(app, fx.cookie, fx.slug, 'preview')
    const history = await preview.versions('landing/hero', 'en-US').expect(200)
    expect(history.body.items).toHaveLength(2)
    const [second, first] = history.body.items
    expect(second).toMatchObject({
      number: 2,
      promotedFrom: { env: 'prod', version: 2, kind: 'clone' },
      publishedAt: null,
    })
    expect(first).toMatchObject({
      number: 1,
      promotedFrom: { env: 'prod', version: 1, kind: 'clone' },
    })
    expect(first.publishedAt).not.toBeNull()

    const head = await preview.get('landing/hero', 'en-US').expect(200)
    // The draft is the head an editor sees; the published pointer stays on v1.
    expect(head.body.version).toBe(2)
    expect(head.body.publishedVersion).toBe(1)
    expect(head.body.content).toEqual({ headline: 'Draft' })

    // And the draft-only document is here now, unpublished, at v1.
    const secret = await preview.get('landing/secret', 'en-US').expect(200)
    expect(secret.body.version).toBe(1)
    expect(secret.body.publishedVersion).toBeNull()
    expect((await preview.versions('landing/secret', 'en-US').expect(200)).body.items).toHaveLength(
      1,
    )
  })

  it('recomputes refs, assets and the binding from the head it copied', async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    const fx: Fixture = {
      cookie,
      slug: project.slug,
      projectId: project.id,
      prod: docs(app, cookie, project.slug, 'prod'),
    }

    // A component, and a folder that binds every document under it to it.
    await fx.prod
      .put('_schemas/card', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' }, link: { type: 'object' } },
        },
      })
      .expect(200)
    await fx.prod.publish([{ key: '_schemas/card', locale: 'en-US' }]).expect(200)
    await fx.prod
      .put('cards/_index', 'en-US', { type: 'json', content: { defaultSchema: 'card' } })
      .expect(200)
    await fx.prod.publish([{ key: 'cards/_index', locale: 'en-US' }]).expect(200)

    await fx.prod
      .put('cards/target', 'en-US', { type: 'json', content: { headline: 'T' } })
      .expect(200)
    await fx.prod.publish([{ key: 'cards/target', locale: 'en-US' }]).expect(200)

    // Published body points at `cards/target`; the draft drops the reference.
    await fx.prod
      .put('cards/referrer', 'en-US', {
        type: 'json',
        content: { headline: 'R', link: { $ref: 'cards/target' } },
      })
      .expect(200)
    await fx.prod.publish([{ key: 'cards/referrer', locale: 'en-US' }]).expect(200)
    await fx.prod
      .put('cards/referrer', 'en-US', { type: 'json', content: { headline: 'R' } })
      .expect(200)

    // A Markdown page naming an image by the origin-less path (R6).
    const hero = (await assets(app, fx.cookie, fx.slug).upload('pixel.png').expect(201)).body
    const assetId = hero.id as string
    const path = app.get(AssetUrls).pathOf(fx.slug, assetId)
    await fx.prod
      .put('docs/guide', 'en-US', { type: 'md', content: `# Guide\n\n![shot](${path})\n` })
      .expect(200)
    await fx.prod.publish([{ key: 'docs/guide', locale: 'en-US' }]).expect(200)

    await createEnvironment(fx, { key: 'preview', name: 'Preview', cloneFrom: 'prod' }).expect(201)
    const envId = await envIdOf(fx, 'preview')

    // `refs` matches the *published* body, because that is the head it copied.
    const referrer = await documents
      .findOne({ envId, key: 'cards/referrer', locale: 'en-US' })
      .lean()
      .exec()
    expect(referrer?.refs).toEqual(['cards/target'])
    expect(referrer?.publishedRefs).toEqual(['cards/target'])

    // The Markdown walk (R6): a clone runs no save, so it derives this itself.
    const guide = await documents
      .findOne({ envId, key: 'docs/guide', locale: 'en-US' })
      .lean()
      .exec()
    expect(guide?.assets).toEqual([assetId])

    // `boundSchema` is derived from the folder default, and the view proves it.
    expect(referrer?.boundSchema).toBe('card')
    const source = await fx.prod.get('cards/referrer', 'en-US').expect(200)
    const cloned = await docs(app, fx.cookie, fx.slug, 'preview')
      .get('cards/referrer', 'en-US')
      .expect(200)
    expect(cloned.body.effectiveSchema).toBe(source.body.effectiveSchema)
    expect(cloned.body.effectiveSchema).toBe('card')
  })

  it('serves the clone through delivery with an empty cache', async () => {
    const fx = await seedProd()
    await createEnvironment(fx, { key: 'preview', name: 'Preview', cloneFrom: 'prod' }).expect(201)

    const key = await createKey(app, fx.cookie, fx.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'preview',
    })
    const read = delivery(app, fx.slug, 'preview', basicAuth(key.keyId, key.secret))
    const res = await read.content('landing/hero').expect(200)
    expect(res.body.content).toEqual({ headline: 'Live' })
  })

  it('makes the clone searchable', async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US'],
      settings: { search: { enabled: true } },
    })
    const fx: Fixture = {
      cookie,
      slug: project.slug,
      projectId: project.id,
      prod: docs(app, cookie, project.slug, 'prod'),
    }
    await fx.prod
      .put('docs/creatures', 'en-US', {
        type: 'md',
        content: '# Creatures\n\nA unicorn lives here.',
      })
      .expect(200)
    await fx.prod.publish([{ key: 'docs/creatures', locale: 'en-US' }]).expect(200)

    await createEnvironment(fx, { key: 'preview', name: 'Preview', cloneFrom: 'prod' }).expect(201)

    const key = await createKey(app, fx.cookie, fx.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'preview',
    })
    const read = delivery(app, fx.slug, 'preview', basicAuth(key.keyId, key.secret))

    // The rebuild runs behind the response (R4), so the assertion is bounded
    // rather than immediate — as the backfill cases in `search.e2e-spec` are.
    let total = 0
    for (let attempt = 0; attempt < 40 && total === 0; attempt++) {
      const res = await read.search({ q: 'unicorn' }).expect(200)
      total = res.body.total as number
      if (total === 0) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(total).toBeGreaterThan(0)
  })

  it('is invisible until the copy is complete', async () => {
    const fx = await seedProd()

    // Delivery cannot be asked about `preview` from outside: a delivery key
    // must be bound to an environment, and the environment this test is about
    // does not exist yet — which is the very fact under test. So invisibility
    // is read off the two surfaces that *can* be asked, and both of them are
    // what delivery itself resolves the environment through: the listing, and
    // `EnvironmentsService.byKey`, which every content and delivery route ahead
    // of the cache goes through and which answers 404 for an unknown key.
    const observed: { listed: boolean; read: number; content: number }[] = []
    setClonePause(async () => {
      // Every row is written by now; the environment row is not, which is the
      // whole of what makes a clone in progress invisible rather than
      // half-visible.
      const list = await listEnvironments(fx).expect(200)
      const read = await request(app.getHttpServer())
        .get(`/api/v1/projects/${fx.slug}/environments/preview`)
        .set('Cookie', fx.cookie)
      const content = await docs(app, fx.cookie, fx.slug, 'preview').get('landing/hero', 'en-US')
      observed.push({
        listed: (list.body as { key: string }[]).some((env) => env.key === 'preview'),
        read: read.status,
        content: content.status,
      })
    })

    await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
    }).expect(201)

    expect(observed).toEqual([{ listed: false, read: 404, content: 404 }])
    // And the moment it commits, all three answer.
    const list = await listEnvironments(fx).expect(200)
    expect((list.body as { key: string }[]).some((env) => env.key === 'preview')).toBe(true)
    await docs(app, fx.cookie, fx.slug, 'preview').get('landing/hero', 'en-US').expect(200)
  })

  it('removes every row it wrote when the final insert collides', async () => {
    const fx = await seedProd()
    const prodId = await envIdOf(fx, 'prod')

    let release: () => void = () => {}
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    setClonePause(async () => {
      setClonePause(null)
      // Another request wins the key while the copy is still running: the
      // clone's own insert is the one that collides.
      await createEnvironment(fx, { key: 'preview', name: 'Preview' }).expect(201)
      release()
    })

    const refused = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
    }).expect(422)
    await paused
    expect(refused.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not create the environment.',
      fields: { key: 'This project already has an environment with that key.' },
    })

    // Nothing under the provisional id: the two environments this project has
    // are `prod` and the empty `preview` the other request created.
    const previewId = await envIdOf(fx, 'preview')
    const projectId = new Types.ObjectId(fx.projectId)
    expect(
      await documents.countDocuments({ projectId, envId: { $nin: [prodId, previewId] } }).exec(),
    ).toBe(0)
    expect(await documents.countDocuments({ projectId, envId: previewId }).exec()).toBe(0)
    expect(
      await versions.countDocuments({ projectId, envId: { $nin: [prodId, previewId] } }).exec(),
    ).toBe(0)
  })

  it('refuses a source over the bound', async () => {
    const fx = await seedProd()
    const prodId = await envIdOf(fx, 'prod')
    const projectId = new Types.ObjectId(fx.projectId)
    // Straight into the collection: the bound is a `countDocuments`, so the
    // rows need no versions to be counted. `seedProd` already wrote four.
    const seeded = await documents.countDocuments({ projectId, envId: prodId }).exec()
    const rows = Array.from({ length: MAX_SCOPE_DOCUMENTS + 1 - seeded }, (_, index) => ({
      projectId,
      envId: prodId,
      key: `bulk/${index}`,
      locale: 'en-US',
      type: 'json',
      createdBy: 'user:seed',
    }))
    await documents.insertMany(rows, { ordered: false })

    const refused = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
    }).expect(422)
    expect(refused.body.message).toBe('Could not create the environment.')
    expect(refused.body.fields.cloneFrom).toBe(
      'prod holds 20 001 documents; a clone copies at most 20 000. ' +
        'Create the environment empty and promote it in scopes.',
    )
  }, 120_000)

  it('refuses includeDrafts without cloneFrom', async () => {
    const fx = await seedProd()
    const refused = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      includeDrafts: true,
    }).expect(422)
    expect(refused.body.fields).toEqual({ includeDrafts: 'Choose an environment to clone first.' })
  })

  it('writes a clone record', async () => {
    const fx = await seedProd()
    await createEnvironment(fx, { key: 'preview', name: 'Preview', cloneFrom: 'prod' }).expect(201)

    const trail = promotion(app, fx.cookie, fx.slug, 'preview')
    const page = await trail.list().expect(200)
    expect(page.body.items).toHaveLength(1)
    expect(page.body.items[0]).toMatchObject({
      kind: 'clone',
      from: 'prod',
      to: 'preview',
      publish: false,
      message: 'Cloned from prod',
      scope: null,
      counts: { created: 3, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
    })

    // Twenty thousand rows saying "created" would be a copy of the
    // environment, so the record carries the counts and no entries (§3.1).
    const one = await trail.one(page.body.items[0].id as string).expect(200)
    expect(one.body.entries).toEqual([])
    expect(one.body.kind).toBe('clone')
  })

  it('does not copy previewUrl', async () => {
    const fx = await seedProd()
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${fx.slug}/environments/prod`)
      .set('Cookie', fx.cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)

    const created = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'prod',
    }).expect(201)
    // Per environment, and never copied (R15).
    expect(created.body.previewUrl).toBeNull()
  })

  it('refuses a cloneFrom naming no environment of this project', async () => {
    const fx = await seedProd()
    const refused = await createEnvironment(fx, {
      key: 'preview',
      name: 'Preview',
      cloneFrom: 'nowhere',
    }).expect(422)
    expect(refused.body.fields).toEqual({ cloneFrom: 'No such environment.' })
  })
})
