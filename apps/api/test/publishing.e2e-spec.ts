import { Injectable, Module, type INestApplication } from '@nestjs/common'
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../src/documents/publishing.events'
import { PublishingService } from '../src/documents/publishing.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
  type TestAuth,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A subscriber that fails on demand, wired up the way a real one is.
 *
 * `@OnEvent` rather than a raw `EventEmitter2.on` handler, because the try/catch
 * that keeps a broken listener from failing an already-committed publish is the
 * one `@nestjs/event-emitter` wraps *decorated* listeners in. A test that
 * registered a bare handler would be proving something about the test.
 */
@Injectable()
class FailingListener {
  /** Off unless a test turns it on: the whole suite shares one application. */
  failing = false

  @OnEvent(PUBLISH_CHANGED)
  onPublishChanged(): void {
    if (this.failing) throw new Error('this subscriber is broken')
  }
}

@Module({ providers: [FailingListener] })
class FailingListenerModule {}

/** Everything one test's project needs, so no suite can see another's content. */
type Fixture = {
  cookie: string[]
  slug: string
  projectId: string
  envId: string
  /** The owner's client, which is what most tests speak through. */
  api: DocumentsClient
  /** A client for the same environment as some other actor. */
  as: (auth: TestAuth) => DocumentsClient
  /** A CLI key with the scopes given, ready to hand to `as`. */
  key: (...scopes: string[]) => Promise<string>
  /**
   * What was live at an instant, straight from the service.
   *
   * There is no `?at=` route until the delivery API lands, and the point-in-time
   * resolution is the part of publishing most worth pinning down now — so this
   * suite calls the service the delivery API will call.
   */
  liveAt: (key: string, at: Date | null, locale?: string) => Promise<{ content: unknown } | null>
}

describe('publishing', () => {
  let harness: TestApp
  let app: INestApplication

  /**
   * A document row with no version at all, written straight through the model.
   *
   * The write path cannot produce one — every `PUT` appends a version — so this
   * is the only way to reach the case where a document exists with nothing to
   * publish, which is exactly the abort that has to happen *after* the batch has
   * already changed something.
   */
  async function seedEmptyDocument(fx: Fixture, key: string, locale = 'en-US'): Promise<void> {
    const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    await documents.create({
      projectId: new Types.ObjectId(fx.projectId),
      envId: new Types.ObjectId(fx.envId),
      key,
      locale,
      type: 'json',
      createdBy: 'user:000000000000000000000000',
    })
  }

  beforeAll(async () => {
    harness = await withTestApp({ imports: [FailingListenerModule] })
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner, project and default environment. */
  async function fixture(locales: string[] = ['en-US', 'de-DE']): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
    const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    const publishing = app.get(PublishingService)
    return {
      cookie,
      slug: project.slug,
      projectId: project.id,
      envId,
      api: docs(app, cookie, project.slug, 'prod'),
      as: (auth) => docs(app, auth, project.slug, 'prod'),
      key: async (...scopes) => {
        const minted = await createKey(app, cookie, project.slug, { name: 'CLI', scopes })
        return basicAuth(minted.keyId, minted.secret)
      },
      liveAt: (key, at, locale = locales[0]) =>
        publishing.versionAtByKey(project.id, envId, key, locale, at),
    }
  }

  describe('the publish timeline', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('publishes the current version and marks the previous one unpublished at the same instant', async () => {
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      const first = await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(first.body.results).toEqual([
        {
          key: 'landing/hero',
          locale: 'en-US',
          version: 1,
          publishedAt: expect.any(String),
          status: 'published',
        },
      ])

      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)

      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      const [v2, v1] = versions.body.items
      expect(v1.unpublishedAt).toBe(v2.publishedAt) // no gap, no overlap
      expect(v2.unpublishedAt).toBeNull()
    })

    it('reports the published version alongside the draft head', async () => {
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 3 } }).expect(200)
      const res = await fx.api.get('landing/hero', 'en-US').expect(200)
      expect(res.body).toMatchObject({ version: 3, publishedVersion: 2, content: { v: 3 } })

      const listed = await fx.api.list({ prefix: 'landing/' }).expect(200)
      expect(listed.body.items[0]).toMatchObject({ version: 3, publishedVersion: 2 })
    })

    it('serves the published version, not the draft, at "now"', async () => {
      expect(await fx.liveAt('landing/hero', null)).toMatchObject({ content: { v: 2 } })
    })

    it('resolves the version that was live at a past instant', async () => {
      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      const [, v2, v1] = versions.body.items

      const justBefore = new Date(Date.parse(v2.publishedAt) - 1)
      expect(await fx.liveAt('landing/hero', justBefore)).toMatchObject({ content: { v: 1 } })

      // The boundary is inclusive: a read at the exact publish instant is the
      // version that went live then, not the one it replaced.
      expect(await fx.liveAt('landing/hero', new Date(v2.publishedAt))).toMatchObject({
        content: { v: 2 },
      })
      expect(await fx.liveAt('landing/hero', new Date(v1.publishedAt))).toMatchObject({
        content: { v: 1 },
      })

      expect(await fx.liveAt('landing/hero', new Date(0))).toBeNull()
    })

    it('finds what a since-deleted document served before the delete, and nothing after', async () => {
      await fx.api.put('landing/retired', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.publish([{ key: 'landing/retired', locale: 'en-US' }]).expect(200)
      const published = new Date(
        (await fx.api.versions('landing/retired', 'en-US').expect(200)).body.items[0].publishedAt,
      )
      await fx.api.del('landing/retired', 'en-US').expect(204)

      // Deleting is a statement about now, not a claim the content was never
      // served: a page that was live on Tuesday was live on Tuesday.
      expect(await fx.liveAt('landing/retired', published)).toMatchObject({ content: { v: 1 } })

      // But an instant at or after the delete serves nothing, or `?at=<now>`
      // would be a way to read a document somebody deleted.
      expect(await fx.liveAt('landing/retired', new Date())).toBeNull()
      expect(await fx.liveAt('landing/retired', null)).toBeNull()
    })

    it('publishing an unchanged document is a no-op, not a new interval', async () => {
      await fx.api.put('landing/steady', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.publish([{ key: 'landing/steady', locale: 'en-US' }]).expect(200)
      const before = await fx.api.versions('landing/steady', 'en-US').expect(200)

      const again = await fx.api.publish([{ key: 'landing/steady', locale: 'en-US' }]).expect(200)
      expect(again.body.results[0]).toMatchObject({ version: 1, status: 'unchanged' })

      const after = await fx.api.versions('landing/steady', 'en-US').expect(200)
      expect(after.body.items[0].publishedAt).toBe(before.body.items[0].publishedAt)
      expect(after.body.items[0].unpublishedAt).toBeNull()
    })

    it('never touches the content of a version it publishes', async () => {
      const versions = await fx.api.versions('landing/hero', 'en-US', { bodies: 1 }).expect(200)
      expect(versions.body.items.map((v: { content: unknown }) => v.content)).toEqual([
        { v: 3 },
        { v: 2 },
        { v: 1 },
      ])
    })
  })

  describe('unpublishing', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    })

    it('leaves nothing published', async () => {
      const res = await fx.api.unpublish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(res.body.results).toEqual([
        {
          key: 'landing/hero',
          locale: 'en-US',
          version: null,
          publishedAt: null,
          status: 'unpublished',
        },
      ])
      expect(await fx.liveAt('landing/hero', null)).toBeNull()

      const doc = await fx.api.get('landing/hero', 'en-US').expect(200)
      expect(doc.body.publishedVersion).toBeNull()
      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      expect(versions.body.items[0].unpublishedAt).toEqual(expect.any(String))
    })

    it('closes the interval, so a past read still finds what was live then', async () => {
      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      const [v1] = versions.body.items
      const whileLive = new Date(Date.parse(v1.unpublishedAt) - 1)
      expect(await fx.liveAt('landing/hero', whileLive)).toMatchObject({ content: { v: 1 } })
      expect(await fx.liveAt('landing/hero', new Date(v1.unpublishedAt))).toBeNull()
    })

    it('is a no-op on a document with nothing published', async () => {
      const res = await fx.api.unpublish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'unchanged', version: null })
    })

    it('re-publishing the same version opens a fresh interval', async () => {
      const res = await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(res.body.results[0]).toMatchObject({ version: 1, status: 'published' })

      const versions = await fx.api.versions('landing/hero', 'en-US').expect(200)
      expect(versions.body.items[0].unpublishedAt).toBeNull()
      expect(await fx.liveAt('landing/hero', null)).toMatchObject({ content: { v: 1 } })
    })
  })

  describe('a batch', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('landing/about', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    })

    it('publishes several documents at one instant', async () => {
      const res = await fx.api
        .publish([{ key: 'landing/hero' }, { key: 'landing/about' }])
        .expect(200)
      const [hero, about] = res.body.results
      expect(hero.publishedAt).toBe(about.publishedAt)
      expect(res.body.results.map((r: { key: string }) => r.key)).toEqual([
        'landing/hero',
        'landing/about',
      ])
    })

    it('rejects the whole batch when one document is missing', async () => {
      await fx.api.unpublish([{ key: 'landing/hero' }, { key: 'landing/about' }]).expect(200)

      const res = await fx.api
        .publish([{ key: 'landing/hero' }, { key: 'landing/missing' }])
        .expect(422)
      expect(res.body.fields['landing/missing']).toMatch(/not found/i)

      // The whole batch was rejected, so the document that did exist is still
      // unpublished.
      expect(await fx.liveAt('landing/hero', null)).toBeNull()
    })

    it('treats a deleted document as missing', async () => {
      await fx.api.put('landing/gone', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.del('landing/gone', 'en-US').expect(204)
      const res = await fx.api.publish([{ key: 'landing/gone' }]).expect(422)
      expect(res.body.fields['landing/gone']).toMatch(/not found/i)
    })

    it('rolls back a document it had already published when a later one aborts', async () => {
      await seedEmptyDocument(fx, 'landing/empty')
      const res = await fx.api
        .publish([{ key: 'landing/about' }, { key: 'landing/empty' }])
        .expect(422)
      expect(res.body.fields['landing/empty']).toMatch(/no content/i)

      // `landing/about` came first in the batch and was published inside the
      // transaction that then aborted.
      expect(await fx.liveAt('landing/about', null)).toBeNull()
    })

    it('refuses to publish a document whose current version is gone', async () => {
      await fx.api
        .put('landing/dangling', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)

      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      const versions = app.get<Model<DocumentVersionDocument>>(
        getModelToken(DocumentVersionSchemaClass.name),
      )
      const row = await documents
        .findOne({
          projectId: new Types.ObjectId(fx.projectId),
          envId: new Types.ObjectId(fx.envId),
          key: 'landing/dangling',
          locale: 'en-US',
        })
        .exec()
      // The pointer stays; the version it names does not. Only a half-failed
      // write produces this, and publishing it used to answer 200 with a null
      // version — which reads as a successful publish of an empty page.
      await versions.deleteOne({ _id: row!.currentVersionId })

      const res = await fx.api.publish([{ key: 'landing/dangling' }]).expect(500)
      expect(res.body).toEqual({ error: 'internal', message: 'Something went wrong.' })
    })

    it('reports every missing document at once', async () => {
      const res = await fx.api
        .publish([{ key: 'landing/nope' }, { key: 'landing/also-nope' }])
        .expect(422)
      expect(Object.keys(res.body.fields).sort()).toEqual(['landing/also-nope', 'landing/nope'])
    })

    it('refuses an empty batch, an oversized one and an unusable key', async () => {
      await fx.api.publish([]).expect(422)
      await fx.api
        .publish(Array.from({ length: 201 }, (_, n) => ({ key: `landing/p${n}` })))
        .expect(422)
      const bad = await fx.api.publish([{ key: '../etc/passwd' }]).expect(422)
      expect(bad.body.fields.key).toBeDefined()
    })

    it('refuses a locale the project does not have', async () => {
      const res = await fx.api.publish([{ key: 'landing/hero', locale: 'fr-FR' }]).expect(422)
      expect(res.body.fields.locale).toMatch(/fr-FR/)
    })

    it('publishes the default locale when none is named', async () => {
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: { de: true } }).expect(200)
      await fx.api.publish([{ key: 'landing/hero' }]).expect(200)
      expect(await fx.liveAt('landing/hero', null)).toMatchObject({ content: { v: 1 } })
      expect(await fx.liveAt('landing/hero', null, 'de-DE')).toBeNull()
    })
  })

  /**
   * A publish asks the same question a save does, against what is live: a
   * translation is served merged over the default locale's *published* body
   * (§4.9), so that is what its schema has to accept.
   */
  describe('a translation published over its default locale', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            required: ['title'],
            properties: { title: { type: 'string' } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      await fx.api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)
      // `en-US` holds a draft with `title` and has never been published; `de-DE` is
      // empty and inherits it.
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
      await fx.api.put('landing/hero', 'de-DE', { type: 'json', content: {} }).expect(200)
    })

    it('refuses a translation whose default locale has not published the field it inherits', async () => {
      // Merged against the draft it is fine; merged against what is live it has
      // no `title` at all, which is what a reader would get.
      const res = await fx.api.publish([{ key: 'landing/hero', locale: 'de-DE' }]).expect(422)
      expect(res.body.fields['documents.0.content.title']).toBe(
        'Inherited from en-US: Missing `title`.',
      )
      expect(await fx.liveAt('landing/hero', null, 'de-DE')).toBeNull()
    })

    it('does not attribute a failure to a default locale that is not there', async () => {
      await fx.api
        .put('landing/orphan', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
      await fx.api.put('landing/orphan', 'de-DE', { type: 'json', content: {} }).expect(200)
      // The English page is removed out from under the translation, so there
      // is no `en-US` row to inherit from and nobody to send the author to: the
      // failure is the translation's own, and saying "inherited from en-US" would
      // name a document this environment does not have.
      await fx.api.del('landing/orphan', 'en-US').expect(204)

      const res = await fx.api.publish([{ key: 'landing/orphan', locale: 'de-DE' }]).expect(422)
      expect(res.body.fields['documents.0.content.title']).toBe('Missing `title`.')
    })

    it('answers the 500 for a dangling pointer before any 422 about its body', async () => {
      await fx.api
        .put('landing/corrupt', 'en-US', { type: 'json', content: { title: 'Hello' } })
        .expect(200)
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      const versions = app.get<Model<DocumentVersionDocument>>(
        getModelToken(DocumentVersionSchemaClass.name),
      )
      const row = await documents
        .findOne({
          projectId: new Types.ObjectId(fx.projectId),
          envId: new Types.ObjectId(fx.envId),
          key: 'landing/corrupt',
          locale: 'en-US',
        })
        .exec()
      await versions.deleteOne({ _id: row!.currentVersionId })

      // The document is bound to a schema, so the body would be validated
      // before the publish decided anything — and a body that is not there
      // validates as `undefined`, which collects a 422 about a field nobody
      // can supply. Corruption has one answer, and it is this one.
      const res = await fx.api.publish([{ key: 'landing/corrupt', locale: 'en-US' }]).expect(500)
      expect(res.body).toEqual({ error: 'internal', message: 'Something went wrong.' })
    })

    it('accepts the pair published together', async () => {
      await fx.api
        .publish([
          { key: 'landing/hero', locale: 'en-US' },
          { key: 'landing/hero', locale: 'de-DE' },
        ])
        .expect(200)
      expect(await fx.liveAt('landing/hero', null, 'de-DE')).toMatchObject({ content: {} })
    })

    it('accepts a translation once the default locale is live', async () => {
      await fx.api
        .put('landing/second', 'en-US', { type: 'json', content: { title: 'Two' } })
        .expect(200)
      await fx.api.put('landing/second', 'de-DE', { type: 'json', content: {} }).expect(200)
      await fx.api.publish([{ key: 'landing/second', locale: 'en-US' }]).expect(200)
      await fx.api.publish([{ key: 'landing/second', locale: 'de-DE' }]).expect(200)
    })
  })

  describe('the publish.changed event', () => {
    let fx: Fixture
    let seen: PublishChangedEvent[]
    let listener: (event: PublishChangedEvent) => void

    beforeAll(async () => {
      fx = await fixture()
      seen = []
      listener = (event) => seen.push(event)
      app.get(EventEmitter2).on(PUBLISH_CHANGED, listener)
    })
    afterAll(() => {
      app.get(EventEmitter2).off(PUBLISH_CHANGED, listener)
    })

    it('fires once per document a publish actually changed', async () => {
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)

      expect(seen).toEqual([
        {
          projectId: fx.projectId,
          envId: fx.envId,
          key: 'landing/hero',
          locale: 'en-US',
        },
      ])
    })

    it('does not fire for a no-op', async () => {
      seen.length = 0
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(seen).toEqual([])
    })

    it('fires for an unpublish', async () => {
      seen.length = 0
      await fx.api.unpublish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      expect(seen).toEqual([
        { projectId: fx.projectId, envId: fx.envId, key: 'landing/hero', locale: 'en-US' },
      ])
    })

    it('stays silent when the batch is rejected', async () => {
      seen.length = 0
      await fx.api.publish([{ key: 'landing/hero' }, { key: 'landing/missing' }]).expect(422)
      expect(seen).toEqual([])
    })

    it('stays silent when a later document aborts what an earlier one changed', async () => {
      seen.length = 0
      await fx.api.put('landing/other', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await seedEmptyDocument(fx, 'landing/empty')

      // The first document is published inside the transaction, and the second
      // aborts it: an event announced mid-transaction would have gone out for a
      // change the database then threw away.
      await fx.api.publish([{ key: 'landing/other' }, { key: 'landing/empty' }]).expect(422)
      expect(seen).toEqual([])
      expect(await fx.liveAt('landing/other', null)).toBeNull()
    })

    it('is awaited, so what the response promises has already reached every subscriber', async () => {
      seen.length = 0
      const arrived: string[] = []
      const slow = async (event: PublishChangedEvent) => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        arrived.push(event.key)
      }
      app.get(EventEmitter2).on(PUBLISH_CHANGED, slow)
      try {
        await fx.api.put('landing/slow', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
        await fx.api.publish([{ key: 'landing/slow', locale: 'en-US' }]).expect(200)
        // No polling: the publish does not answer until the subscribers have.
        expect(arrived).toEqual(['landing/slow'])
      } finally {
        app.get(EventEmitter2).off(PUBLISH_CHANGED, slow)
      }
    })

    it('still publishes when a subscriber throws', async () => {
      const failing = app.get(FailingListener)
      failing.failing = true
      try {
        await fx.api
          .put('landing/fragile', 'en-US', { type: 'json', content: { v: 1 } })
          .expect(200)
        // The transaction is already committed by the time the event goes out,
        // so a broken subscriber must not be able to turn a publish that
        // happened into a 500 that says it did not.
        await fx.api.publish([{ key: 'landing/fragile', locale: 'en-US' }]).expect(200)
        expect(await fx.liveAt('landing/fragile', null)).toMatchObject({ content: { v: 1 } })
      } finally {
        failing.failing = false
      }
    })
  })

  describe('authorisation', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    })

    it('requires the content:publish scope', async () => {
      const readOnly = await fx.key('content:read')
      const refused = await fx
        .as(readOnly)
        .publish([{ key: 'landing/hero' }])
        .expect(403)
      expect(refused.body.message).toMatch(/content:/)

      const writeOnly = await fx.key('content:read', 'content:write')
      const alsoRefused = await fx
        .as(writeOnly)
        .publish([{ key: 'landing/hero' }])
        .expect(403)
      expect(alsoRefused.body.message).toMatch(/content:publish/)
      await fx
        .as(writeOnly)
        .unpublish([{ key: 'landing/hero' }])
        .expect(403)
    })

    it('lets a key holding it publish', async () => {
      const publisher = await fx.key('content:read', 'content:write', 'content:publish')
      await fx
        .as(publisher)
        .publish([{ key: 'landing/hero' }])
        .expect(200)
      await fx
        .as(publisher)
        .unpublish([{ key: 'landing/hero' }])
        .expect(200)
    })

    it('lets a key that may only publish do exactly that', async () => {
      // The narrowest key a release pipeline can be given: it may promote what
      // is already there and cannot change a byte of it.
      const publishOnly = await fx.key('content:publish')
      await fx
        .as(publishOnly)
        .publish([{ key: 'landing/hero' }])
        .expect(200)
      await fx
        .as(publishOnly)
        .unpublish([{ key: 'landing/hero' }])
        .expect(200)
      await fx
        .as(publishOnly)
        .put('landing/hero', 'en-US', { type: 'json', content: { v: 2 } })
        .expect(403)
    })

    it('refuses a viewer and admits an editor', async () => {
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/members`)
        .set('Cookie', fx.cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      const refused = await docs(app, viewer.cookie, fx.slug, 'prod')
        .publish([{ key: 'landing/hero' }])
        .expect(403)
      expect(refused.body.message).toMatch(/editor|content:publish/)

      const editor = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/members`)
        .set('Cookie', fx.cookie)
        .send({ email: editor.user.email, role: 'editor' })
        .expect(201)
      await docs(app, editor.cookie, fx.slug, 'prod')
        .publish([{ key: 'landing/hero' }])
        .expect(200)
    })

    it('refuses a stranger and an unauthenticated caller alike', async () => {
      const stranger = await registerAndLogin(app)
      await docs(app, stranger.cookie, fx.slug, 'prod')
        .publish([{ key: 'landing/hero' }])
        .expect(404)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${fx.slug}/envs/prod/publish`)
        .send({ documents: [{ key: 'landing/hero' }] })
        .expect(401)
    })

    it('answers 404 for an environment the project does not have', async () => {
      await docs(app, fx.cookie, fx.slug, 'nope')
        .publish([{ key: 'landing/hero' }])
        .expect(404)
    })
  })

  describe('sync source', () => {
    let fx: Fixture
    let cli: string
    beforeAll(async () => {
      fx = await fixture()
      cli = await fx.key('content:read', 'content:write', 'content:publish')
      await fx.api
        .put('blog/_index', 'en-US', { type: 'json', content: { syncSource: 'dashboard' } })
        .expect(200)
      await fx.api.put('blog/post', 'en-US', { type: 'md', content: '# hi' }).expect(200)
      await fx.api
        .put('repo/_index', 'en-US', { type: 'json', content: { syncSource: 'cli' } })
        .expect(200)
      await fx.as(cli).put('repo/page', 'en-US', { type: 'md', content: '# hi' }).expect(200)
    })

    it('refuses a cli key publishing into a dashboard-only folder', async () => {
      const res = await fx
        .as(cli)
        .publish([{ key: 'blog/post' }])
        .expect(403)
      expect(res.body.message).toMatch(/dashboard/i)
      await fx.api.publish([{ key: 'blog/post' }]).expect(200)
    })

    it('refuses a signed-in person publishing into a cli-only folder', async () => {
      const res = await fx.api.publish([{ key: 'repo/page' }]).expect(403)
      expect(res.body.message).toMatch(/cli/i)
      await fx
        .as(cli)
        .publish([{ key: 'repo/page' }])
        .expect(200)
    })

    it('applies to unpublishing as well', async () => {
      await fx
        .as(cli)
        .unpublish([{ key: 'blog/post' }])
        .expect(403)
      await fx.api.unpublish([{ key: 'repo/page' }]).expect(403)
    })

    it('refuses the whole batch when one document is out of bounds', async () => {
      const res = await fx.api.publish([{ key: 'blog/post' }, { key: 'repo/page' }]).expect(403)
      expect(res.body.message).toMatch(/cli/i)
      expect(await fx.liveAt('repo/page', null)).toMatchObject({ content: '# hi' })
    })
  })

  describe('publishing the version that was reviewed', () => {
    let fx: Fixture

    beforeAll(async () => {
      fx = await fixture()
    })

    it('publishes when the named version is still the current draft', async () => {
      await fx.api.put('review/one', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      const res = await fx.api.publish([{ key: 'review/one', version: 1 }]).expect(200)
      expect(res.body.results[0]).toMatchObject({ version: 1, status: 'published' })
    })

    it('refuses when the draft moved on, naming both versions, and writes nothing', async () => {
      await fx.api.put('review/moved', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('review/moved', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)

      const res = await fx.api.publish([{ key: 'review/moved', version: 1 }]).expect(409)
      expect(res.body).toEqual({
        error: 'conflict',
        message:
          'Version 1 of "review/moved" (en-US) is no longer the current draft; it is version 2 ' +
          'now. Refresh the summary and publish again.',
      })

      const doc = await fx.api.get('review/moved', 'en-US').expect(200)
      expect(doc.body.publishedVersion).toBeNull()
    })

    it('refuses a batch whole when one entry is stale', async () => {
      await fx.api.put('review/fresh', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('review/stale', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('review/stale', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)

      const res = await fx.api
        .publish([
          { key: 'review/fresh', version: 1 },
          { key: 'review/stale', version: 1 },
        ])
        .expect(409)
      expect(res.body.message).toContain('"review/stale"')
      expect(res.body.message).not.toContain('"review/fresh"')

      // One transaction: the entry that was fine is not live either.
      expect(
        (await fx.api.get('review/fresh', 'en-US').expect(200)).body.publishedVersion,
      ).toBeNull()
      expect(
        (await fx.api.get('review/stale', 'en-US').expect(200)).body.publishedVersion,
      ).toBeNull()
    })

    it('publishes whatever is current when no version is named, as before', async () => {
      await fx.api.put('review/quiet', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.put('review/quiet', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
      const res = await fx.api.publish([{ key: 'review/quiet' }]).expect(200)
      expect(res.body.results[0]).toMatchObject({ version: 2, status: 'published' })
    })

    it('refuses a version that is not a positive integer', async () => {
      const res = await fx.api.publish([{ key: 'review/quiet', version: 0 }]).expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.version': 'Name a version this API gave you.',
      })
    })

    it('takes no version on the way down: unpublish has no such field', async () => {
      await fx.api.put('review/down', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api.publish([{ key: 'review/down' }]).expect(200)
      await fx.api.put('review/down', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)

      // A stale version alongside the key changes nothing: unpublishing is not
      // about a version, so there is no precondition to lose.
      await fx.api.unpublish([{ key: 'review/down', version: 1 }]).expect(200)
      expect(
        (await fx.api.get('review/down', 'en-US').expect(200)).body.publishedVersion,
      ).toBeNull()
    })
  })

  describe('what a publish records about references', () => {
    let fx: Fixture

    beforeAll(async () => {
      fx = await fixture()
    })

    /** The stored row, which is where `publishedRefs` lives — no route serves it. */
    async function rowOf(key: string, locale: string): Promise<DocumentDocument> {
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      const row = await documents.findOne({ envId: new Types.ObjectId(fx.envId), key, locale })
      if (!row) throw new Error(`no row for ${key}@${locale}`)
      return row
    }

    it('copies the row’s refs into publishedRefs when the version goes live, and clears them on unpublish', async () => {
      await fx.api.put('components/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.api
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { title: 'Home', hero: { $ref: 'components/hero' } },
        })
        .expect(200)
      await fx.api.publish([{ key: 'pages/home' }]).expect(200)
      expect((await rowOf('pages/home', 'en-US')).publishedRefs).toEqual(['components/hero'])

      // The draft moves on; what is live has not.
      await fx.api
        .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' } })
        .expect(200)
      const moved = await rowOf('pages/home', 'en-US')
      expect(moved.refs).toEqual([])
      expect(moved.publishedRefs).toEqual(['components/hero'])

      await fx.api.unpublish([{ key: 'pages/home' }]).expect(200)
      expect((await rowOf('pages/home', 'en-US')).publishedRefs).toEqual([])
    })
  })

  describe('a template field', () => {
    /** `greeting`, with `text` either plain or a template taking `name`. */
    const greeting = (text: Record<string, unknown>) => ({
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: { text },
    })

    it('refuses to publish text saved before the field became a template', async () => {
      const fx = await fixture(['en-US', 'uk-UA'])
      await fx.api
        .put('_schemas/greeting', 'en-US', {
          type: 'json',
          content: greeting({ type: 'string' }),
        })
        .expect(200)
      await fx.api.publish([{ key: '_schemas/greeting' }]).expect(200)
      await fx.api
        .put('notes/hello', 'en-US', { type: 'json', schema: 'greeting', content: { text: 'Hi' } })
        .expect(200)

      await fx.api
        .put('_schemas/greeting', 'en-US', {
          type: 'json',
          content: greeting({
            type: 'string',
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          }),
        })
        .expect(200)
      await fx.api.publish([{ key: '_schemas/greeting' }]).expect(200)

      const res = await fx.api.publish([{ key: 'notes/hello', locale: 'en-US' }]).expect(422)
      expect(res.body.fields['documents.0.content.text']).toBe(
        'Use exactly these placeholders: {{ name }}.',
      )
      expect(await fx.liveAt('notes/hello', null)).toBeNull()
    })
  })
})
