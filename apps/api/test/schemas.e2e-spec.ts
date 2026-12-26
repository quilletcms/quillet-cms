import type { INestApplication } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { SCHEMA_CHANGED } from '../src/schemas/schemas.events'
import { COMPILED_TTL_MS, SchemasService } from '../src/schemas/schemas.service'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  seedDocument,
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
  /** For the routes there is no client for yet, and for seeding past the API. */
  cookie: string[]
  slug: string
  projectId: string
  envId: string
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

  /** A fresh owner, project, default environment and delivery key. */
  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    return {
      api: docs(app, cookie, project.slug, 'prod'),
      cli: sync(app, cookie, project.slug, 'prod'),
      d: delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret)),
      cookie,
      slug: project.slug,
      projectId: project.id,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
    }
  }

  /** A project whose `landing/` folder binds every json document to `hero`. */
  async function bound(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await it.api
      .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)
    return it
  }

  it('stores a JSON Schema under _schemas/<name> in the default locale', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    expect(res.body).toMatchObject({ key: '_schemas/hero', type: 'json', version: 1 })
  })

  it('refuses a schema in a non-default locale', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/hero', 'de-DE', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ locale: 'A schema exists only in the default locale.' })
  })

  it('refuses a nested schema key and a non-json type', async () => {
    const { api } = await fixture()
    let res = await api.put('_schemas/a/b', 'en-US', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({
      key: 'A schema lives directly under _schemas/, one segment deep.',
    })
    res = await api.put('_schemas/prose', 'en-US', { type: 'md', content: '# no' }).expect(422)
    expect(res.body.fields).toEqual({ type: 'A schema is a json document.' })
  })

  it('refuses a schema that is not an object schema, names the path', async () => {
    const { api } = await fixture()
    let res = await api
      .put('_schemas/bad', 'en-US', { type: 'json', content: { type: 'string' } })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.type': 'The root of a schema must be an object.' })

    res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'nope' } } },
      })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.x.type'])
  })

  it('refuses remote $ref, long or invalid patterns, and oversized schemas', async () => {
    const { api } = await fixture()
    let res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: { ...HERO, properties: { x: { $ref: 'https://example.com/x.json' } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.$ref': 'Reference another schema by name, such as "cta".',
    })

    res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'string', pattern: '(' } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.pattern': 'This pattern does not compile.',
    })

    res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'string', pattern: 'a'.repeat(257) } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.properties.x.pattern': 'Use at most 256 characters in a pattern.',
    })

    const big = { ...HERO, description: 'x'.repeat(65 * 1024) }
    res = await api.put('_schemas/bad', 'en-US', { type: 'json', content: big }).expect(422)
    expect(res.body.fields).toEqual({ content: 'A schema is at most 64 KB.' })
  })

  it('refuses an $id anywhere in a schema, root included', async () => {
    const { api } = await fixture()
    const message = 'Do not set $id; Quillet names schemas by their key.'

    let res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: { ...HERO, properties: { x: { type: 'object', $id: 'cta' } } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.properties.x.$id': message })

    // The root is refused for the same reason rather than ignored as
    // redundant: a root `$id` is how one schema steals a name that is not its
    // own, and the 422 then lands on whichever *other* schema stops compiling.
    res = await api
      .put('_schemas/hero', 'en-US', { type: 'json', content: { ...HERO, $id: 'cta' } })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.$id': message })

    // Even one that only repeats the key: nothing legitimate is lost, and the
    // rule an author has to remember is one rule.
    await api
      .put('_schemas/hero', 'en-US', { type: 'json', content: { ...HERO, $id: 'hero' } })
      .expect(422)
  })

  it('compiles around a stored $id that collides with another schema', async () => {
    const { api, projectId, envId } = await fixture()
    await api
      .put('_schemas/cta', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { label: { type: 'string' } } },
      })
      .expect(200)
    // A schema stored before the root rule existed, announcing itself as `cta`
    // while pointing at the real one. In the ajv registry those are one name.
    await seedDocument(app, {
      projectId,
      envId,
      key: '_schemas/page',
      content: {
        $id: 'cta',
        type: 'object',
        properties: { cta: { $ref: 'cta' } },
      },
    })

    const res = await api
      .put('pages/a', 'en-US', { type: 'json', schema: 'page', content: { cta: { label: 'Go' } } })
      .expect(200)
    expect(res.body.version).toBe(1)
  })

  it('accepts a bare-name $ref and the x-quillet keyword; refuses unknown x-quillet shapes', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/cta', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] },
      })
      .expect(200)

    await api
      .put('_schemas/page', 'en-US', {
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
      .put('_schemas/page', 'en-US', {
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
      .put('_schemas/page', 'en-US', {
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
      .put('_schemas/hero', 'en-US', {
        type: 'json',
        content: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...HERO },
      })
      .expect(200)

    const res = await api
      .put('_schemas/old', 'en-US', {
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
            locale: 'en-US',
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
      .put('_schemas/bad', 'en-US', {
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
      .put('_schemas/bad', 'en-US', {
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
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { 'x-quillet': { type: 'string' } } },
      })
      .expect(200)
  })

  it('refuses a name whose type name collides with another schema', async () => {
    const { api } = await fixture()
    await api.put('_schemas/faq-item', 'en-US', { type: 'json', content: HERO }).expect(200)
    const res = await api
      .put('_schemas/faqitem', 'en-US', { type: 'json', content: HERO })
      .expect(422)
    expect(res.body.fields).toEqual({
      key: '"faqitem" and "faq-item" would generate the same type name FaqItem.',
    })
  })

  it('lists, scopes and serves the reserved folder as a folder path', async () => {
    const { api, cli, d } = await fixture()
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)

    // The management listing: the folder is a folder like any other here.
    const listed = await api.list({ prefix: '_schemas/' }).expect(200)
    expect(listed.body.items.map((item: { key: string }) => item.key)).toEqual(['_schemas/hero'])

    // A working copy that manages only the schemas names it as its scope.
    const diff = await cli
      .diff({
        scope: [{ prefix: '_schemas/' }],
        // Shaped like one of ours and equal to nothing: the compare route refuses
        // anything that is not 64 lowercase hex.
        documents: [{ key: '_schemas/hero', locale: 'en-US', hash: 'a'.repeat(64) }],
      })
      .expect(200)
    expect(diff.body.results).toHaveLength(1)

    const pushed = await cli
      .bulk({
        scope: [{ prefix: '_schemas/' }],
        documents: [{ key: '_schemas/cta', locale: 'en-US', type: 'json', content: HERO }],
      })
      .expect(200)
    expect(pushed.body.results).toHaveLength(1)

    // Delivery accepts the prefix and answers with nothing, rather than 422ing
    // on a folder path it refuses to parse.
    const served = await d.list({ prefix: '_schemas/', depth: 3 }).expect(200)
    expect(served.body.items).toEqual([])
    expect(served.body.folders).toEqual([])
  })

  // `resolvedasset` generates the same identifier as `resolved-asset` and is
  // refused for it: the collision rule the generator applies to two authors'
  // names applies to its own (§8.4).
  it.each(['ref', 'schemas', 'link', 'asset', 'resolved-asset', 'resolvedasset'])(
    'refuses the reserved name %s',
    async (name) => {
      const { api } = await fixture()
      const res = await api
        .put(`_schemas/${name}`, 'en-US', { type: 'json', content: HERO })
        .expect(422)
      expect(res.body.fields).toEqual({ key: `"${name}" is reserved for the generated types.` })
    },
  )

  it('keeps the folder itself writable, so _schemas/ can carry a title', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/_index', 'en-US', { type: 'json', content: { title: 'Schemas', order: 9 } })
      .expect(200)
  })

  it('names the effective schema on a delivery listing item', async () => {
    const { api, cli, d } = await fixture()
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api
      .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)
    await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
    await api
      .put('landing/b', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)
    await api.put('blog/c', 'en-US', { type: 'md', content: '# C' }).expect(200)
    await api
      .publish([
        // The schema goes live in the same call as the pages bound to it: a
        // publish measures content against the schema it is about to serve.
        { key: '_schemas/hero', locale: 'en-US' },
        { key: 'landing/_index', locale: 'en-US' },
        { key: 'landing/a', locale: 'en-US' },
        { key: 'landing/b', locale: 'en-US' },
        { key: 'blog/c', locale: 'en-US' },
      ])
      .expect(200)

    // The same depth every time. A folder's settings are read from the draft,
    // so a save of one retires the environment's listings — and this asserts
    // that it does: two identical requests either side of a change must not
    // give the same answer.
    const schemas = async () => {
      const list = await d.list({ depth: 2 }).expect(200)
      return new Map(
        (list.body.items as { key: string; schema: string | null }[]).map((item) => [
          item.key,
          item.schema,
        ]),
      )
    }

    // The folder's default, the document's own, and none at all.
    let byKey = await schemas()
    expect(byKey.get('landing/a')).toBe('hero')
    expect(byKey.get('landing/b')).toBe('hero')
    expect(byKey.get('blog/c')).toBeNull()

    // Saved and not published: which schema is in force is read from the
    // current `_index` on every surface, so the listing reports the new one at
    // once. Nothing about it is draft *content* — `landing/a` still serves
    // exactly what was published.
    await api.put('_schemas/promo', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api
      .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'promo' } })
      .expect(200)
    byKey = await schemas()
    expect(byKey.get('landing/a')).toBe('promo')
    expect(byKey.get('landing/b')).toBe('hero')

    // And through the CLI, which writes the same `_index` by a different route:
    // a push that changed a folder's settings has to retire the listings too.
    await cli
      .bulk({
        scope: [{ prefix: '' }],
        documents: [
          {
            key: 'landing/_index',
            locale: 'en-US',
            type: 'json',
            content: { defaultSchema: 'hero' },
          },
        ],
      })
      .expect(200)
    byKey = await schemas()
    expect(byKey.get('landing/a')).toBe('hero')
  })

  it('is hidden from delivery', async () => {
    const { api, d } = await fixture()
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hi' } }).expect(200)
    await api
      .publish([
        { key: '_schemas/hero', locale: 'en-US' },
        { key: 'landing/hero', locale: 'en-US' },
      ])
      .expect(200)

    await d.content('_schemas/hero', { locale: 'en-US' }).expect(404)

    // Deep enough to reach `_schemas/hero`, so the filter is what hides it
    // rather than the default one-level listing.
    const list = await d.list({ depth: 3 }).expect(200)
    expect(list.body.items.map((item: { key: string }) => item.key)).toEqual(['landing/hero'])
    expect(list.body.folders.map((folder: { path: string }) => folder.path)).toEqual(['landing/'])
  })

  describe('validation', () => {
    it('refuses an invalid save with one message per path', async () => {
      const { api } = await bound()
      const res = await api
        .put('landing/a', 'en-US', { type: 'json', content: { cta: 5, extra: true } })
        .expect(422)
      expect(res.body).toMatchObject({
        error: 'validation_failed',
        message: 'Could not save the document.',
      })
      expect(res.body.fields).toEqual({
        'content.title': 'Missing `title`.',
        'content.cta': 'Must be a string.',
        'content.extra': 'Unknown field `extra`.',
      })
    })

    it('names a failing field by its dotted path, array indexes included', async () => {
      const { api } = await bound()
      await api
        .put('_schemas/faq', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              faq: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { answer: { type: 'string' } },
                  required: ['answer'],
                },
              },
            },
          },
        })
        .expect(200)

      const res = await api
        .put('faqs/a', 'en-US', {
          type: 'json',
          schema: 'faq',
          content: { faq: [{ answer: 'yes' }, { answer: 'no' }, { answer: 7 }] },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.faq.2.answer': 'Must be a string.' })
    })

    it('leaves an unbound document and a non-json one alone', async () => {
      const { api } = await bound()
      // No folder default here, and no `schema` of its own.
      await api.put('notes/a', 'en-US', { type: 'json', content: { anything: [1, 2] } }).expect(200)
      await api
        .put('landing/prose', 'en-US', { type: 'md', content: '# not an object' })
        .expect(200)
    })

    it('validates drafts against the schema draft, and publishes against the published one', async () => {
      const { api } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api
        .publish([
          { key: '_schemas/hero', locale: 'en-US' },
          { key: 'landing/a', locale: 'en-US' },
        ])
        .expect(200)

      // The draft of the schema gains a required field; what is live has not.
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            ...HERO,
            required: ['title', 'subtitle'],
            properties: { ...HERO.properties, subtitle: { type: 'string' } },
          },
        })
        .expect(200)

      let res = await api
        .put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.subtitle': 'Missing `subtitle`.' })
      await api
        .put('landing/a', 'en-US', { type: 'json', content: { title: 'A', subtitle: 'S' } })
        .expect(200)

      // Publishing measures against the *published* schema, which has never
      // heard of `subtitle` and forbids what it does not name.
      res = await api.publish([{ key: 'landing/a', locale: 'en-US' }]).expect(422)
      expect(res.body).toMatchObject({ message: 'Could not publish.' })
      expect(res.body.fields).toEqual({
        'documents.0.content.subtitle': 'Unknown field `subtitle`.',
      })

      // Publish the schema too and the same body goes live.
      await api
        .publish([
          { key: '_schemas/hero', locale: 'en-US' },
          { key: 'landing/a', locale: 'en-US' },
        ])
        .expect(200)
    })

    it('refuses publishing a document whose schema has no published version', async () => {
      const { api } = await bound()
      await api.put('_schemas/fresh', 'en-US', { type: 'json', content: HERO }).expect(200)
      await api
        .put('landing/f', 'en-US', { type: 'json', content: { title: 'F' }, schema: 'fresh' })
        .expect(200)

      const res = await api.publish([{ key: 'landing/f', locale: 'en-US' }]).expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.schema': 'Publish the schema "fresh" first.',
      })
    })

    it('refuses publishing a schema whose bare $ref is unpublished', async () => {
      const { api } = await bound()
      await api
        .put('_schemas/cta', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { label: { type: 'string' } } },
        })
        .expect(200)
      await api
        .put('_schemas/uses-cta', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { cta: { $ref: 'cta' } } },
        })
        .expect(200)

      const res = await api.publish([{ key: '_schemas/uses-cta', locale: 'en-US' }]).expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.content.properties.cta.$ref': 'Publish the schema "cta" first.',
      })

      // The two of them together is one decision, and it goes through.
      await api
        .publish([
          { key: '_schemas/cta', locale: 'en-US' },
          { key: '_schemas/uses-cta', locale: 'en-US' },
        ])
        .expect(200)
    })

    it('refuses a schema ajv will not compile, on the schema', async () => {
      const { api } = await bound()
      // An unknown keyword is a valid *document* by the meta-schema and will
      // not build under `strict`, so the compile is where the author meets it.
      const res = await api
        .put('_schemas/odd', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { x: { type: 'string', nope: 1 } } },
        })
        .expect(422)
      expect(res.body.fields.content).toMatch(/^This schema does not compile: /)
    })

    it('refuses a format nothing registers at the gate, on the property', async () => {
      const { api } = await bound()
      // This used to reach the compile and come back as "This schema does not
      // compile: unknown format" — ajv's words, on `content`, about a keyword
      // the author chose. The rule is the same six formats; the message now
      // lands on the property that named one outside them.
      const res = await api
        .put('_schemas/addr', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { ip: { type: 'string', format: 'ipv4' } } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.properties.ip.format': 'Choose one of: date-time, date, time, uri, email, uuid.',
      })
    })

    it('refuses a document bound to a schema that will not compile', async () => {
      const { api, projectId, envId } = await bound()
      // Past the write path on purpose: the API refuses to store this, so the
      // only way a referrer can meet one is data written before the rule was —
      // and §7 says that is a 422 on the referrer, never a 500.
      await seedDocument(app, {
        projectId,
        envId,
        key: '_schemas/broken',
        content: { type: 'object', properties: { ip: { type: 'string', format: 'ipv4' } } },
      })

      const res = await api
        .put('landing/b', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'broken' })
        .expect(422)
      expect(res.body.fields).toEqual({
        schema: 'The schema "broken" does not compile; fix it first.',
      })
    })

    it('refuses a folder default that names no schema, on the binding', async () => {
      const { api } = await bound()
      await api
        .put('promo/_index', 'en-US', { type: 'json', content: { defaultSchema: 'nowhere' } })
        .expect(200)
      const res = await api
        .put('promo/a', 'en-US', { type: 'json', content: { title: 'A' } })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: 'This project has no schema named "nowhere".' })
    })

    it('refuses a string past the ReDoS budget before ajv ever sees it', async () => {
      const { api } = await bound()
      const res = await api
        .put('landing/a', 'en-US', { type: 'json', content: { title: 'x'.repeat(65537) } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.title': 'Use at most 65536 characters.' })
    })

    it('checks a push entry by entry, and applies none of it', async () => {
      const { api, cli } = await bound()
      const res = await cli
        .bulk({
          scope: [{ prefix: '' }],
          documents: [
            { key: 'landing/ok', locale: 'en-US', type: 'json', content: { title: 'Fine' } },
            { key: 'landing/bad', locale: 'en-US', type: 'json', content: { cta: 5 } },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.1.content.title': 'Missing `title`.',
        'documents.1.content.cta': 'Must be a string.',
      })
      await api.get('landing/ok', 'en-US').expect(404)
    })

    it('lets a push write a schema and the content it describes in one call', async () => {
      const { cli } = await bound()
      const res = await cli
        .bulk({
          scope: [{ prefix: '' }],
          documents: [
            {
              key: '_schemas/promo',
              locale: 'en-US',
              type: 'json',
              content: {
                type: 'object',
                properties: { headline: { type: 'string' } },
                required: ['headline'],
                additionalProperties: false,
              },
            },
            {
              key: 'promos/a',
              locale: 'en-US',
              type: 'json',
              schema: 'promo',
              content: { headline: 'Hello' },
            },
          ],
        })
        .expect(200)
      expect(res.body.results).toHaveLength(2)
    })

    it('re-reads a schema after it changes, rather than the copy it compiled', async () => {
      const { api } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      // Tightened: the same body must now be refused.
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            ...HERO,
            required: ['title', 'cta'],
          },
        })
        .expect(200)
      const res = await api
        .put('landing/a', 'en-US', { type: 'json', content: { title: 'A2' } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.cta': 'Missing `cta`.' })
    })

    it('measures a later publish against the schema published since', async () => {
      const { api } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api
        .publish([
          { key: '_schemas/hero', locale: 'en-US' },
          { key: 'landing/a', locale: 'en-US' },
        ])
        .expect(200)

      // A second body, valid under what is live, and a schema tightened and
      // published on its own afterwards.
      await api.put('landing/b', 'en-US', { type: 'json', content: { title: 'B' } }).expect(200)
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { ...HERO, required: ['title', 'cta'] },
        })
        .expect(200)
      await api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)

      // Nothing compiled from the old published version may answer for the new
      // one: `landing/b` was valid a moment ago and is not any more.
      const res = await api.publish([{ key: 'landing/b', locale: 'en-US' }]).expect(422)
      expect(res.body.fields).toEqual({ 'documents.0.content.cta': 'Missing `cta`.' })
    })

    it('names the entry of the request that failed, not the one after dedup', async () => {
      const { api } = await bound()
      await api
        .put('landing/ok', 'en-US', { type: 'json', content: { title: 'Fine', cta: 'Go' } })
        .expect(200)
      await api.put('landing/bad', 'en-US', { type: 'json', content: { title: 'B' } }).expect(200)
      await api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)
      // Tightened after `landing/bad` was written, so what is live now refuses it.
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { ...HERO, required: ['title', 'cta'] },
        })
        .expect(200)
      await api.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)

      // Three entries, two targets: the repeat collapses, and the failing entry
      // is the third one the caller sent.
      const res = await api
        .publish([
          { key: 'landing/ok', locale: 'en-US' },
          { key: 'landing/ok', locale: 'en-US' },
          { key: 'landing/bad', locale: 'en-US' },
        ])
        .expect(422)
      expect(res.body.fields).toEqual({ 'documents.2.content.cta': 'Missing `cta`.' })
    })

    it('reads and compiles a schema once for the whole publish batch', async () => {
      const { api } = await bound()
      for (const key of ['landing/a', 'landing/b', 'landing/c']) {
        await api.put(key, 'en-US', { type: 'json', content: { title: key } }).expect(200)
      }

      // `schemaIn` is the read every compile starts with — the scoped one every
      // other read funnels through — and the batch cache is the only thing that
      // can stop the second and third document from paying for it again: the
      // process cache is deliberately skipped while a publish is redirecting
      // names to their drafts.
      const schemas = app.get(SchemasService)
      const reads = jest.spyOn(schemas, 'schemaIn')
      try {
        await api
          .publish([
            { key: '_schemas/hero', locale: 'en-US' },
            { key: 'landing/a', locale: 'en-US' },
            { key: 'landing/b', locale: 'en-US' },
            { key: 'landing/c', locale: 'en-US' },
          ])
          .expect(200)
        expect(reads.mock.calls.filter(([, name]) => name === 'hero')).toHaveLength(1)
      } finally {
        reads.mockRestore()
      }
    })

    it('validates every document of a schema without changing anything', async () => {
      const { api, cookie, slug, projectId, envId } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api
        .put('landing/b', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
        .expect(200)
      // Stale: written when `hero` still allowed it.
      await seedDocument(app, { projectId, envId, key: 'landing/c', content: { title: 7 } })

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate`)
        .set('Cookie', cookie)
        .expect(200)

      const byKey = new Map(
        (res.body.results as { key: string; valid: boolean; fields: unknown }[]).map((result) => [
          result.key,
          result,
        ]),
      )
      expect(byKey.get('landing/a')).toMatchObject({ locale: 'en-US', valid: true, fields: {} })
      expect(byKey.get('landing/b')).toMatchObject({ valid: true })
      expect(byKey.get('landing/c')).toMatchObject({
        valid: false,
        fields: { 'content.title': 'Must be a string.' },
      })

      // A report, not a write: the stale document is still exactly as it was.
      const stale = await api.get('landing/c', 'en-US').expect(200)
      expect(stale.body.content).toEqual({ title: 7 })
      expect(stale.body.version).toBe(1)
    })

    it('reports against what is live when asked for published mode', async () => {
      const { api, cookie, slug } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api
        .publish([
          { key: '_schemas/hero', locale: 'en-US' },
          { key: 'landing/a', locale: 'en-US' },
        ])
        .expect(200)
      // A draft nobody has published: `published` mode must not see it.
      await api.put('landing/draft', 'en-US', { type: 'json', content: { title: 'D' } }).expect(200)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate?mode=published`)
        .set('Cookie', cookie)
        .expect(200)
      expect(res.body.results.map((result: { key: string }) => result.key)).toEqual(['landing/a'])
    })

    it('reports a translation against its resolved body, not its own', async () => {
      const { api, cookie, slug } = await bound()
      await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api.put('landing/hero', 'de-DE', { type: 'json', content: {} }).expect(200)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate`)
        .set('Cookie', cookie)
        .expect(200)

      const byIdentity = new Map(
        (res.body.results as { key: string; locale: string }[]).map((result) => [
          `${result.key}@${result.locale}`,
          result,
        ]),
      )
      expect(byIdentity.get('landing/hero@en-US')).toMatchObject({ valid: true })
      // Empty, and valid: every field of it falls back to `en-US`.
      expect(byIdentity.get('landing/hero@de-DE')).toMatchObject({ valid: true, fields: {} })
    })

    it('attributes an inherited failure to the default locale in the report too', async () => {
      const { api, cookie, slug } = await bound()
      await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api.put('landing/hero', 'de-DE', { type: 'json', content: {} }).expect(200)
      // Tightened after both were written: `cta` is now required and is in
      // neither body, so `de-DE` fails for something only `en-US` can supply.
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { ...HERO, required: ['title', 'cta'] },
        })
        .expect(200)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate`)
        .set('Cookie', cookie)
        .expect(200)

      const byIdentity = new Map(
        (res.body.results as { key: string; locale: string }[]).map((result) => [
          `${result.key}@${result.locale}`,
          result,
        ]),
      )
      expect(byIdentity.get('landing/hero@en-US')).toMatchObject({
        valid: false,
        fields: { 'content.cta': 'Missing `cta`.' },
      })
      expect(byIdentity.get('landing/hero@de-DE')).toMatchObject({
        valid: false,
        fields: { 'content.cta': 'Inherited from en-US: Missing `cta`.' },
      })
    })

    it('attributes nothing when the default locale is not there to inherit from', async () => {
      const { api, cookie, slug } = await bound()
      await api.put('landing/hero', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api.put('landing/hero', 'de-DE', { type: 'json', content: {} }).expect(200)
      // The English page is removed out from under the translation: `de-DE` now
      // merges over nothing, which is also what a reader would be served.
      await api.del('landing/hero', 'en-US').expect(204)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate`)
        .set('Cookie', cookie)
        .expect(200)

      const byIdentity = new Map(
        (res.body.results as { key: string; locale: string }[]).map((result) => [
          `${result.key}@${result.locale}`,
          result,
        ]),
      )
      expect(byIdentity.get('landing/hero@de-DE')).toMatchObject({
        valid: false,
        fields: { 'content.title': 'Missing `title`.' },
      })
    })

    it('reports text whose placeholders differ from its template field', async () => {
      const { api, cookie, slug } = await fixture()
      const greeting = (text: Record<string, unknown>) => ({
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text },
      })
      await api
        .put('_schemas/greeting', 'en-US', {
          type: 'json',
          content: greeting({ type: 'string' }),
        })
        .expect(200)
      await api
        .put('notes/hello', 'en-US', { type: 'json', schema: 'greeting', content: { text: 'Hi' } })
        .expect(200)
      // Made a template after the body was written, which a save does not
      // re-check: the report is how the author finds out.
      await api
        .put('_schemas/greeting', 'en-US', {
          type: 'json',
          content: greeting({
            type: 'string',
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          }),
        })
        .expect(200)

      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/greeting/validate`)
        .set('Cookie', cookie)
        .expect(200)
      expect(res.body.results).toEqual([
        expect.objectContaining({
          key: 'notes/hello',
          locale: 'en-US',
          valid: false,
          fields: { 'content.text': 'Use exactly these placeholders: {{ name }}.' },
        }),
      ])
    })

    it('answers 404 for a schema this environment does not have', async () => {
      const { cookie, slug } = await bound()
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/nowhere/validate`)
        .set('Cookie', cookie)
        .expect(404)
    })
  })

  describe('a push that carries its own folder settings', () => {
    /** The two entries of the ordinary CLI shape: set the default, fill the folder. */
    function entries(title: unknown): unknown[] {
      return [
        { key: 'landing/_index', type: 'json', content: { defaultSchema: 'hero' } },
        { key: 'landing/a', type: 'json', content: { title } },
      ]
    }

    it('measures a document against the _index the same push writes', async () => {
      const { api, cli } = await fixture()
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)

      const res = await cli.bulk({ documents: entries(5) }).expect(422)
      expect(res.body.fields).toEqual({ 'documents.1.content.title': 'Must be a string.' })

      // A push is one decision: the `_index` that was accepted goes back with
      // the document that was not.
      await api.get('landing/_index', 'en-US').expect(404)
      await api.get('landing/a', 'en-US').expect(404)

      const ok = await cli.bulk({ documents: entries('A') }).expect(200)
      expect(ok.body.results).toEqual([
        { key: 'landing/_index', locale: 'en-US', status: 'created', version: 1 },
        { key: 'landing/a', locale: 'en-US', status: 'created', version: 1 },
      ])
    })

    it('measures it against a default the same push changes', async () => {
      const { api, cli } = await fixture()
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      await api
        .put('_schemas/memo', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { note: { type: 'string' } },
            required: ['note'],
            additionalProperties: false,
          },
        })
        .expect(200)
      await cli.bulk({ documents: entries('A') }).expect(200)

      // The folder names a different component and its documents satisfy that
      // one instead, in one command. Read from before the transaction, the old
      // default would refuse a body nothing is measured against any more.
      const res = await cli
        .bulk({
          documents: [
            { key: 'landing/_index', type: 'json', content: { defaultSchema: 'memo' } },
            { key: 'landing/a', type: 'json', content: { note: 'moved' } },
          ],
        })
        .expect(200)
      expect(res.body.results.map((result: { status: string }) => result.status)).toEqual([
        'updated',
        'updated',
      ])
      expect((await api.get('landing/a', 'en-US').expect(200)).body.effectiveSchema).toBe('memo')

      // Taking the default away instead is the one shape this push may not
      // have: it would leave `landing/a` bound to nothing with a body written
      // in the same call, which is exactly what the `_index` delete is refused
      // for. Same reader, same envelope.
      const refused = await cli
        .bulk({
          documents: [
            { key: 'landing/_index', type: 'json', content: {} },
            { key: 'landing/a', type: 'json', content: { anything: [1, 2] } },
          ],
        })
        .expect(409)
      expect(refused.body).toMatchObject({
        error: 'in_use',
        message: 'This folder binds documents to a component.',
        usedBy: [{ key: 'landing/a', locale: 'en-US' }],
      })
    })
  })

  describe('the compiled-validator cache', () => {
    /**
     * A project where `page` `$ref`s `cta`, and a document bound to `page`.
     *
     * The transitive entry is the one that cannot heal on its own: `page`'s
     * validator is compiled with `cta` baked into it, and rewriting `cta`
     * leaves `page`'s own version — and so its cache key — exactly where it was.
     */
    async function refChain(): Promise<Fixture> {
      const it = await fixture()
      await it.api
        .put('_schemas/cta', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { label: { type: 'string' } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await it.api
        .put('_schemas/page', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { cta: { $ref: 'cta' } } },
        })
        .expect(200)
      // Compiles `page` and caches it, `cta`'s rule and all.
      await it.api
        .put('pages/a', 'en-US', { type: 'json', schema: 'page', content: { cta: { label: 'A' } } })
        .expect(200)
      return it
    }

    /**
     * Rewrites a stored version's body without appending one.
     *
     * The only way to move what a schema *means* while leaving the version id
     * the cache is keyed on alone — which is the shape a save on another
     * replica has from this process's point of view.
     */
    async function rewriteInPlace(envId: string, key: string, content: unknown): Promise<void> {
      const documents = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
      const versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
      const row = await documents
        .findOne({ envId: new Types.ObjectId(envId), key, locale: 'en-US' })
        .exec()
      await versions.updateOne({ _id: row?.currentVersionId }, { $set: { content } }).exec()
    }

    /** `cta` as a rule the body `{ label: 'B' }` no longer satisfies. */
    const CTA_NUMERIC = {
      type: 'object',
      properties: { label: { type: 'number' } },
      additionalProperties: false,
    }

    it('recompiles an entry older than the TTL', async () => {
      const { api, envId } = await refChain()
      await rewriteInPlace(envId, '_schemas/cta', CTA_NUMERIC)

      // Only `Date` is faked: the mongo driver and supertest still need real
      // timers to finish a request.
      jest.useFakeTimers({
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'clearImmediate',
          'queueMicrotask',
          'nextTick',
          'performance',
          'hrtime',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
        ],
        now: Date.now(),
      })
      try {
        jest.setSystemTime(Date.now() + COMPILED_TTL_MS + 1000)
        // Nothing told this process that `cta` moved — the point of the TTL is
        // that a save on another replica never will.
        const res = await api
          .put('pages/a', 'en-US', {
            type: 'json',
            schema: 'page',
            content: { cta: { label: 'B' } },
          })
          .expect(422)
        expect(res.body.fields).toEqual({ 'content.cta.label': 'Must be a number.' })
      } finally {
        jest.useRealTimers()
      }
    })

    it('drops the environment when a schema document is deleted', async () => {
      const { api, envId } = await refChain()
      await api
        .put('_schemas/spare', 'en-US', { type: 'json', content: { type: 'object' } })
        .expect(200)
      await rewriteInPlace(envId, '_schemas/cta', CTA_NUMERIC)

      // A different schema entirely: what is being tested is that a delete
      // invalidates the environment at all, which it did not before.
      await api.del('_schemas/spare', 'en-US').expect(204)

      const res = await api
        .put('pages/a', 'en-US', { type: 'json', schema: 'page', content: { cta: { label: 'B' } } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.cta.label': 'Must be a number.' })
    })

    it('says nothing about a schema a refused push never wrote', async () => {
      const { api, cli } = await fixture()
      await api
        .put('components/cta', 'en-US', { type: 'json', content: { label: 'A' } })
        .expect(200)
      await api
        .put('pages/a', 'en-US', { type: 'json', content: { cta: { $ref: 'components/cta' } } })
        .expect(200)

      const emitter = app.get(EventEmitter2)
      // Both: an announcement made from inside the transaction would be a
      // plain `emit`, and one made after it an `emitAsync`.
      const events = jest.spyOn(emitter, 'emitAsync')
      const sync = jest.spyOn(emitter, 'emit')
      try {
        // The write lands inside the transaction and the deletion is refused
        // after it, so the whole push aborts: an invalidation raised while the
        // transaction was open would have announced a schema that never
        // existed — and, worse, let a concurrent request cache a referrer
        // compiled against the body this push was about to replace.
        await cli
          .bulk({
            documents: [{ key: '_schemas/hero', type: 'json', content: { type: 'object' } }],
            deletions: [{ key: 'components/cta' }],
          })
          .expect(409)
        const announced = [...events.mock.calls, ...sync.mock.calls].filter(
          ([name]) => name === SCHEMA_CHANGED,
        )
        expect(announced).toEqual([])
      } finally {
        events.mockRestore()
        sync.mockRestore()
      }
    })
  })

  describe('the schema listing', () => {
    /** `GET …/schemas` as the dashboard calls it. */
    function list(slug: string, cookie: string[]): request.Test {
      return request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/schemas`)
        .set('Cookie', cookie)
    }

    it('answers an empty list for an environment with no schemas', async () => {
      const { cookie, slug } = await fixture()
      const res = await list(slug, cookie).expect(200)
      expect(res.body).toEqual({ items: [] })
    })

    it('names every schema in order, with its versions and how many documents use it', async () => {
      const { api, cookie, slug } = await bound()
      // `hero` exists already, as a draft. A second schema, published, so the
      // two version numbers can be told apart.
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { label: { type: 'string' } } },
        })
        .expect(200)
      await api.publish([{ key: '_schemas/card', locale: 'en-US' }]).expect(200)
      await api
        .put('cards/a', 'en-US', { type: 'json', schema: 'card', content: { label: 'A' } })
        .expect(200)
      // A second draft of `card`, so its current and published numbers differ.
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { label: { type: 'string' }, n: {} } },
        })
        .expect(200)
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)

      const res = await list(slug, cookie).expect(200)
      expect(res.body.items).toEqual([
        {
          name: 'card',
          version: 2,
          publishedVersion: 1,
          documents: 1,
          title: null,
          fields: 2,
          embeds: [],
          singleton: false,
          page: false,
        },
        // Bound by `landing/_index`'s `defaultSchema`, which nothing on the
        // row itself says: the count resolves the inherited binding.
        {
          name: 'hero',
          version: 1,
          publishedVersion: null,
          documents: 1,
          title: null,
          fields: 2,
          embeds: [],
          singleton: false,
          page: false,
        },
      ])
    })

    it('says which components are pages', async () => {
      const { api, cookie, slug } = await fixture()
      await api
        .put('_schemas/landing-page', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { headline: { type: 'string' } },
            'x-quillet': { page: true, order: ['headline'] },
          },
        })
        .expect(200)
      await api
        .put('_schemas/button', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { label: { type: 'string' } },
            'x-quillet': { order: ['label'] },
          },
        })
        .expect(200)

      const res = await list(slug, cookie).expect(200)
      const rows = Object.fromEntries(
        res.body.items.map((item: { name: string; page: boolean }) => [item.name, item.page]),
      )
      expect(rows).toEqual({ 'landing-page': true, button: false })
    })

    it('counts a document that inherits the schema from a folder above it', async () => {
      const { api, cookie, slug } = await bound()
      await api.put('landing/a', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api
        .put('landing/deep/b', 'en-US', { type: 'json', content: { title: 'B' } })
        .expect(200)
      // Neither of these is bound: an `_index` never carries a schema of its
      // own, and a Markdown page has no body a schema could describe.
      await api.put('landing/prose', 'en-US', { type: 'md', content: '# no' }).expect(200)

      const res = await list(slug, cookie).expect(200)
      expect(res.body.items).toEqual([
        {
          name: 'hero',
          version: 1,
          publishedVersion: null,
          documents: 2,
          title: null,
          fields: 2,
          embeds: [],
          singleton: false,
          page: false,
        },
      ])
    })
  })
})
