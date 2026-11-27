import type { INestApplication } from '@nestjs/common'
import {
  BAD_FIELD_NAME,
  BAD_LAKE_KEY,
  LAKE_DEFAULT_LOCALE_ONLY,
  LAKE_FIELD_IS_REFERENCE,
  LAKE_HAS_NO_SCHEMA,
  LAKE_IS_JSON,
  TOO_MANY_LAKE_FIELDS,
  lakeCannotHold,
} from '../src/documents/lake-rules'
import { RESERVED_REFERENCE } from '../src/schemas/references'
import {
  createProject,
  docs,
  registerAndLogin,
  sync,
  type DocumentsClient,
  type PutDocumentBody,
  type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** A component a folder can default to, so the default has something to bind. */
const HERO = {
  type: 'object',
  properties: { headline: { type: 'string' } },
  required: ['headline'],
  additionalProperties: false,
}

/** A lake of `count` fields, each pointing at a copy of its own. */
function lakeOf(count: number): Record<string, { $ref: string }> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, { $ref: `c/k${i}` }]))
}

describe('data lakes, end to end', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  describe('writing a data lake', () => {
    let api: DocumentsClient
    let pushing: SyncClient

    // One project for the whole block: the tests read as one author's session,
    // and the listing below counts on being the first write under `_lakes/`.
    beforeAll(async () => {
      const { cookie } = await registerAndLogin(app)
      const project = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US', 'uk-UA', 'de-DE'],
      })
      api = docs(app, cookie, project.slug, 'prod')
      pushing = sync(app, cookie, project.slug, 'prod')
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      await api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)
    })

    it('saves the design’s lake, holding a copy that does not exist yet', async () => {
      await api
        .put('_lakes/checkout-errors', 'en-US', {
          type: 'json',
          title: 'Checkout errors',
          content: {
            done: { $ref: 'common/done' },
            cardDeclined: { $ref: 'errors/card-declined' },
            expired: { $ref: 'errors/expired' },
          },
        })
        .expect(200)
      const listed = await api.list({ prefix: '_lakes/' }).expect(200)
      expect(listed.body.items.map((i: { key: string }) => i.key)).toEqual([
        '_lakes/checkout-errors',
      ])
    })

    it.each<[string, string, PutDocumentBody, Record<string, string>]>([
      ['_lakes/a/b', 'en-US', { type: 'json', content: {} }, { key: BAD_LAKE_KEY }],
      ['_lakes/x', 'en-US', { type: 'text', content: 'x' }, { type: LAKE_IS_JSON }],
      ['_lakes/x', 'uk-UA', { type: 'json', content: {} }, { locale: LAKE_DEFAULT_LOCALE_ONLY }],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: {}, schema: 'hero' },
        { schema: LAKE_HAS_NO_SCHEMA },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { done: 'Done' } },
        { 'content.done': LAKE_FIELD_IS_REFERENCE },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { 'card-declined': { $ref: 'a/b' } } },
        { 'content.card-declined': BAD_FIELD_NAME },
      ],
      [
        '_lakes/x',
        'en-US',
        { type: 'json', content: { s: { $ref: '_schemas/hero' } } },
        { 'content.s': lakeCannotHold('_schemas/hero') },
      ],
    ])('refuses %s in %s with a 422 naming the field', async (key, locale, body, fields) => {
      const res = await api.put(key, locale, body).expect(422)
      expect(res.body.fields).toEqual(fields)
    })

    it('refuses the 1001st field and accepts the 1000th', async () => {
      const refused = await api
        .put('_lakes/wide', 'en-US', { type: 'json', content: lakeOf(1001) })
        .expect(422)
      expect(refused.body.fields).toEqual({ content: TOO_MANY_LAKE_FIELDS })
      await api.put('_lakes/wide', 'en-US', { type: 'json', content: lakeOf(1000) }).expect(200)
    })

    it('applies the same rules to every entry of a push', async () => {
      const res = await pushing
        .bulk({ documents: [{ key: '_lakes/x', type: 'json', content: { done: 'Done' } }] })
        .expect(422)
      expect(res.body.fields).toEqual({ 'documents.0.content.done': LAKE_FIELD_IS_REFERENCE })
    })

    it('ignores a root defaultSchema: a folder default is inert under _lakes/', async () => {
      await api
        .put('_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      try {
        const saved = await api
          .put('_lakes/buttons', 'en-US', {
            type: 'json',
            content: { ok: { $ref: 'common/done' } },
          })
          .expect(200)
        expect(saved.body.effectiveSchema).toBeNull()
      } finally {
        // Every later test writes outside `_lakes/`, where this default binds.
        await api.del('_index', 'en-US').expect(204)
      }
    })

    it('refuses a document that references a lake', async () => {
      const res = await api
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { l: { $ref: '_lakes/checkout-errors' } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.l': RESERVED_REFERENCE })
    })

    // The CLI's pull asks for every folder's `_index` in every locale, and
    // reads a 404 as "none": a 422 here would stop a pull of `_lakes/`.
    it('answers 404 for the folder’s own _index, in every locale', async () => {
      await api.get('_lakes/_index', 'en-US').expect(404)
      await api.get('_lakes/_index', 'uk-UA').expect(404)
    })
  })
})
