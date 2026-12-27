import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { z, type ZodType } from 'zod'
import { accessGroupViewSchema, accessViewSchema } from '../src/access/views.schema'
import { assetPageSchema, assetViewSchema } from '../src/assets/views.schema'
import { authOptionsViewSchema, meViewSchema } from '../src/auth/views.schema'
import {
  deliveryListViewSchema,
  resolvedDocumentSchema,
  resolvedLakeSchema,
  searchResultSchema,
} from '../src/delivery/views.schema'
import {
  documentPageSchema,
  documentViewSchema,
  lakeFieldsViewSchema,
  publishResponseSchema,
  referencesViewSchema,
  versionPageSchema,
} from '../src/documents/views.schema'
import {
  environmentDeletionSchema,
  environmentDetailViewSchema,
  environmentViewSchema,
} from '../src/environments/views.schema'
import { livenessSchema, readinessSchema } from '../src/health/views.schema'
import { keyViewSchema, mintedKeyViewSchema } from '../src/keys/views.schema'
import { localeCatalogueSchema } from '../src/locales/views.schema'
import { previewTokenViewSchema } from '../src/preview/views.schema'
import { memberViewSchema, projectViewSchema } from '../src/projects/views.schema'
import {
  compareResponseSchema,
  promoteResponseSchema,
  promotionPageSchema,
  promotionViewSchema,
} from '../src/promotion/views.schema'
import { searchReindexViewSchema } from '../src/search/views.schema'
import { bulkResponseSchema, diffResponseSchema } from '../src/sync/views.schema'
import {
  createdWebhookViewSchema,
  deliveryDetailViewSchema,
  deliveryPageSchema,
  deliveryViewSchema,
  webhookViewSchema,
} from '../src/webhooks/views.schema'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  previewTokens,
  promotion,
  registerAndLogin,
  sync,
  webhooks,
  type AssetsClient,
  type DeliveryClient,
  type DocumentsClient,
  type RegisteredUser,
  type SyncClient,
  type TestKey,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * The response schemas that `openapi.json` is built from, checked against what
 * the API actually answers.
 *
 * Without this the document would be a second, unverified description of the
 * API: a field renamed in a view would leave the schema — and every client
 * generated from it — describing a shape nothing serves. One endpoint per
 * module, because a module's views share a construction and drift together.
 *
 * The schemas are `strictObject`s, which is what makes this catch a view that
 * grew a field as well as one that lost one. A plain zod object would strip the
 * extra key and parse happily, while the emitted JSON Schema went on telling
 * clients `additionalProperties: false` — the check below would pass and the
 * document would be wrong. `strictly rejects an extra key` proves it does not.
 */
function expectMatches(schema: ZodType, body: unknown): void {
  const parsed = schema.safeParse(body)
  // The issue list rather than the boolean: a failure that says `false is not
  // true` sends the reader to the schema with nothing to go on.
  expect(parsed.success ? [] : parsed.error.issues).toEqual([])
  expect(parsed.success).toBe(true)
}

describe('the documented response shapes', () => {
  let harness: TestApp
  let app: INestApplication
  let owner: RegisteredUser
  let project: TestProject
  let cli: TestKey
  let deliveryKey: TestKey
  let content: DocumentsClient
  let syncing: SyncClient
  let published: DeliveryClient
  let media: AssetsClient

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app

    owner = await registerAndLogin(app)
    project = await createProject(app, owner.cookie, { locales: ['en-US', 'de-DE'] })
    cli = await createKey(app, owner.cookie, project.slug, {
      kind: 'cli',
      scopes: ['content:read', 'content:write', 'content:publish'],
    })
    deliveryKey = await createKey(app, owner.cookie, project.slug, {
      kind: 'delivery',
      env: 'prod',
      scopes: ['content:read'],
    })

    content = docs(app, owner.cookie, project.slug, 'prod')
    syncing = sync(app, owner.cookie, project.slug, 'prod')
    published = delivery(
      app,
      project.slug,
      'prod',
      basicAuth(deliveryKey.keyId, deliveryKey.secret),
    )
    media = assets(app, owner.cookie, project.slug)
  }, 60_000)

  afterAll(async () => {
    await harness.close()
  })

  /**
   * The check above is only worth having if it can fail. This is the same
   * body every other assertion in this file uses, with one field the view does
   * not serve — exactly the shape of the drift the suite exists to catch.
   */
  it('strictly rejects an extra key, so the checks above are not vacuous', async () => {
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', owner.cookie)
    expect(me.status).toBe(200)
    expectMatches(meViewSchema, me.body)

    const withExtra = { ...(me.body as Record<string, unknown>), avatarUrl: 'https://example.test' }
    const parsed = meViewSchema.safeParse(withExtra)
    expect(parsed.success).toBe(false)
  })

  it('answers auth routes as `MeView` describes', async () => {
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie', owner.cookie)
    expect(me.status).toBe(200)
    expectMatches(meViewSchema, me.body)

    const options = await request(app.getHttpServer()).get('/api/v1/auth/options')
    expect(options.status).toBe(200)
    expectMatches(authOptionsViewSchema, options.body)
  })

  it('answers project routes as `ProjectView` describes', async () => {
    const read = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}`)
      .set('Cookie', owner.cookie)
    expect(read.status).toBe(200)
    expectMatches(projectViewSchema, read.body)
  })

  it('answers the locale catalogue as `LocaleCatalogue` describes', async () => {
    const catalogue = await request(app.getHttpServer())
      .get('/api/v1/locales')
      .set('Cookie', owner.cookie)
    expect(catalogue.status).toBe(200)
    expectMatches(localeCatalogueSchema, catalogue.body)
  })

  it('answers member routes as `MemberView` describes', async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', owner.cookie)
    expect(list.status).toBe(200)
    expectMatches(z.array(memberViewSchema), list.body)
  })

  it('answers environment routes as `EnvironmentView`, its detail and its deletion describe', async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', owner.cookie)
    expect(list.status).toBe(200)
    expectMatches(z.array(environmentViewSchema), list.body)

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Cookie', owner.cookie)
    expect(detail.status).toBe(200)
    expectMatches(environmentDetailViewSchema, detail.body)

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', owner.cookie)
      .send({ key: 'scratch', name: 'Scratch' })
      .expect(201)

    // A literal address, which `resolveForSave` classifies without a lookup:
    // what this suite checks is the shape of the answer, not DNS. The harness
    // allows http and private networks, as `setup.ts` says.
    const patched = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.slug}/environments/scratch`)
      .set('Cookie', owner.cookie)
      .send({ previewUrl: 'http://127.0.0.1:4321/api/preview' })
      .expect(200)
    expectMatches(environmentViewSchema, patched.body)

    const removed = await request(app.getHttpServer())
      .delete(`/api/v1/projects/${project.slug}/environments/scratch`)
      .set('Cookie', owner.cookie)
    expect(removed.status).toBe(200)
    expectMatches(environmentDeletionSchema, removed.body)
  })

  it('answers key routes as `KeyView` and `MintedKeyView` describe', async () => {
    // The mint response is a fixture this suite already holds: the secret
    // exists exactly once, so it cannot be fetched a second time to check.
    expectMatches(mintedKeyViewSchema, cli)

    const list = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/keys`)
      .set('Cookie', owner.cookie)
    expect(list.status).toBe(200)
    expectMatches(z.array(keyViewSchema), list.body)
  })

  it('answers access routes as `AccessView` and `AccessGroupView` describe', async () => {
    const group = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/access/groups`)
      .set('Cookie', owner.cookie)
      .send({ name: 'site' })
    expect(group.status).toBe(201)
    expectMatches(accessGroupViewSchema, group.body)

    const renamed = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.slug}/access/groups/site`)
      .set('Cookie', owner.cookie)
      .send({ name: 'site' })
    expect(renamed.status).toBe(200)
    expectMatches(accessGroupViewSchema, renamed.body)

    const limited = await request(app.getHttpServer())
      .put(`/api/v1/projects/${project.slug}/access/limits`)
      .set('Cookie', owner.cookie)
      .send({ kind: 'folder', path: 'private/', access: 'limited', groups: ['site'] })
    expect(limited.status).toBe(200)
    expectMatches(accessViewSchema, limited.body)

    const read = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/access`)
      .set('Cookie', owner.cookie)
    expect(read.status).toBe(200)
    expectMatches(accessViewSchema, read.body)

    // The key route that takes a group answers the key's own view.
    const moved = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.slug}/keys/${deliveryKey.keyId}`)
      .set('Cookie', owner.cookie)
      .send({ group: 'site' })
    expect(moved.status).toBe(200)
    expectMatches(keyViewSchema, moved.body)
  })

  it('answers document routes as `DocumentView`, its page and its history describe', async () => {
    const written = await content.put('docs/guides/intro', 'en-US', {
      type: 'md',
      content: '# Intro',
      title: 'Intro',
      tags: ['guide'],
    })
    expect(written.status).toBe(200)
    expectMatches(documentViewSchema, written.body)

    const read = await content.get('docs/guides/intro', 'en-US')
    expect(read.status).toBe(200)
    expectMatches(documentViewSchema, read.body)

    const listed = await content.list({ prefix: 'docs/' })
    expect(listed.status).toBe(200)
    expectMatches(documentPageSchema, listed.body)

    const history = await content.versions('docs/guides/intro', 'en-US')
    expect(history.status).toBe(200)
    expectMatches(versionPageSchema, history.body)

    // A json page that points at the md one above, so `ReferenceUse` is
    // checked with an entry in it rather than as an empty array — an empty
    // list satisfies any item schema, which is not a check at all.
    const referrer = await content.put('docs/guides/index', 'en-US', {
      type: 'json',
      content: { see: { $ref: 'docs/guides/intro' } },
    })
    expect(referrer.status).toBe(200)
    const usedBy = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/envs/prod/references/docs/guides/intro`)
      .set('Cookie', owner.cookie)
    expect(usedBy.status).toBe(200)
    expect((usedBy.body as { usedBy: unknown[] }).usedBy).toHaveLength(1)
    expectMatches(referencesViewSchema, usedBy.body)
  })

  it('answers publishing routes as `PublishResponse` describes', async () => {
    const publish = await content.publish([{ key: 'docs/guides/intro', locale: 'en-US' }])
    expect(publish.status).toBe(200)
    expectMatches(publishResponseSchema, publish.body)

    const unpublish = await content.unpublish([{ key: 'docs/guides/intro', locale: 'en-US' }])
    expect(unpublish.status).toBe(200)
    expectMatches(publishResponseSchema, unpublish.body)
  })

  it('answers the mint route as `PreviewTokenView` describes', async () => {
    // A literal address, which `resolveForSave` classifies without a lookup,
    // for the reason the environment case above uses one.
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Cookie', owner.cookie)
      .send({ previewUrl: 'http://127.0.0.1:4321/api/preview' })
      .expect(200)

    const minted = await previewTokens(app, owner.cookie, project.slug, 'prod').mint({
      key: 'docs/guides/intro',
      locale: 'en-US',
    })
    expect(minted.status).toBe(201)
    expectMatches(previewTokenViewSchema, minted.body)
  })

  it('answers webhook routes as `WebhookView`, `CreatedWebhookView`, `DeliveryView` and `DeliveryDetailView` describe', async () => {
    const api = webhooks(app, owner.cookie, project.slug)
    const created = await api.create({
      name: 'Views',
      url: 'http://127.0.0.1:9/never',
      events: ['content.published'],
      envs: ['prod'],
    })
    expect(created.status).toBe(201)
    expectMatches(createdWebhookViewSchema, created.body)
    const listed = await api.list()
    expect(listed.status).toBe(200)
    expectMatches(z.array(webhookViewSchema), listed.body)
    // A row the publish above wrote, pending: no receiver is needed for the shapes.
    const publish = await content.publish([{ key: 'docs/guides/intro', locale: 'en-US' }])
    expect(publish.status).toBe(200)
    const page = await api.deliveries(created.body.id)
    expect(page.status).toBe(200)
    expectMatches(deliveryPageSchema, page.body)
    expect(page.body.items.length).toBeGreaterThan(0)
    const detail = await api.delivery(created.body.id, page.body.items[0].id)
    expect(detail.status).toBe(200)
    expectMatches(deliveryDetailViewSchema, detail.body)
    const again = await api.redeliver(created.body.id, page.body.items[0].id)
    expect(again.status).toBe(201)
    expectMatches(deliveryViewSchema, again.body)
  })

  it('answers sync routes as `DiffResponse` and `BulkResponse` describe', async () => {
    const pushed = await syncing.bulk({
      documents: [{ key: 'docs/guides/setup', locale: 'en-US', type: 'md', content: '# Setup' }],
    })
    expect(pushed.status).toBe(200)
    expectMatches(bulkResponseSchema, pushed.body)

    const compared = await syncing.diff({
      scope: [{ prefix: 'docs/' }],
      // Shaped like one of ours and equal to nothing: the route refuses anything
      // that is not 64 lowercase hex, so "the file changed" has to be said in hex.
      documents: [{ key: 'docs/guides/setup', locale: 'en-US', hash: 'a'.repeat(64) }],
    })
    expect(compared.status).toBe(200)
    expectMatches(diffResponseSchema, compared.body)
  })

  it('answers compare, promote and the trail as their views describe', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', owner.cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const report = await promotion(app, owner.cookie, project.slug, 'prod').compare({
      from: 'staging',
      scope: [{ prefix: 'docs/' }],
    })
    expect(report.status).toBe(200)
    // Every row this project holds in `prod` and `staging` does not: a page
    // with `items: []` would check half the shape.
    expect(report.body.items.length).toBeGreaterThan(0)
    expectMatches(compareResponseSchema, report.body)

    // A key of its own, so promoting it leaves every other case's fixtures
    // exactly where they were.
    const promoting = promotion(app, owner.cookie, project.slug, 'prod')
    await docs(app, owner.cookie, project.slug, 'staging')
      .put('docs/promoted/hello', 'en-US', { type: 'md', content: '# Hello' })
      .expect(200)
    const applied = await promoting.promote({
      from: 'staging',
      entries: [{ key: 'docs/promoted/hello', locale: 'en-US' }],
    })
    expect(applied.status).toBe(200)
    expect(applied.body.results.length).toBeGreaterThan(0)
    expectMatches(promoteResponseSchema, applied.body)

    const trail = await promoting.list()
    expect(trail.status).toBe(200)
    // The record that was just written: a page with `items: []` would check
    // half the shape.
    expect(trail.body.items.length).toBeGreaterThan(0)
    expectMatches(promotionPageSchema, trail.body)

    const record = await promoting.one(applied.body.promotion)
    expect(record.status).toBe(200)
    expect(record.body.entries.length).toBeGreaterThan(0)
    expectMatches(promotionViewSchema, record.body)
  })

  it('answers delivery routes as `ResolvedDocument` and the listing describe', async () => {
    const publish = await content.publish([{ key: 'docs/guides/intro', locale: 'en-US' }])
    expect(publish.status).toBe(200)

    const document = await published.content('docs/guides/intro', { locale: 'en-US' })
    expect(document.status).toBe(200)
    expectMatches(resolvedDocumentSchema, document.body)

    const listing = await published.list({ prefix: 'docs/', depth: 2 })
    expect(listing.status).toBe(200)
    expectMatches(deliveryListViewSchema, listing.body)

    // A query that matches the page this block has just published, so the
    // answer carries at least one hit — a `hits: []` would check half the
    // shape.
    const found = await published.search({ q: 'intro' })
    expect(found.status).toBe(200)
    expect(found.body.hits.length).toBeGreaterThan(0)
    expectMatches(searchResultSchema, found.body)
  })

  it('answers the lake route as `ResolvedLake`', async () => {
    // One copy that resolves and one that does not, so both halves of
    // `LakeFieldMeta` are checked.
    const saved = await content.put('_lakes/shapes', 'en-US', {
      type: 'json',
      content: { intro: { $ref: 'docs/guides/intro' }, gone: { $ref: 'docs/never-written' } },
    })
    expect(saved.status).toBe(200)
    const publish = await content.publish([
      { key: 'docs/guides/intro', locale: 'en-US' },
      { key: '_lakes/shapes', locale: 'en-US' },
    ])
    expect(publish.status).toBe(200)

    const lake = await published.lake('shapes', { locale: 'en-US' })
    expect(lake.status).toBe(200)
    expect(lake.body._meta.fields.gone).toEqual({ key: 'docs/never-written', missing: true })
    expect(lake.body._meta.fields.intro.version).toBeGreaterThan(0)
    expectMatches(resolvedLakeSchema, lake.body)
  })

  it('answers the lake fields route as `LakeFieldsView`', async () => {
    // One copy that exists and one that does not, so both shapes of
    // `LakeFieldView` are checked.
    const saved = await content.put('_lakes/field-shapes', 'en-US', {
      type: 'json',
      content: { intro: { $ref: 'docs/guides/intro' }, gone: { $ref: 'docs/never-written' } },
    })
    expect(saved.status).toBe(200)

    const fields = await content.lakeFields('field-shapes')
    expect(fields.status).toBe(200)
    expect(fields.body.fields.map((f: { exists: boolean }) => f.exists)).toEqual([true, false])
    expectMatches(lakeFieldsViewSchema, fields.body)
  })

  it('answers the rebuild as `SearchReindexView` describes', async () => {
    const rebuilt = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/envs/prod/search/reindex`)
      .set('Cookie', owner.cookie)
    expect(rebuilt.status).toBe(200)
    expectMatches(searchReindexViewSchema, rebuilt.body)
  })

  it('answers asset routes as `AssetView` and `AssetPage` describe', async () => {
    const uploaded = await media.upload('pixel.png', { alt: 'A single black pixel' })
    expect(uploaded.status).toBe(201)
    expectMatches(assetViewSchema, uploaded.body)

    const listed = await media.list()
    expect(listed.status).toBe(200)
    expectMatches(assetPageSchema, listed.body)
  })

  it('answers the probes as their schemas describe', async () => {
    const live = await request(app.getHttpServer()).get('/healthz')
    expect(live.status).toBe(200)
    expectMatches(livenessSchema, live.body)

    const ready = await request(app.getHttpServer()).get('/readyz')
    expect(ready.status).toBe(200)
    expectMatches(readinessSchema, ready.body)
  })
})
