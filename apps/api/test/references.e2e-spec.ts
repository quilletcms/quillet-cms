import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  createProject,
  docs,
  registerAndLogin,
  sync,
  type DocumentsClient,
  type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** A component: the thing a page points at. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** A page: one typed reference slot, and a list of untyped ones. */
const PAGE = {
  type: 'object',
  properties: {
    hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
    blocks: { type: 'array', items: { type: 'object', 'x-quillet': { ref: 'hero' } } },
  },
  additionalProperties: false,
}

/** A schema whose *root* is the reference: a body that is nothing else. */
const HERO_REF = { type: 'object', 'x-quillet': { ref: 'hero' } }

type Fixture = {
  api: DocumentsClient
  cli: SyncClient
  cookie: string[]
  slug: string
}

describe('document references', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner and project, so no test can see another's documents. */
  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    return {
      api: docs(app, cookie, project.slug, 'main'),
      cli: sync(app, cookie, project.slug, 'main'),
      cookie,
      slug: project.slug,
    }
  }

  /** The two schemas above, plus one hero for a page to point at. */
  async function bound(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await it.api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    await it.api
      .put('components/hero-a', 'en-US', { type: 'json', content: { title: 'A' }, schema: 'hero' })
      .expect(200)
    return it
  }

  /** The references route, which has no client of its own. */
  function references(it: Fixture, key: string, locale?: string): request.Test {
    const query = locale ? `?locale=${locale}` : ''
    return request(app.getHttpServer())
      .get(`/api/v1/projects/${it.slug}/envs/main/references/${key}${query}`)
      .set('Cookie', it.cookie)
  }

  it('extracts refs on save and lists who uses a document', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)

    const res = await references(it, 'components/hero-a').expect(200)
    expect(res.body).toEqual({
      usedBy: [{ key: 'pages/home', locale: 'en-US', path: 'hero', preview: null }],
    })
  })

  it('reports every path a referrer uses, and forgets one that stopped', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' }, blocks: [{ $ref: 'components/hero-a' }] },
        schema: 'page',
      })
      .expect(200)

    let res = await references(it, 'components/hero-a').expect(200)
    expect(res.body.usedBy).toEqual([
      { key: 'pages/home', locale: 'en-US', path: 'hero', preview: null },
      { key: 'pages/home', locale: 'en-US', path: 'blocks.0', preview: null },
    ])

    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: {}, schema: 'page' })
      .expect(200)
    res = await references(it, 'components/hero-a').expect(200)
    expect(res.body.usedBy).toEqual([])
  })

  it('checks a typed reference target on save', async () => {
    const it = await bound()

    let res = await it.api
      .put('pages/bad', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/missing' } },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'No document at "components/missing".' })

    await it.api.put('components/not-a-hero', 'en-US', { type: 'json', content: {} }).expect(200)
    res = await it.api
      .put('pages/bad', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/not-a-hero' } },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.hero': '"components/not-a-hero" is not a "hero" document.',
    })

    res = await it.api
      .put('pages/bad', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'pages/bad' } },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'A document cannot reference itself.' })

    res = await it.api
      .put('pages/bad', 'en-US', {
        type: 'json',
        content: { hero: { $ref: '_schemas/hero' } },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'Reserved documents cannot be referenced.' })

    res = await it.api
      .put('pages/bad', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'pages/_index' } },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'Reserved documents cannot be referenced.' })
  })

  it('checks a reference inside an array of components', async () => {
    const it = await bound()
    // Factored through `$defs` and a `#/…` pointer once, which is refused
    // now: a pointer is form-uneditable (§3.7) and the gate refuses every
    // shape the write path's walk cannot go through, so the shape a schema
    // has for repeating itself is a component of its own.
    const pointer = await it.api
      .put('_schemas/tiles', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { tiles: { type: 'array', items: { $ref: '#/$defs/tile' } } },
          $defs: {
            tile: {
              type: 'object',
              properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
            },
          },
        },
      })
      .expect(422)
    expect(pointer.body.fields).toEqual({
      'content.properties.tiles.items.$ref': 'Reference another schema by name, such as "cta".',
    })

    await it.api
      .put('_schemas/tiles', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: {
            tiles: {
              type: 'array',
              items: {
                type: 'object',
                properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
              },
            },
          },
        },
      })
      .expect(200)

    await it.api
      .put('pages/tiles', 'en-US', {
        type: 'json',
        content: { tiles: [{ hero: { $ref: 'components/hero-a' } }] },
        schema: 'tiles',
      })
      .expect(200)

    const res = await it.api
      .put('pages/tiles', 'en-US', {
        type: 'json',
        content: { tiles: [{ hero: { $ref: 'components/nope' } }] },
        schema: 'tiles',
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.tiles.0.hero': 'No document at "components/nope".',
    })
  })

  it('reports a body that is nothing but a reference at `content`', async () => {
    const it = await bound()
    await it.api
      .put('_schemas/lone', 'en-US', { type: 'json', content: { ...HERO_REF } })
      .expect(200)

    const res = await it.api
      .put('pages/lone', 'en-US', {
        type: 'json',
        content: { $ref: 'components/gone' },
        schema: 'lone',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ content: 'No document at "components/gone".' })

    await it.api
      .put('pages/lone', 'en-US', { type: 'json', content: { $ref: 'pages/lone' }, schema: 'lone' })
      .expect(422)

    await it.api
      .put('pages/lone', 'en-US', {
        type: 'json',
        content: { $ref: 'components/hero-a' },
        schema: 'lone',
      })
      .expect(200)
    const used = await references(it, 'components/hero-a').expect(200)
    expect(used.body.usedBy).toEqual([
      { key: 'pages/lone', locale: 'en-US', path: '', preview: null },
    ])
  })

  it('checks an array of references, naming each bad element', async () => {
    const it = await bound()
    const res = await it.api
      .put('pages/list', 'en-US', {
        type: 'json',
        content: {
          blocks: [{ $ref: 'components/hero-a' }, { $ref: 'components/gone' }],
        },
        schema: 'page',
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.blocks.1': 'No document at "components/gone".' })
  })

  it('accepts a target that exists only in the default locale', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'de-DE', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)
    const res = await references(it, 'components/hero-a').expect(200)
    expect(res.body.usedBy).toEqual([
      { key: 'pages/home', locale: 'de-DE', path: 'hero', preview: null },
    ])
  })

  it('refuses deleting a referenced document, in every channel', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)

    let res = await it.api.del('components/hero-a', 'en-US').expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'This document is referenced by other documents; remove those references first.',
      usedBy: [{ key: 'pages/home', locale: 'en-US' }],
    })

    res = await it.cli
      .bulk({
        deletions: [{ key: 'components/hero-a', locale: 'en-US' }],
        documents: [{ key: 'pages/other', locale: 'en-US', type: 'json', content: {} }],
      })
      .expect(409)
    expect(res.body.error).toBe('in_use')
    expect(res.body.usedBy).toEqual([{ key: 'pages/home', locale: 'en-US' }])
    // Nothing was applied: the batch is one decision, exactly as a stale base is.
    await it.api.get('pages/other', 'en-US').expect(404)

    // The reference gone, the delete goes through.
    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: {}, schema: 'page' })
      .expect(200)
    await it.api.del('components/hero-a', 'en-US').expect(204)
  })

  it('lets one push stop using a component and remove it', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)

    // The edit and the deletion in one batch: the guard reads what the push has
    // just written, so dropping the reference here is enough.
    await it.cli
      .bulk({
        documents: [
          { key: 'pages/home', locale: 'en-US', type: 'json', content: {}, schema: 'page' },
        ],
        deletions: [{ key: 'components/hero-a', locale: 'en-US' }],
      })
      .expect(200)
    await it.api.get('components/hero-a', 'en-US').expect(404)
  })

  it('lets one push remove a referrer and what it referenced', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)

    await it.cli
      .bulk({
        documents: [],
        deletions: [
          { key: 'pages/home', locale: 'en-US' },
          { key: 'components/hero-a', locale: 'en-US' },
        ],
      })
      .expect(200)
    await it.api.get('components/hero-a', 'en-US').expect(404)
  })

  it('takes any json document for `ref: "*"`, and no other type', async () => {
    const it = await fixture()
    await it.api
      .put('_schemas/box', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { any: { type: 'object', 'x-quillet': { ref: '*' } } },
        },
      })
      .expect(200)
    await it.api.put('components/plain', 'en-US', { type: 'json', content: {} }).expect(200)
    await it.api.put('components/prose', 'en-US', { type: 'md', content: '# hi' }).expect(200)

    await it.api
      .put('pages/box', 'en-US', {
        type: 'json',
        content: { any: { $ref: 'components/plain' } },
        schema: 'box',
      })
      .expect(200)
    const res = await it.api
      .put('pages/box', 'en-US', {
        type: 'json',
        content: { any: { $ref: 'components/prose' } },
        schema: 'box',
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.any': '"components/prose" is not a json document.',
    })
  })

  it('publishing a typed reference requires a published target', async () => {
    const it = await bound()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero-a' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: '_schemas/hero' }, { key: '_schemas/page' }]).expect(200)

    const res = await it.api.publish([{ key: 'pages/home' }]).expect(422)
    expect(res.body.fields).toEqual({
      'documents.0.content.hero': 'Publish "components/hero-a" first.',
    })

    // A target published in the same batch counts: a release is one decision.
    await it.api.publish([{ key: 'pages/home' }, { key: 'components/hero-a' }]).expect(200)
  })

  it('an untyped $ref is extracted but not checked', async () => {
    const it = await fixture()
    await it.api
      .put('free/a', 'en-US', { type: 'json', content: { any: { $ref: 'components/missing' } } })
      .expect(200)

    const res = await references(it, 'components/missing').expect(200)
    expect(res.body.usedBy).toEqual([
      { key: 'free/a', locale: 'en-US', path: 'any', preview: null },
    ])
  })

  it('takes a schema’s own bare $ref for a schema, not for a document', async () => {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: HERO }).expect(200)
    await it.api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { cta: { $ref: 'cta' } } },
      })
      .expect(200)
    // The schema names `cta` as a *schema*; nothing in the environment is using
    // a document at that key, so nothing is guarding one.
    const res = await references(it, 'cta').expect(200)
    expect(res.body.usedBy).toEqual([])
  })
})
