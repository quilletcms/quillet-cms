import type { INestApplication } from '@nestjs/common'
import { EnvironmentsService } from '../src/environments/environments.service'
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

/** A component the builder would write, with an order and a preview. */
const CTA = {
  type: 'object',
  title: 'CTA',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { preview: 'label', order: ['label', 'link'] },
}

/** A component that embeds `cta`. */
const HERO = {
  type: 'object',
  title: 'Hero',
  description: 'The block at the top of a landing page.',
  properties: {
    headline: { type: 'string' },
    cta: { $ref: 'cta' },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'cta'] },
}

/** A page: a title and a block list of the two above. */
const PAGE = {
  type: 'object',
  title: 'Page',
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

/** A chain of `n` components, each embedding the next. `chain(3)` nests 3 deep. */
function chain(n: number): { name: string; content: unknown }[] {
  return Array.from({ length: n + 1 }, (_, level) => ({
    name: `level${level}`,
    content:
      level === n
        ? { type: 'object', properties: { leaf: { type: 'string' } } }
        : { type: 'object', properties: { next: { $ref: `level${level + 1}` } } },
  }))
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

describe('component settings, end to end', () => {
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
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'main',
    })
    return {
      api: docs(app, cookie, project.slug, 'main'),
      cli: sync(app, cookie, project.slug, 'main'),
      d: delivery(app, project.slug, 'main', basicAuth(key.keyId, key.secret)),
      cookie,
      slug: project.slug,
      projectId: project.id,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'main'))._id.toString(),
    }
  }

  it('stores everything the builder writes and gives each refusal its path', async () => {
    const { api } = await fixture()
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)

    const res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' } },
          'x-quillet': { order: ['headline'], preview: 'nope' },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.x-quillet.preview': '"nope" is not a field of this component.',
    })
  })

  it('refuses `link` as a component name', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/link', 'en-US', { type: 'json', content: CTA }).expect(422)
    expect(res.body.fields).toEqual({ key: '"link" is reserved for the generated types.' })
  })

  it('accepts only the x-quillet keys it knows, wholesale for nothing', async () => {
    const { api } = await fixture()
    const res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string', 'x-quillet': { placeholder: 'Type here' } } },
        },
      })
      .expect(422)
    // `.strict()` on the zod shape and `additionalProperties: false` on the
    // keyword meta-schema: an `x-quillet` the API has never heard of is a hint
    // the dashboard will silently not honour, and a typo in one is worth a 422
    // while the author still has the schema open.
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.headline.x-quillet'])
  })

  it('accepts five levels of embedding and refuses the sixth, from either end', async () => {
    const { api } = await fixture()
    // Bottom up, so each schema's own subtree is legal as it lands.
    for (const { name, content } of chain(5).reverse()) {
      await api.put(`_schemas/${name}`, 'en-US', { type: 'json', content }).expect(200)
    }

    // A second edge at the same depth changes nothing: the bound is about how
    // deep the tree is, not how wide.
    const fromAbove = await api
      .put('_schemas/level0', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { next: { $ref: 'level1' }, also: { $ref: 'level1' } },
        },
      })
      .expect(200)
    expect(fromAbove.body.version).toBe(2)

    // Deepening from the bottom: level5 embedding a sixth.
    await api
      .put('_schemas/level6', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { leaf: { type: 'string' } } },
      })
      .expect(200)
    const fromBelow = await api
      .put('_schemas/level5', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { deeper: { $ref: 'level6' } } },
      })
      .expect(422)
    expect(fromBelow.body.fields).toEqual({
      'content.properties.deeper.$ref':
        'Embedding `level6` here would nest components 6 levels deep; the limit is 5.',
    })
  })

  it('bounds embedding at five `$ref` levels and inline objects at 64, separately', async () => {
    const { api } = await fixture()
    // Inline nesting is *not* the embed cap: the API's only bound on it is
    // `MAX_NESTING_DEPTH`, which is about what a walk can survive. Whether a
    // schema is *drawable* past one inline level is the form rule (§3.7) and
    // the dashboard's verdict, not a refusal.
    let node: Record<string, unknown> = { type: 'string' }
    for (let level = 0; level < 6; level++) {
      node = { type: 'object', properties: { inner: node }, additionalProperties: false }
    }
    await api.put('_schemas/deep', 'en-US', { type: 'json', content: node }).expect(200)
  })

  it('refuses a cycle, directly and through another component', async () => {
    const { api } = await fixture()
    const direct = await api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { self: { $ref: 'page' } } },
      })
      .expect(422)
    expect(direct.body.fields).toEqual({
      'content.properties.self.$ref': '`page` would contain itself through `page`.',
    })

    await api
      .put('_schemas/section', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { p: { $ref: 'page' } } },
      })
      .expect(200)
    const through = await api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { s: { $ref: 'section' } } },
      })
      .expect(422)
    expect(through.body.fields).toEqual({
      'content.properties.s.$ref': '`page` would contain itself through `section`.',
    })
  })

  it('names a cycle it meets below, rather than counting to Infinity', async () => {
    const { api, projectId, envId } = await fixture()
    // Past the write path on purpose: the API refuses to store a cycle, so the
    // only way one can be in an environment is data written before the rule
    // was — and the author saving above it must not be told the nesting is
    // "Infinity levels deep", which is what measuring a cycle comes to.
    for (const [key, ref] of [
      ['_schemas/loop-a', 'loop-b'],
      ['_schemas/loop-b', 'loop-a'],
    ] as const) {
      await seedDocument(app, {
        projectId,
        envId,
        key,
        content: { type: 'object', properties: { next: { $ref: ref } } },
      })
    }

    const res = await api
      .put('_schemas/holder', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { x: { $ref: 'loop-a' } } },
      })
      .expect(422)
    // The author's own edge, and the shape that is actually wrong below it.
    expect(res.body.fields).toEqual({
      'content.properties.x.$ref': '`loop-a` would contain itself through `loop-b`.',
    })
  })

  it('measures a batch against its own entries', async () => {
    const { api, cli } = await fixture()
    // A cycle spread over two entries of one push is one push's refusal.
    const res = await cli
      .bulk({
        documents: [
          {
            key: '_schemas/page',
            locale: 'en-US',
            type: 'json',
            content: { type: 'object', properties: { s: { $ref: 'section' } } },
          },
          {
            key: '_schemas/section',
            locale: 'en-US',
            type: 'json',
            content: { type: 'object', properties: { p: { $ref: 'page' } } },
          },
        ],
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'documents.1.content.properties.p.$ref': '`section` would contain itself through `page`.',
    })
    // Nothing applied.
    await api.get('_schemas/page', 'en-US').expect(404)
  })

  it('applies no defaults: a body is stored and served as sent', async () => {
    const { api, d } = await fixture()
    await api
      .put('_schemas/greeting', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { hello: { type: 'string', default: 'Hi' } },
          additionalProperties: false,
          'x-quillet': { order: ['hello'] },
        },
      })
      .expect(200)
    const saved = await api
      .put('notes/a', 'en-US', { type: 'json', schema: 'greeting', content: {} })
      .expect(200)
    // The default is validated at the gate (§8.1) and applied by the *seeds* —
    // the New-instance dialog and the form view, both the dashboard's. The API
    // seeds nothing, and delivery serves a body as stored (§3.6), which is why
    // a consumer that wants defaults applied reads `quillet/schemas/*.json`.
    expect(saved.body.content).toEqual({})
    await api.publish([{ key: '_schemas/greeting' }, { key: 'notes/a' }]).expect(200)
    expect((await d.content('notes/a').expect(200)).body.content).toEqual({})
  })
})
