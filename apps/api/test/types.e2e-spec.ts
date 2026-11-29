import { createHash } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { TYPES_FORMAT_VERSION } from '../src/schemas/types.generator'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  sync,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** A component a page points at. */
const CTA = {
  type: 'object',
  properties: { label: { type: 'string' }, href: { type: 'string' } },
  required: ['label', 'href'],
  additionalProperties: false,
}

/** A schema with a typed reference property, as design §5 shows one. */
const HERO = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    cta: { type: 'object', 'x-quillet': { ref: 'cta' } },
  },
  required: ['title'],
  additionalProperties: false,
}

/** The same schema, one draft later. */
const HERO_V2 = {
  ...HERO,
  properties: { ...HERO.properties, subtitle: { type: 'string' } },
}

/** The lake the lakes tests type: a text copy, a bound json copy, and nothing. */
const CHECKOUT_ERRORS = {
  done: { $ref: 'common/done' },
  hero: { $ref: 'copy/hero' },
  expired: { $ref: 'errors/expired' },
}

/** The three components of design §4.4, exactly as the builder saves them. */
const CTA_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { order: ['label', 'link'] },
}

const HERO_SCHEMA = {
  type: 'object',
  description: 'The block at the top of a landing page.',
  properties: {
    headline: { type: 'string' },
    image: { type: 'object', 'x-quillet': { widget: 'image' } },
    prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
    cta: { $ref: 'cta' },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'image', 'prose', 'cta'] },
}

const PAGE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    sections: {
      type: 'array',
      items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
      maxItems: 20,
    },
  },
  required: ['title'],
  additionalProperties: false,
  'x-quillet': { preview: 'title', order: ['title', 'sections'] },
}

type Fixture = {
  api: DocumentsClient
  cookie: string[]
  slug: string
  projectId: string
  /** A CLI key that may read content, and a delivery key that may not ask. */
  cli: string
  delivery: string
}

describe('the types endpoint', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner and project, so no test can see another's schemas. */
  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: ['en-US'] })
    const cli = await createKey(app, cookie, project.slug, {
      kind: 'cli',
      scopes: ['content:read'],
    })
    const delivery = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    return {
      api: docs(app, cookie, project.slug, 'prod'),
      cookie,
      slug: project.slug,
      projectId: project.id,
      cli: basicAuth(cli.keyId, cli.secret),
      delivery: basicAuth(delivery.keyId, delivery.secret),
    }
  }

  /** `hero` and `cta`, both published, with `hero` carrying a draft on top. */
  async function published(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await it.api.publish([{ key: '_schemas/cta' }, { key: '_schemas/hero' }]).expect(200)
    return it
  }

  /**
   * `published()`, with a text copy and a json copy bound to `hero` published,
   * `checkout-errors` published over them and `errors/expired` never written,
   * and `draft-only` saved but never published.
   */
  async function withLakes(): Promise<Fixture> {
    const it = await published()
    await it.api.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
    await it.api
      .put('copy/hero', 'en-US', { type: 'json', content: { title: 'Hello' }, schema: 'hero' })
      .expect(200)
    await it.api
      .put('_lakes/checkout-errors', 'en-US', { type: 'json', content: CHECKOUT_ERRORS })
      .expect(200)
    await it.api
      .publish([
        { key: 'common/done', locale: 'en-US' },
        { key: 'copy/hero', locale: 'en-US' },
        { key: '_lakes/checkout-errors', locale: 'en-US' },
      ])
      .expect(200)
    await it.api.put('_lakes/draft-only', 'en-US', { type: 'json', content: {} }).expect(200)
    return it
  }

  /** The route, which has no client of its own. */
  function types(it: Fixture, draft = false): request.Test {
    const path = `/api/v1/projects/${it.slug}/envs/prod/types${draft ? '?draft=1' : ''}`
    return request(app.getHttpServer()).get(path).set('Cookie', it.cookie)
  }

  it('answers an environment with no schemas with a module that still compiles', async () => {
    const it = await fixture()

    const res = await types(it).expect(200)

    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.text).toBe(
      `/** Generated by Quillet from project \`${it.slug}\`, environment \`prod\`. Do not edit. */\n\n` +
        'export type Ref<T> = { $ref: string } | T\n\n' +
        'export interface Schemas {}\n\n' +
        'export interface Lakes {}\n',
    )
  })

  it('names every published schema, and types a reference as Ref<Target>', async () => {
    const it = await published()

    const res = await types(it).expect(200)

    expect(res.text).toContain('export interface Cta {')
    expect(res.text).toContain('export interface Hero {')
    expect(res.text).toMatch(/cta\?: Ref<Cta>/)
    expect(res.text).toContain('export interface Schemas {\n  cta: Cta\n  hero: Hero\n}')
  })

  it('serves what is published, and the drafts only when asked for them', async () => {
    const it = await published()
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO_V2 }).expect(200)
    await it.api.put('_schemas/badge', 'en-US', { type: 'json', content: CTA }).expect(200)

    const live = await types(it).expect(200)
    expect(live.text).not.toContain('subtitle')
    expect(live.text).not.toContain('Badge')

    const draft = await types(it, true).expect(200)
    expect(draft.text).toContain('subtitle?: string')
    expect(draft.text).toContain('export interface Badge {')
  })

  it('tags the answer, moves the tag on a publish, and answers 304 to a match', async () => {
    const it = await published()
    const first = await types(it).expect(200)
    const etag = first.headers.etag
    expect(etag).toMatch(/^W\/"[a-f0-9]{64}"$/)

    const again = await types(it).set('If-None-Match', etag).expect(304)
    expect(again.text).toBe('')
    // The 304 carries the tag it matched, so a client that keeps only what the
    // last answer told it still knows what it is holding.
    expect(again.headers.etag).toBe(etag)

    // The drafts are a different answer, so they are a different tag — a client
    // holding the published one must not be told it is current.
    const drafts = await types(it, true).set('If-None-Match', etag).expect(200)
    expect(drafts.headers.etag).not.toBe(etag)

    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO_V2 }).expect(200)
    await it.api.publish([{ key: '_schemas/hero' }]).expect(200)

    const moved = await types(it).set('If-None-Match', etag).expect(200)
    expect(moved.headers.etag).not.toBe(etag)
    expect(moved.text).toContain('subtitle?: string')
  })

  // The tag before the `Lakes` map was `mode` and each `\n<name>:<versionId>`;
  // for an environment with no lakes that is still every input there is, so a
  // tag that did not also name the file's format would answer the old file 304.
  it('folds the format of the file into the tag, so an upgrade is never answered 304', async () => {
    const it = await published()
    const rows = await app
      .get<Model<DocumentDocument>>(getModelToken(Document.name))
      .find({ projectId: new Types.ObjectId(it.projectId), key: /^_schemas\// })
      .sort({ key: 1 })
      .lean()
    const inputs = rows.map(
      (row) => `\n${row.key.slice('_schemas/'.length)}:${String(row.publishedVersionId)}`,
    )
    const tag = (...parts: string[]) =>
      `W/"${createHash('sha256').update(parts.join('')).digest('hex')}"`

    const res = await types(it).expect(200)

    expect(inputs).toHaveLength(2)
    expect(res.headers.etag).not.toBe(tag('published', ...inputs))
    expect(res.headers.etag).toBe(tag('published', ...inputs, `\nformat:${TYPES_FORMAT_VERSION}`))
  })

  it('emits the doc comment, the _component literals, the union and Link', async () => {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA_SCHEMA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO_SCHEMA }).expect(200)
    await it.api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE_SCHEMA }).expect(200)
    await it.api
      .publish([{ key: '_schemas/cta' }, { key: '_schemas/hero' }, { key: '_schemas/page' }])
      .expect(200)

    const res = await types(it).expect(200)

    expect(res.text).toContain('/**\n * The block at the top of a landing page.\n */')
    expect(res.text).toContain("_component?: 'hero'")
    expect(res.text).toContain(
      "sections?: ((Hero & {_component: 'hero'}) | (Cta & {_component: 'cta'}))[]",
    )
    expect(res.text).toContain('export type Link =')
    expect(res.text).toContain('image?: Asset')
  })

  it('refuses `link` as a schema name, so the declaration cannot be shadowed', async () => {
    const it = await fixture()

    const res = await it.api
      .put('_schemas/link', 'en-US', { type: 'json', content: CTA_SCHEMA })
      .expect(422)

    expect(res.body.fields).toEqual({ key: '"link" is reserved for the generated types.' })
  })

  it('refuses `asset` as a schema name, for the same reason', async () => {
    const it = await fixture()

    const res = await it.api
      .put('_schemas/asset', 'en-US', { type: 'json', content: CTA_SCHEMA })
      .expect(422)

    expect(res.body.fields).toEqual({ key: '"asset" is reserved for the generated types.' })
  })

  it('refuses `lakes` as a schema name', async () => {
    const it = await fixture()

    const res = await it.api
      .put('_schemas/lakes', 'en-US', { type: 'json', content: CTA })
      .expect(422)

    expect(res.body.fields).toEqual({ key: '"lakes" is reserved for the generated types.' })
  })

  /**
   * An environment holding a `lakes` component from before the name was
   * reserved. No route creates one any more, so it is saved under another name
   * and renamed past them, as an environment upgraded in place would hold it.
   */
  async function withOldLakesComponent(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/old-lakes', 'en-US', { type: 'json', content: CTA }).expect(200)
    await app
      .get<Model<DocumentDocument>>(getModelToken(Document.name))
      .updateMany(
        { projectId: new Types.ObjectId(it.projectId), key: '_schemas/old-lakes' },
        { key: '_schemas/lakes' },
      )
    return it
  }

  it('keeps a `lakes` component made before the name was reserved editable', async () => {
    const it = await withOldLakesComponent()

    await it.api.put('_schemas/lakes', 'en-US', { type: 'json', content: HERO_V2 }).expect(200)
    await it.api.publish([{ key: '_schemas/lakes' }]).expect(200)

    const res = await types(it).expect(200)
    expect(res.text).toContain('export interface Lakes {')
    expect(res.text).toContain('subtitle?: string')
    expect(res.text).toContain('export interface Schemas {\n  lakes: Lakes\n}')
    expect(res.text).toContain('export interface Lakes2 {}')
  })

  it('keeps it editable through sync/bulk too, and refuses a push that creates one', async () => {
    const it = await withOldLakesComponent()
    const cli = sync(app, it.cookie, it.slug, 'prod')

    const saved = await cli
      .bulk({
        documents: [{ key: '_schemas/lakes', locale: 'en-US', type: 'json', content: HERO_V2 }],
      })
      .expect(200)
    expect(saved.body.results).toEqual([
      expect.objectContaining({ key: '_schemas/lakes', status: 'updated' }),
    ])

    const fresh = await fixture()
    const refused = await sync(app, fresh.cookie, fresh.slug, 'prod')
      .bulk({ documents: [{ key: '_schemas/lakes', locale: 'en-US', type: 'json', content: CTA }] })
      .expect(422)
    expect(refused.body.fields).toEqual({
      'documents.0.key': '"lakes" is reserved for the generated types.',
    })
  })

  it('types the published lakes, and the drafts only when asked', async () => {
    const it = await withLakes()

    const live = await types(it).expect(200)
    expect(live.text).toContain(
      'export interface Lakes {\n' +
        "  'checkout-errors': {\n" +
        '    done: string | null\n' +
        "    hero: Schemas['hero'] | null\n" +
        '    expired: null\n' +
        '  }\n' +
        '}',
    )
    expect(live.text).not.toContain('draft-only')

    const draft = await types(it, true).expect(200)
    expect(draft.text).toContain("'draft-only': {}")
  })

  it('moves the tag when a lake is published, and when a field’s copy comes into being', async () => {
    const it = await withLakes()
    const before = (await types(it).expect(200)).headers.etag

    await it.api
      .put('_lakes/checkout-errors', 'en-US', {
        type: 'json',
        content: { ...CHECKOUT_ERRORS, again: { $ref: 'common/done' } },
      })
      .expect(200)
    await it.api.publish([{ key: '_lakes/checkout-errors', locale: 'en-US' }]).expect(200)
    const published = await types(it).set('If-None-Match', before).expect(200)
    expect(published.headers.etag).not.toBe(before)
    expect(published.text).toContain('    again: string | null\n')

    await it.api.put('errors/expired', 'en-US', { type: 'text', content: 'Expired' }).expect(200)
    const created = await types(it).set('If-None-Match', published.headers.etag).expect(200)
    expect(created.headers.etag).not.toBe(published.headers.etag)
    expect(created.text).toContain('    expired: string | null\n')
  })

  it('moves the tag when a field’s copy changes type, and when it is bound to another component', async () => {
    const it = await withLakes()
    const before = await types(it).expect(200)
    expect(before.text).toContain('    done: string | null\n')

    // No route changes a document's type — the save refuses it and a deleted
    // row keeps its own — so it is changed past them, as a restore could.
    await app
      .get<Model<DocumentDocument>>(getModelToken(Document.name))
      .updateMany(
        { projectId: new Types.ObjectId(it.projectId), key: 'common/done' },
        { type: 'json' },
      )
    const retyped = await types(it).set('If-None-Match', before.headers.etag).expect(200)
    expect(retyped.headers.etag).not.toBe(before.headers.etag)
    expect(retyped.text).toContain('    done: unknown | null\n')

    await it.api
      .put('copy/hero', 'en-US', {
        type: 'json',
        content: { label: 'Go', href: '/go' },
        schema: 'cta',
      })
      .expect(200)
    const rebound = await types(it).set('If-None-Match', retyped.headers.etag).expect(200)
    expect(rebound.headers.etag).not.toBe(retyped.headers.etag)
    expect(rebound.text).toContain("    hero: Schemas['cta'] | null\n")
  })

  it('types a json copy bound to a component the file does not declare as unknown', async () => {
    const it = await withLakes()
    // Saved, never published: in the drafts' file, and not in the published one.
    await it.api.put('_schemas/badge', 'en-US', { type: 'json', content: CTA }).expect(200)
    await it.api
      .put('copy/badge', 'en-US', {
        type: 'json',
        content: { label: 'New', href: '/new' },
        schema: 'badge',
      })
      .expect(200)
    await it.api
      .put('_lakes/badges', 'en-US', { type: 'json', content: { badge: { $ref: 'copy/badge' } } })
      .expect(200)
    await it.api.publish([{ key: '_lakes/badges', locale: 'en-US' }]).expect(200)

    const live = await types(it).expect(200)
    expect(live.text).not.toContain('export interface Badge {')
    expect(live.text).toContain('  badges: {\n    badge: unknown | null\n  }')

    const draft = await types(it, true).expect(200)
    expect(draft.text).toContain("  badges: {\n    badge: Schemas['badge'] | null\n  }")
  })

  it('types a lake from its draft head with ?draft=1, and from what is published without', async () => {
    const it = await withLakes()
    await it.api
      .put('_lakes/checkout-errors', 'en-US', {
        type: 'json',
        content: { ...CHECKOUT_ERRORS, fresh: { $ref: 'common/done' } },
      })
      .expect(200)

    const live = await types(it).expect(200)
    expect(live.text).not.toContain('fresh')
    const draft = await types(it, true).expect(200)
    expect(draft.text).toContain('    fresh: string | null\n')
  })

  it('types a published nested lake, and moves the tag when a path moves', async () => {
    const it = await withLakes()
    await it.api
      .put('_lakes/site', 'en-US', {
        type: 'json',
        content: {
          'errors.card-declined': { $ref: 'common/done' },
          'page.hero': { $ref: 'copy/hero' },
        },
      })
      .expect(200)
    await it.api.publish([{ key: '_lakes/site', locale: 'en-US' }]).expect(200)
    const live = await types(it).expect(200)
    expect(live.text).toContain(
      '  site: {\n' +
        '    errors: {\n' +
        "      'card-declined': string | null\n" +
        '    }\n' +
        '    page: {\n' +
        "      hero: Schemas['hero'] | null\n" +
        '    }\n' +
        '  }\n',
    )

    await it.api
      .put('_lakes/site', 'en-US', {
        type: 'json',
        content: { 'errors.declined': { $ref: 'common/done' }, 'page.hero': { $ref: 'copy/hero' } },
      })
      .expect(200)
    await it.api.publish([{ key: '_lakes/site', locale: 'en-US' }]).expect(200)
    const moved = await types(it).set('If-None-Match', live.headers.etag).expect(200)
    expect(moved.headers.etag).not.toBe(live.headers.etag)
    expect(moved.text).toContain('      declined: string | null\n')
  })

  it('lets a CLI key read the types, and no delivery key or stranger at all', async () => {
    const it = await published()
    const path = `/api/v1/projects/${it.slug}/envs/prod/types`
    const get = () => request(app.getHttpServer()).get(path)

    const cli = await get().set('Authorization', it.cli).expect(200)
    expect(cli.text).toContain('export interface Hero {')

    await get().set('Authorization', it.delivery).expect(403)
    await get().expect(401)
  })
})
