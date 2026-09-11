import type { INestApplication } from '@nestjs/common'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  sync,
  type DeliveryClient,
  type DocumentsClient,
  type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A small, valid object schema. Most of the bodies below are this one with a
 * single thing wrong, so the assertion is about that thing and nothing else.
 */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string', minLength: 1 }, cta: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** One test's project, so no test can see another's schemas. */
type Fixture = {
  api: DocumentsClient
  cli: SyncClient
  d: DeliveryClient
}

describe('schema documents', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner, project, `main` environment and delivery key. */
  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: 'en', locales: ['en', 'de'] })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'main',
    })
    return {
      api: docs(app, cookie, project.slug, 'main'),
      cli: sync(app, cookie, project.slug, 'main'),
      d: delivery(app, project.slug, 'main', basicAuth(key.keyId, key.secret)),
    }
  }

  it('stores a JSON Schema under _schemas/<name> in the default locale', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    expect(res.body).toMatchObject({ key: '_schemas/hero', type: 'json', version: 1 })
  })

  it('refuses a schema in a non-default locale', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/hero', 'de', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ locale: 'A schema exists only in the default locale.' })
  })

  it('refuses a nested schema key and a non-json type', async () => {
    const { api } = await fixture()
    let res = await api.put('_schemas/a/b', 'en', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({
      key: 'A schema lives directly under _schemas/, one segment deep.',
    })
    res = await api.put('_schemas/prose', 'en', { type: 'md', content: '# no' }).expect(422)
    expect(res.body.fields).toEqual({ type: 'A schema is a json document.' })
  })

  it('refuses a schema that is not an object schema, names the path', async () => {
    const { api } = await fixture()
    let res = await api
      .put('_schemas/bad', 'en', { type: 'json', content: { type: 'string' } })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.type': 'The root of a schema must be an object.' })

    res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'nope' } } },
      })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.x.type'])
  })

  it('refuses remote $ref, long or invalid patterns, and oversized schemas', async () => {
    const { api } = await fixture()
    let res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: { ...HERO, properties: { x: { $ref: 'https://example.com/x.json' } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.$ref': 'Reference another schema by name, such as "cta".',
    })

    res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'string', pattern: '(' } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.pattern': 'This pattern does not compile.',
    })

    res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'string', pattern: 'a'.repeat(257) } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.pattern': 'Use at most 256 characters in a pattern.',
    })

    const big = { ...HERO, description: 'x'.repeat(65 * 1024) }
    res = await api.put('_schemas/bad', 'en', { type: 'json', content: big }).expect(422)
    expect(res.body.fields).toEqual({ content: 'A schema is at most 64 KB.' })
  })

  it('accepts a bare-name $ref and the x-quillet keyword; refuses unknown x-quillet shapes', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/cta', 'en', {
        type: 'json',
        content: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] },
      })
      .expect(200)

    await api
      .put('_schemas/page', 'en', {
        type: 'json',
        content: {
          type: 'object',
          properties: {
            hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
            cta: { $ref: 'cta' },
            body: { type: 'string', 'x-quillet': { widget: 'markdown' } },
          },
        },
      })
      .expect(200)

    const res = await api
      .put('_schemas/page', 'en', {
        type: 'json',
        content: {
          type: 'object',
          properties: { hero: { type: 'string', 'x-quillet': { ref: 'hero' } } },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.hero.x-quillet': 'A reference property must have type "object".',
    })
  })

  it('refuses an x-quillet the keyword has never heard of', async () => {
    const { api } = await fixture()
    const res = await api
      .put('_schemas/page', 'en', {
        type: 'json',
        content: {
          type: 'object',
          properties: { body: { type: 'string', 'x-quillet': { widget: 'wysiwyg' } } },
        },
      })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.body.x-quillet.widget'])
  })

  it('accepts the 2020-12 dialect and refuses any other, rather than throwing', async () => {
    const { api, cli } = await fixture()
    await api
      .put('_schemas/hero', 'en', {
        type: 'json',
        content: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...HERO },
      })
      .expect(200)

    const res = await api
      .put('_schemas/old', 'en', {
        type: 'json',
        content: { $schema: 'http://json-schema.org/draft-07/schema#', ...HERO },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.$schema':
        'Use JSON Schema 2020-12: leave $schema out or set it to https://json-schema.org/draft/2020-12/schema.',
    })

    // The same entry through the CLI: one bad schema is that entry's 422, not a
    // 500 that takes the whole push with it.
    const bulk = await cli
      .bulk({
        scope: [{ prefix: '' }],
        documents: [
          {
            key: '_schemas/old',
            locale: 'en',
            type: 'json',
            content: { $schema: 'http://json-schema.org/draft-07/schema#', ...HERO },
          },
        ],
      })
      .expect(422)
    expect(bulk.body.fields).toEqual({
      'documents.0.content.$schema':
        'Use JSON Schema 2020-12: leave $schema out or set it to https://json-schema.org/draft/2020-12/schema.',
    })
  })

  it('checks a subschema whose property name happens to be a keyword', async () => {
    const { api } = await fixture()
    let res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: {
          type: 'object',
          properties: { enum: { type: 'string', pattern: 'a'.repeat(300) } },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.enum.pattern': 'Use at most 256 characters in a pattern.',
    })

    res = await api
      .put('_schemas/bad', 'en', {
        type: 'json',
        content: {
          type: 'object',
          properties: { const: { $ref: 'https://example.com/x.json' } },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.const.$ref': 'Reference another schema by name, such as "cta".',
    })
  })

  it('reads a property called x-quillet as a property, not as the keyword', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/page', 'en', {
        type: 'json',
        content: { type: 'object', properties: { 'x-quillet': { type: 'string' } } },
      })
      .expect(200)
  })

  it('refuses a name whose type name collides with another schema', async () => {
    const { api } = await fixture()
    await api.put('_schemas/faq-item', 'en', { type: 'json', content: HERO }).expect(200)
    const res = await api.put('_schemas/faqitem', 'en', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({
      key: '"faqitem" and "faq-item" would generate the same type name FaqItem.',
    })
  })

  it('lists, scopes and serves the reserved folder as a folder path', async () => {
    const { api, cli, d } = await fixture()
    await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)

    // The management listing: the folder is a folder like any other here.
    const listed = await api.list({ prefix: '_schemas/' }).expect(200)
    expect(listed.body.items.map((item: { key: string }) => item.key)).toEqual(['_schemas/hero'])

    // A working copy that manages only the schemas names it as its scope.
    const diff = await cli
      .diff({
        scope: [{ prefix: '_schemas/' }],
        documents: [{ key: '_schemas/hero', locale: 'en', hash: 'stale' }],
      })
      .expect(200)
    expect(diff.body.results).toHaveLength(1)

    const pushed = await cli
      .bulk({
        scope: [{ prefix: '_schemas/' }],
        documents: [{ key: '_schemas/cta', locale: 'en', type: 'json', content: HERO }],
      })
      .expect(200)
    expect(pushed.body.results).toHaveLength(1)

    // Delivery accepts the prefix and answers with nothing, rather than 422ing
    // on a folder path it refuses to parse.
    const served = await d.list({ prefix: '_schemas/', depth: 3 }).expect(200)
    expect(served.body.items).toEqual([])
    expect(served.body.folders).toEqual([])
  })

  it.each(['ref', 'schemas'])('refuses the reserved name %s', async (name) => {
    const { api } = await fixture()
    const res = await api.put(`_schemas/${name}`, 'en', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ key: `"${name}" is reserved for the generated types.` })
  })

  it('keeps the folder itself writable, so _schemas/ can carry a title', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/_index', 'en', { type: 'json', content: { title: 'Schemas', order: 9 } })
      .expect(200)
  })

  it('names the effective schema on a delivery listing item', async () => {
    const { api, d } = await fixture()
    await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    await api
      .put('landing/_index', 'en', { type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)
    await api.put('landing/a', 'en', { type: 'json', content: { title: 'A' } }).expect(200)
    await api
      .put('landing/b', 'en', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)
    await api.put('blog/c', 'en', { type: 'md', content: '# C' }).expect(200)
    await api
      .publish([
        { key: 'landing/_index', locale: 'en' },
        { key: 'landing/a', locale: 'en' },
        { key: 'landing/b', locale: 'en' },
        { key: 'blog/c', locale: 'en' },
      ])
      .expect(200)

    // A different depth each time, so no probe can be answered out of the
    // listing cache the previous one filled — every one of them has to reach
    // the query this test is about. All three include `landing/a`.
    const schemasAt = async (depth: number) => {
      const list = await d.list({ depth }).expect(200)
      return new Map(
        (list.body.items as { key: string; schema: string | null }[]).map((item) => [
          item.key,
          item.schema,
        ]),
      )
    }

    // The folder's default, the document's own, and none at all.
    let byKey = await schemasAt(2)
    expect(byKey.get('landing/a')).toBe('hero')
    expect(byKey.get('landing/b')).toBe('hero')
    expect(byKey.get('blog/c')).toBeNull()

    // Saved but not published, so delivery must not see it yet: folder metadata
    // is published content like anything else on this surface.
    await api.put('_schemas/promo', 'en', { type: 'json', content: HERO }).expect(200)
    await api
      .put('landing/_index', 'en', { type: 'json', content: { defaultSchema: 'promo' } })
      .expect(200)
    byKey = await schemasAt(3)
    expect(byKey.get('landing/a')).toBe('hero')

    await api.publish([{ key: 'landing/_index', locale: 'en' }]).expect(200)
    byKey = await schemasAt(4)
    expect(byKey.get('landing/a')).toBe('promo')
  })

  it('is hidden from delivery', async () => {
    const { api, d } = await fixture()
    await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    await api.put('landing/hero', 'en', { type: 'json', content: { title: 'Hi' } }).expect(200)
    await api
      .publish([
        { key: '_schemas/hero', locale: 'en' },
        { key: 'landing/hero', locale: 'en' },
      ])
      .expect(200)

    await d.content('_schemas/hero', { locale: 'en' }).expect(404)

    // Deep enough to reach `_schemas/hero`, so the filter is what hides it
    // rather than the default one-level listing.
    const list = await d.list({ depth: 3 }).expect(200)
    expect(list.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])
    expect(list.body.folders.map((folder: { path: string }) => folder.path)).toEqual(['landing/'])
  })
})
