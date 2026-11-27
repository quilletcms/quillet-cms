import type { INestApplication } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { getConnectionToken, getModelToken } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import request from 'supertest'
import { FOLDER_SETTINGS_CHANGED } from '../src/documents/folders.events'
import { MAX_NESTING_DEPTH } from '../src/documents/inputs'
import { LAKE_FIELD_IS_REFERENCE } from '../src/documents/lake-rules'
import { MAX_SCOPE_DOCUMENTS } from '../src/promotion/inputs'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  promotion,
  putDocument,
  registerAndLogin,
  seedDocument,
  seedWebhook,
  type PromotionClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** One row of the report, as a suite reads it back. */
type Item = {
  key: string
  locale: string
  status: string
  type: string
  targetType: string | null
  title: string | null
  sourceVersion: number | null
  sourceHash: string | null
  targetVersion: number | null
  targetHash: string | null
  metadataDiffers: boolean
  missingRefs: string[]
}

/** A project with two environments, and the owner's client for the target. */
type Pair = {
  cookie: string[]
  slug: string
  /** The report as the owner sees it, addressed at `prod`. */
  client: PromotionClient
}

describe('compare', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** Two environments with the four statuses of §4.3 seeded between them. */
  async function seedPair(): Promise<Pair> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    const slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    // changed: both hold it, different bodies.
    await putDocument(app, cookie, slug, 'prod', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Live' },
      title: 'Hero',
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
      title: 'Hero',
    }).expect(200)
    // added: only staging has it.
    await putDocument(app, cookie, slug, 'staging', 'landing/spring', undefined, {
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
    // unchanged: the same body, written in a different key order.
    await putDocument(app, cookie, slug, 'prod', 'landing/footer', undefined, {
      type: 'json',
      content: { a: 1, b: 2 },
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/footer', undefined, {
      type: 'json',
      content: { b: 2, a: 1 },
    }).expect(200)
    // removed: only prod has it.
    await putDocument(app, cookie, slug, 'prod', 'landing/winter', undefined, {
      type: 'json',
      content: { headline: 'Winter' },
    }).expect(200)

    return { cookie, slug, client: promotion(app, cookie, slug, 'prod') }
  }

  it('answers every status, with both sides’ versions and hashes', async () => {
    const pair = await seedPair()
    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    expect(res.body.from).toBe('staging')
    expect(res.body.to).toBe('prod')
    expect(res.body.summary).toEqual({ added: 1, changed: 1, removed: 1, unchanged: 1 })

    const byKey: Record<string, Item> = Object.fromEntries(
      (res.body.items as Item[]).map((item) => [item.key, item]),
    )
    expect(byKey['landing/hero'].status).toBe('changed')
    expect(byKey['landing/hero'].sourceVersion).toBe(1)
    expect(byKey['landing/hero'].targetVersion).toBe(1)
    expect(byKey['landing/hero'].sourceHash).not.toBe(byKey['landing/hero'].targetHash)
    expect(byKey['landing/spring'].status).toBe('added')
    expect(byKey['landing/spring'].targetVersion).toBeNull()
    expect(byKey['landing/spring'].targetHash).toBeNull()
    expect(byKey['landing/winter'].status).toBe('removed')
    expect(byKey['landing/winter'].sourceVersion).toBeNull()
    // The same body in a different key order: `contentHash` is canonical.
    expect(byKey['landing/footer'].status).toBe('unchanged')
    // Sorted by (key, locale) so the report reads as a tree.
    expect((res.body.items as Item[]).map((item) => item.key)).toEqual([
      'landing/footer',
      'landing/hero',
      'landing/spring',
      'landing/winter',
    ])
  })

  it('reports a metadata-only difference as unchanged, and says so', async () => {
    const pair = await seedPair()
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/footer', undefined, {
      type: 'json',
      content: { a: 1, b: 2 },
      title: 'Footer',
    }).expect(200)

    // A scope entry names a *folder*, so the row is picked out of the folder's
    // report rather than asked for on its own.
    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const footer = (res.body.items as Item[]).find((item) => item.key === 'landing/footer')
    expect(footer?.status).toBe('unchanged')
    expect(footer?.metadataDiffers).toBe(true)
  })

  it('carries the summary on the first page only, and pages by keyset', async () => {
    const pair = await seedPair()
    const first = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }], limit: 2 })
      .expect(200)

    expect(first.body.items).toHaveLength(2)
    expect(first.body.summary).not.toBeNull()
    expect(first.body.nextCursor).toEqual(expect.any(String))

    const second = await pair.client
      .compare({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        limit: 2,
        cursor: first.body.nextCursor,
      })
      .expect(200)

    expect(second.body.items).toHaveLength(2)
    // Paying for the summary once per compare is right; paying for it per page
    // would make draining a report cost the report's size squared.
    expect(second.body.summary).toBeNull()
    expect(second.body.nextCursor).toBeNull()
    expect((second.body.items as Item[]).map((item) => item.key)).toEqual([
      'landing/spring',
      'landing/winter',
    ])
  })

  it('includes folder settings and schema documents, and no assets', async () => {
    const pair = await seedPair()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${pair.slug}/envs/staging/documents/_schemas%2Fhero`)
      .set('Cookie', pair.cookie)
      .send({ type: 'json', content: { type: 'object', properties: {} } })
      .expect(200)
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${pair.slug}/envs/staging/documents/landing%2F_index`)
      .set('Cookie', pair.cookie)
      .send({ type: 'json', content: { title: 'Landing' } })
      .expect(200)

    const res = await pair.client.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)

    const keys = (res.body.items as Item[]).map((item) => item.key)
    // Folder settings move with the folder; a report that hid them would
    // promote a folder without its defaultSchema.
    expect(keys).toContain('landing/_index')
    expect(keys).toContain('_schemas/hero')
    // Assets are project-scoped and have no environment to differ between (R5).
    expect(keys.every((key) => !key.startsWith('assets/'))).toBe(true)
  })

  it('names the references a promotion would leave dangling', async () => {
    const pair = await seedPair()
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'components/hero', undefined, {
      type: 'json',
      content: { headline: 'Shared' },
    }).expect(200)
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next', aside: { $ref: 'components/hero' } },
      title: 'Hero',
    }).expect(200)

    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const hero = (res.body.items as Item[]).find((item) => item.key === 'landing/hero')
    expect(hero?.missingRefs).toEqual(['components/hero'])
  })

  it('leaves a reference the target already holds out of the dangling list', async () => {
    const pair = await seedPair()
    // Live in both environments, and outside the folder being compared: a
    // promotion of the page would find it there (§4.2).
    for (const env of ['prod', 'staging']) {
      await putDocument(app, pair.cookie, pair.slug, env, 'components/hero', undefined, {
        type: 'json',
        content: { headline: 'Shared' },
      }).expect(200)
    }
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next', aside: { $ref: 'components/hero' } },
      title: 'Hero',
    }).expect(200)

    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const hero = (res.body.items as Item[]).find((item) => item.key === 'landing/hero')
    expect(hero?.missingRefs).toEqual([])
  })

  it('names the copies a promoted lake would leave dangling', async () => {
    const pair = await seedPair()
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'common/done', undefined, {
      type: 'text',
      content: 'Done',
    }).expect(200)
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'errors/card-declined', undefined, {
      type: 'text',
      content: 'Card declined',
    }).expect(200)
    await putDocument(app, pair.cookie, pair.slug, 'staging', '_lakes/checkout-errors', undefined, {
      type: 'json',
      content: { done: { $ref: 'common/done' }, cardDeclined: { $ref: 'errors/card-declined' } },
    }).expect(200)

    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: '_lakes/' }] })
      .expect(200)

    const lake = (res.body.items as Item[]).find((item) => item.key === '_lakes/checkout-errors')
    expect(lake?.missingRefs).toEqual(['common/done', 'errors/card-declined'])
  })

  it('refuses an unknown source, the target as the source, and a foreign cursor', async () => {
    const pair = await seedPair()

    const unknown = await pair.client.compare({ from: 'nope', scope: [{ prefix: '' }] }).expect(422)
    expect(unknown.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not compare the environments.',
      fields: { from: 'No such environment.' },
    })

    const same = await pair.client.compare({ from: 'prod', scope: [{ prefix: '' }] }).expect(422)
    expect(same.body.fields.from).toBe('Choose a different environment to compare with.')

    const cursor = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: '' }], cursor: 'nonsense!!' })
      .expect(422)
    expect(cursor.body.fields.cursor).toBe('Start again from the first page.')
  })

  it('refuses a key bound to another environment', async () => {
    const pair = await seedPair()
    const { keyId, secret } = await createKey(app, pair.cookie, pair.slug, {
      scopes: ['content:read'],
      env: 'staging',
    })
    await promotion(app, basicAuth(keyId, secret), pair.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(403)
  })

  it('refuses a key bound to the target, which may not read the source', async () => {
    const pair = await seedPair()
    const { keyId, secret } = await createKey(app, pair.cookie, pair.slug, {
      scopes: ['content:read'],
      env: 'prod',
    })
    const refused = await promotion(app, basicAuth(keyId, secret), pair.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(403)
    expect(refused.body.message).toBe('This key is bound to prod and cannot read staging.')
  })
})

/** The actor a directly-seeded row records, where no request made it. */
const SEEDED_BY = 'user:000000000000000000000000'

/** A project with two environments, the compare report, and the owner's client. */
type Seeded = {
  cookie: string[]
  slug: string
  projectId: string
  /** The owner's client, addressed at `prod`. */
  client: PromotionClient
  /** The report `prod` answered about `staging`, keyed by document key. */
  items: Record<string, Item>
}

describe('promote', () => {
  let harness: TestApp
  let app: INestApplication
  let connection: Connection

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    connection = app.get<Connection>(getConnectionToken())
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  /**
   * `prod` and `staging`, with `staging` ahead, and the compare that describes
   * them.
   *
   * A fresh owner per call on purpose: the promotion budget is per actor (§10),
   * so a suite of thirty promotions does not have to count them.
   */
  async function seedAndCompare(): Promise<Seeded> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    const slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    // changed: both hold it, and the source carries a title as well.
    await putDocument(app, cookie, slug, 'prod', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Live' },
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
      title: 'Hero',
    }).expect(200)
    // added: only staging has it.
    await putDocument(app, cookie, slug, 'staging', 'landing/spring', undefined, {
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
    // removed: only prod has it, so promoting it deletes it.
    await putDocument(app, cookie, slug, 'prod', 'landing/winter', undefined, {
      type: 'json',
      content: { headline: 'Winter' },
    }).expect(200)

    const client = promotion(app, cookie, slug, 'prod')
    const report = await client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    return {
      cookie,
      slug,
      projectId: project.id,
      client,
      items: Object.fromEntries((report.body.items as Item[]).map((item) => [item.key, item])),
    }
  }

  /** One of the project's environment ids, for a fixture that seeds rows itself. */
  async function envId(fx: Seeded, key: string): Promise<string> {
    const environments = await request(app.getHttpServer())
      .get(`/api/v1/projects/${fx.slug}/environments`)
      .set('Cookie', fx.cookie)
      .expect(200)
    return (environments.body as { id: string; key: string }[]).find((env) => env.key === key)!.id
  }

  it('creates, updates and deletes, and answers a status per entry', async () => {
    const fx = await seedAndCompare()

    const applied = await fx.client
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        entries: [
          { key: 'landing/hero', baseHash: fx.items['landing/hero'].targetHash },
          { key: 'landing/spring', baseHash: null },
          { key: 'landing/winter', baseHash: fx.items['landing/winter'].targetHash },
        ],
      })
      .expect(200)

    expect(applied.body.promotion).toEqual(expect.any(String))
    // In request order, though the deletion was applied after both writes.
    expect(applied.body.results).toEqual([
      { key: 'landing/hero', locale: 'en-US', status: 'updated', version: 2, publishStatus: null },
      {
        key: 'landing/spring',
        locale: 'en-US',
        status: 'created',
        version: 1,
        publishStatus: null,
      },
      {
        key: 'landing/winter',
        locale: 'en-US',
        status: 'deleted',
        version: null,
        publishStatus: null,
      },
    ])

    // The target's own version numbers, and the target's own history.
    const versions = await docs(app, fx.cookie, fx.slug, 'prod')
      .versions('landing/hero')
      .expect(200)
    expect(versions.body.items[0]).toMatchObject({
      number: 2,
      message: 'Promoted from staging',
      promotedFrom: { env: 'staging', version: 1, kind: 'promote' },
    })
    // The body that landed is the source's, through the ordinary save path.
    const head = await docs(app, fx.cookie, fx.slug, 'prod').get('landing/hero').expect(200)
    expect(head.body.content).toEqual({ headline: 'Next' })
    expect(head.body.title).toBe('Hero')

    // `promotedFrom` is a view of `origin`, and `origin` points back at the
    // record this very call wrote — the join `GET …/promotions/{id}` is for.
    const stamped = await connection
      .collection('document_versions')
      .findOne({ contentHash: head.body.contentHash, number: 2 })
    expect(stamped?.origin).toMatchObject({
      kind: 'promote',
      fromEnvKey: 'staging',
      fromVersion: 1,
    })
    expect(stamped?.origin.promotionId.toString()).toBe(applied.body.promotion)
  })

  it('leaves the source untouched', async () => {
    const fx = await seedAndCompare()

    await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero', baseHash: fx.items['landing/hero'].targetHash }],
      })
      .expect(200)

    const source = await docs(app, fx.cookie, fx.slug, 'staging')
      .versions('landing/hero')
      .expect(200)
    // No version appended, and nothing stamped: the source is read, never written.
    expect(source.body.items).toHaveLength(1)
    expect(source.body.items[0].promotedFrom).toBeNull()
    const head = await docs(app, fx.cookie, fx.slug, 'staging').get('landing/hero').expect(200)
    expect(head.body.content).toEqual({ headline: 'Next' })
  })

  it('answers unchanged for the same body and updated for a metadata-only move', async () => {
    const fx = await seedAndCompare()
    await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero', baseHash: fx.items['landing/hero'].targetHash }],
      })
      .expect(200)

    // Second run: nothing moved at all.
    const again = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    expect(again.body.results[0]).toMatchObject({ status: 'unchanged', version: 2 })

    // Now only the title moves in the source.
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
      title: 'Renamed',
    }).expect(200)
    const metadata = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    // The body did not change, so no version was appended — but the title did,
    // and a promotion that reported `unchanged` would be lying about it (§5.3).
    expect(metadata.body.results[0]).toMatchObject({ status: 'updated', version: 2 })
    const head = await docs(app, fx.cookie, fx.slug, 'prod').get('landing/hero').expect(200)
    expect(head.body.title).toBe('Renamed')
  })

  it('refuses the whole call on a stale base, and appends nothing', async () => {
    const fx = await seedAndCompare()
    // Somebody edits the target between the compare and the promotion.
    await putDocument(app, fx.cookie, fx.slug, 'prod', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Edited' },
    }).expect(200)

    const refused = await fx.client
      .promote({
        from: 'staging',
        entries: [
          // Stale: the target moved under it.
          { key: 'landing/hero', baseHash: fx.items['landing/hero'].targetHash },
          // Stale the other way: it claims a head where the target holds none.
          { key: 'landing/spring', baseHash: 'f'.repeat(64) },
          // Sound, and a deletion — so the call has something to half-apply.
          { key: 'landing/winter', baseHash: fx.items['landing/winter'].targetHash },
        ],
      })
      .expect(409)

    expect(refused.body).toMatchObject({
      error: 'base_mismatch',
      message: 'Another writer changed these documents; compare again and retry.',
    })
    // Every stale entry, so a selection that has fallen behind on two rows
    // learns about two in one compare — and in request order.
    expect(refused.body.conflicts).toEqual([
      { key: 'landing/hero', locale: 'en-US', remoteVersion: 2, remoteHash: expect.any(String) },
      { key: 'landing/spring', locale: 'en-US', remoteVersion: null, remoteHash: null },
    ])
    // Nothing applied: neither the write nor the sound deletion landed.
    await docs(app, fx.cookie, fx.slug, 'prod').get('landing/spring').expect(404)
    await docs(app, fx.cookie, fx.slug, 'prod').get('landing/winter').expect(200)
  })

  it('refuses a source that moved under a sourceHash', async () => {
    const fx = await seedAndCompare()
    // The compare said one thing; the source has moved since (§8.7).
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Newer' },
      title: 'Hero',
    }).expect(200)

    const refused = await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero', sourceHash: fx.items['landing/hero'].sourceHash }],
      })
      .expect(409)
    expect(refused.body.error).toBe('base_mismatch')
    // `remoteHash` names the source's current head, which is what moved.
    expect(refused.body.conflicts).toEqual([
      { key: 'landing/hero', locale: 'en-US', remoteVersion: 2, remoteHash: expect.any(String) },
    ])
    await docs(app, fx.cookie, fx.slug, 'prod').versions('landing/hero').expect(200)
  })

  it('refuses a deletion the target still references, naming the referrers', async () => {
    const fx = await seedAndCompare()
    await putDocument(app, fx.cookie, fx.slug, 'prod', 'components/hero', undefined, {
      type: 'json',
      content: { headline: 'Shared' },
    }).expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'prod', 'landing/uses', undefined, {
      type: 'json',
      content: { aside: { $ref: 'components/hero' } },
    }).expect(200)

    // `components/hero` is absent in staging, so promoting it is a deletion.
    const refused = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'components/hero' }] })
      .expect(409)

    expect(refused.body.error).toBe('in_use')
    expect(refused.body.usedBy).toEqual([{ key: 'landing/uses', locale: 'en-US' }])
    await docs(app, fx.cookie, fx.slug, 'prod').get('components/hero').expect(200)
  })

  it('refuses an entry outside the scope it was given', async () => {
    const fx = await seedAndCompare()
    const refused = await fx.client
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        entries: [{ key: 'other/page' }],
      })
      .expect(422)

    expect(refused.body.message).toBe('Could not promote.')
    expect(refused.body.fields).toEqual({
      'entries.0.key': 'This document is outside the folders you named.',
    })
  })

  it('refuses a duplicate entry and a batch over the cap', async () => {
    const fx = await seedAndCompare()

    const duplicate = await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero' }, { key: 'landing/hero' }],
      })
      .expect(422)
    expect(duplicate.body.fields['entries.1.key']).toBe(
      'This document is already in this promotion; send it once.',
    )

    const over = await fx.client
      .promote({
        from: 'staging',
        entries: Array.from({ length: 501 }, (_, index) => ({ key: `landing/p${index}` })),
      })
      .expect(422)
    expect(over.body.fields.entries).toBe('Send at most 500 entries in one call.')
  })

  it('refuses a type conflict per entry, naming both environments', async () => {
    const fx = await seedAndCompare()
    await putDocument(app, fx.cookie, fx.slug, 'prod', 'landing/note', undefined, {
      type: 'md',
      content: '# Live',
    }).expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'landing/note', undefined, {
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)

    const refused = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/note' }] })
      .expect(422)
    expect(refused.body.fields['entries.0.type']).toBe(
      'This document is md in prod and json in staging. Delete it in prod first.',
    )
  })

  it('promotes a schema with the documents bound to it, in one call', async () => {
    const fx = await seedAndCompare()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${fx.slug}/envs/staging/documents/_schemas%2Fnote`)
      .set('Cookie', fx.cookie)
      .send({
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' } },
          required: ['headline'],
        },
      })
      .expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'notes/one', undefined, {
      type: 'json',
      content: { headline: 'Bound' },
      schema: 'note',
    }).expect(200)

    // Without the schema: refused per entry, with the fix named.
    const alone = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'notes/one' }] })
      .expect(422)
    expect(alone.body.fields['entries.0.schema']).toBe(
      'No schema "note" in prod; promote _schemas/note with it.',
    )

    // With it, in either request order: the schema is hoisted (§5.2 step 5).
    const together = await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'notes/one' }, { key: '_schemas/note' }],
      })
      .expect(200)
    expect(together.body.results.map((result: { status: string }) => result.status)).toEqual([
      'created',
      'created',
    ])
  })

  it('refuses every document in a folder the dashboard may not change', async () => {
    const fx = await seedAndCompare()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${fx.slug}/envs/prod/documents/landing%2F_index`)
      .set('Cookie', fx.cookie)
      .send({ type: 'json', content: { syncSource: 'cli' } })
      .expect(200)

    const refused = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(403)
    expect(refused.body).toMatchObject({
      error: 'batch_forbidden',
      message: 'Some of these documents are in folders this actor may not change.',
    })
    expect(refused.body.fields['landing/hero']).toContain('CLI')
  })

  it('answers not-found for a deletion the target never held', async () => {
    const fx = await seedAndCompare()
    const applied = await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/gone' }] })
      .expect(200)
    // The ordinary second run of an idempotent promotion.
    expect(applied.body.results[0]).toMatchObject({
      key: 'landing/gone',
      status: 'not-found',
      version: null,
    })
  })

  it('records what committed, and records nothing that did not', async () => {
    const fx = await seedAndCompare()
    const records = connection.collection('promotions')
    const mine = { projectId: new Types.ObjectId(fx.projectId) }

    const applied = await fx.client
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        message: 'Release',
        entries: [
          { key: 'landing/hero', baseHash: fx.items['landing/hero'].targetHash },
          { key: 'landing/spring', baseHash: null },
        ],
      })
      .expect(200)

    const record = await records.findOne({ _id: new Types.ObjectId(applied.body.promotion) })
    expect(record).toMatchObject({
      kind: 'promote',
      fromKey: 'staging',
      toKey: 'prod',
      publish: false,
      message: 'Release',
      counts: { created: 1, updated: 1, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
    })
    expect(record?.scope).toEqual([{ prefix: 'landing/', locales: null }])
    expect(record?.entries).toEqual([
      { key: 'landing/hero', locale: 'en-US', status: 'updated', version: 2, published: false },
      { key: 'landing/spring', locale: 'en-US', status: 'created', version: 1, published: false },
    ])

    const before = await records.countDocuments(mine)
    await fx.client
      .promote({ from: 'staging', entries: [{ key: 'landing/hero', baseHash: 'f'.repeat(64) }] })
      .expect(409)
    // A refused call writes nothing, because nothing was applied.
    expect(await records.countDocuments(mine)).toBe(before)
  })

  it('enqueues one outbox row per kind, in its own transaction (R1)', async () => {
    const fx = await seedAndCompare()
    const prodId = await envId(fx, 'prod')
    const hook = await seedWebhook(app, {
      projectId: fx.projectId,
      events: ['content.published', 'content.deleted'],
      envIds: [prodId],
    })
    const deliveries = app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name))

    // A key the target published and then deleted: promoting it back is a
    // revive, which puts a published document into delivery again (§4.2).
    const content = docs(app, fx.cookie, fx.slug, 'prod')
    await content
      .put('landing/revive', undefined, {
        type: 'json',
        content: { headline: 'Back' },
      })
      .expect(200)
    await content.publish([{ key: 'landing/revive' }]).expect(200)
    await content.del('landing/revive').expect(204)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'landing/revive', undefined, {
      type: 'json',
      content: { headline: 'Back' },
    }).expect(200)
    // A key only the target holds, and live: promoting it is a deletion.
    await content
      .put('landing/drop', undefined, {
        type: 'json',
        content: { headline: 'Gone soon' },
      })
      .expect(200)
    await content.publish([{ key: 'landing/drop' }]).expect(200)

    const before = await deliveries.countDocuments({ subscriptionId: hook.id })
    await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/revive' }, { key: 'landing/drop' }],
      })
      .expect(200)

    const rows = await deliveries.find({ subscriptionId: hook.id }).sort({ _id: 1 }).lean().exec()
    expect(rows.length).toBe(before + 2)
    const published = rows.filter((row) => row.event === 'content.published').at(-1)
    const deleted = rows.filter((row) => row.event === 'content.deleted').at(-1)
    expect(published?.payload.data).toEqual({
      items: [{ key: 'landing/revive', locale: 'en-US', version: 1 }],
    })
    expect(deleted?.payload.data).toEqual({
      items: [{ key: 'landing/drop', locale: 'en-US', wasPublished: true }],
    })
  })

  it('refuses a viewer, and an environment-bound key', async () => {
    const fx = await seedAndCompare()
    const viewer = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${fx.slug}/members`)
      .set('Cookie', fx.cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)

    await promotion(app, viewer.cookie, fx.slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(403)
    // …and may still compare.
    await promotion(app, viewer.cookie, fx.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(200)

    // A key bound to the target may not read the source, promote or compare.
    const { keyId, secret } = await createKey(app, fx.cookie, fx.slug, {
      scopes: ['content:write'],
      env: 'prod',
    })
    const bound = await promotion(app, basicAuth(keyId, secret), fx.slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(403)
    expect(bound.body.message).toBe('This key is bound to prod and cannot read staging.')
  })

  it('refuses a source body the target’s own save guards would refuse', async () => {
    const fx = await seedAndCompare()
    const staging = await envId(fx, 'staging')

    // Seeded straight into the collection, which is the point: `prepareWrite`'s
    // four pure guards ran when this row was *saved*, and a row that never went
    // through a save — an import, or a project whose rules have moved since —
    // has not passed them. The promotion measures a body by exactly what a
    // `PUT` of it would be measured by, or it is a way around them.
    const documentId = new Types.ObjectId()
    const versionId = new Types.ObjectId()
    let deep: unknown = { leaf: true }
    for (let level = 0; level < MAX_NESTING_DEPTH + 4; level += 1) deep = { nested: deep }
    await connection.collection('document_versions').insertOne({
      _id: versionId,
      documentId,
      projectId: new Types.ObjectId(fx.projectId),
      envId: new Types.ObjectId(staging),
      number: 1,
      content: deep,
      contentHash: 'a'.repeat(64),
      message: null,
      createdBy: SEEDED_BY,
      createdAt: new Date(),
      publishedAt: null,
      unpublishedAt: null,
      origin: null,
    })
    await connection.collection('documents').insertOne({
      _id: documentId,
      projectId: new Types.ObjectId(fx.projectId),
      envId: new Types.ObjectId(staging),
      key: 'landing/deep',
      locale: 'en-US',
      type: 'json',
      title: null,
      order: 0,
      tags: [],
      searchable: null,
      schemaName: null,
      boundSchema: null,
      refs: [],
      publishedRefs: [],
      assets: [],
      review: null,
      preview: null,
      currentVersionId: versionId,
      publishedVersionId: null,
      createdBy: SEEDED_BY,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const refused = await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/deep' }, { key: 'landing/spring' }],
      })
      .expect(422)
    expect(refused.body.message).toBe('Could not promote.')
    expect(refused.body.fields['entries.0.content']).toBe(
      `Nest at most ${MAX_NESTING_DEPTH} levels.`,
    )
    // The whole call, so the sound entry beside it did not land either.
    await docs(app, fx.cookie, fx.slug, 'prod').get('landing/deep').expect(404)
    await docs(app, fx.cookie, fx.slug, 'prod').get('landing/spring').expect(404)
  })

  it('promotes a folder’s _index with the documents its new default binds', async () => {
    const fx = await seedAndCompare()
    // In the source: a schema, a folder bound to it, and a page the folder
    // binds without naming anything itself.
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${fx.slug}/envs/staging/documents/_schemas%2Fhero`)
      .set('Cookie', fx.cookie)
      .send({
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' } },
          required: ['headline'],
        },
      })
      .expect(200)
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${fx.slug}/envs/staging/documents/bound%2F_index`)
      .set('Cookie', fx.cookie)
      .send({ type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'bound/page', undefined, {
      type: 'json',
      content: { headline: 'Bound by the folder' },
    }).expect(200)

    const settingsMoved: { path: string }[] = []
    const listener = (event: { path: string }) => settingsMoved.push(event)
    app.get(EventEmitter2).on(FOLDER_SETTINGS_CHANGED, listener)
    try {
      // Sent page-first on purpose: the write order has to hoist the `_index`
      // and then the schema, and re-read the binding in between, or the page is
      // measured against a folder default that is not there yet (§5.2 step 5).
      const applied = await fx.client
        .promote({
          from: 'staging',
          entries: [{ key: 'bound/page' }, { key: 'bound/_index' }, { key: '_schemas/hero' }],
        })
        .expect(200)
      expect(applied.body.results.map((result: { status: string }) => result.status)).toEqual([
        'created',
        'created',
        'created',
      ])
    } finally {
      app.get(EventEmitter2).off(FOLDER_SETTINGS_CHANGED, listener)
    }

    // The page is bound by the default this same call established.
    const page = await docs(app, fx.cookie, fx.slug, 'prod').get('bound/page').expect(200)
    expect(page.body.schema).toBeNull()
    expect(page.body.effectiveSchema).toBe('hero')
    expect(page.body.schemaSource).toBe('folder')
    // …and the folder announced itself, so a delivery listing retires (§8.5).
    expect(settingsMoved).toEqual([expect.objectContaining({ path: 'bound/' })])
  })

  /**
   * No lake code in the promotion at all (design §10): the scope reaches
   * `_lakes/` like any folder, a lake is written after the copies it names, and
   * every body is measured by `prepareWrite`, which is where the lake rules run.
   */
  it('promotes a lake with its copies, and refuses one that breaks the rules', async () => {
    const fx = await seedAndCompare()
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'common/done', undefined, {
      type: 'text',
      content: 'Done',
    }).expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'errors/card-declined', undefined, {
      type: 'text',
      content: 'Card declined',
    }).expect(200)
    await putDocument(app, fx.cookie, fx.slug, 'staging', '_lakes/checkout-errors', undefined, {
      type: 'json',
      content: { done: { $ref: 'common/done' }, cardDeclined: { $ref: 'errors/card-declined' } },
    }).expect(200)

    // Sent lake-first; `promotionOrder` writes it after its copies, which
    // `promotion-compare.spec.ts` proves on its own.
    await fx.client
      .promote({
        from: 'staging',
        scope: [{ prefix: 'common/' }, { prefix: 'errors/' }, { prefix: '_lakes/' }],
        entries: [
          { key: '_lakes/checkout-errors' },
          { key: 'common/done' },
          { key: 'errors/card-declined' },
        ],
        publish: true,
      })
      .expect(200)
    const key = await createKey(app, fx.cookie, fx.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    const read = await delivery(app, fx.slug, 'prod', basicAuth(key.keyId, key.secret))
      .lake('checkout-errors')
      .expect(200)
    expect(read.body.fields.done).toBe('Done')

    // Seeded past the API, so only the promotion's own measuring can refuse it.
    await seedDocument(app, {
      projectId: fx.projectId,
      envId: await envId(fx, 'staging'),
      key: '_lakes/broken',
      content: { done: 'Done' },
    })
    const refused = await fx.client
      .promote({ from: 'staging', entries: [{ key: '_lakes/broken' }] })
      .expect(422)
    expect(refused.body.fields['entries.0.content.done']).toBe(LAKE_FIELD_IS_REFERENCE)
    await docs(app, fx.cookie, fx.slug, 'prod').get('_lakes/broken').expect(404)
  })

  it('refuses an entry in a locale the project does not have (§8.4)', async () => {
    const fx = await seedAndCompare()
    const refused = await fx.client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero' }, { key: 'landing/spring', locale: 'fr-FR' }],
      })
      .expect(422)
    expect(refused.body.message).toBe('Could not promote.')
    expect(refused.body.fields).toEqual({
      'entries.1.locale': 'This project does not have a fr-FR locale.',
    })
    // Refused in the validation pass, so the sound entry was never applied.
    await docs(app, fx.cookie, fx.slug, 'prod').get('landing/spring').expect(404)
  })

  it('refuses a compare whose scope is larger than a report (§4.5)', async () => {
    const fx = await seedAndCompare()
    const staging = await envId(fx, 'staging')

    // Seeded straight into the collection: twenty thousand saves through HTTP
    // would take longer than the bound is worth proving.
    const rows = Array.from({ length: MAX_SCOPE_DOCUMENTS + 1 }, (_, index) => ({
      projectId: new Types.ObjectId(fx.projectId),
      envId: new Types.ObjectId(staging),
      key: `bulk/${index}`,
      locale: 'en-US',
      type: 'json',
      deletedAt: null,
      currentVersionId: null,
      publishedVersionId: null,
      createdBy: 'user:000000000000000000000000',
    }))
    await connection.collection('documents').insertMany(rows, { ordered: false })

    const refused = await fx.client
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(422)
    expect(refused.body.fields.scope).toBe(
      'This scope covers more than 20 000 documents in staging; narrow it.',
    )
  }, 120_000)
})

/**
 * The one budget compare, promote and clone share (§10).
 *
 * Its own boot because it is the one case that needs the limit configured
 * rather than out of the way, and one boot covers both routes: what is worth
 * proving is that spending it on a compare leaves less of it for a promotion.
 */
describe('the promotion rate limit', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp({ env: { PROMOTION_RATE_LIMIT: '2' } })
    app = harness.app
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  it('is one budget across compare and promote, per actor', async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    await putDocument(app, cookie, project.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)

    const client = promotion(app, cookie, project.slug, 'prod')
    await client.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)
    await client.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)

    // The third call of either kind: the budget is spent, whichever route spent it.
    const refused = await client.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(429)
    expect(refused.body).toMatchObject({
      error: 'rate_limited',
      message: 'Too many attempts. Try again in a minute.',
    })
    await client.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(429)

    // Another actor has their own.
    const other = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', cookie)
      .send({ email: other.user.email, role: 'editor' })
      .expect(201)
    await promotion(app, other.cookie, project.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(200)
  })
})
