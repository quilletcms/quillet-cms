import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import { FoldersService } from '../src/documents/folders.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import { SchemasService } from '../src/schemas/schemas.service'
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

  /**
   * A fresh owner, project, default environment and delivery key.
   *
   * `locales` is the project's, default locale first — a third one is what
   * lets a test write a translation the key has never held before.
   */
  async function fixture(locales: string[] = ['en-US', 'de-DE']): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: locales[0],
      locales,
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

  it('refuses `plural` as a component name', async () => {
    const { api } = await fixture()
    const res = await api
      .put('_schemas/plural', 'en-US', { type: 'json', content: CTA })
      .expect(422)
    expect(res.body.fields).toEqual({ key: '"plural" is reserved for the generated types.' })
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

  describe('_component', () => {
    /** `cta`, `hero` and `page` saved and published, plus a folder bound to `page`. */
    async function pages(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      await it.api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
      await it.api
        .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'page' } })
        .expect(200)
      return it
    }

    const SPRING = {
      title: 'Spring sale',
      sections: [
        {
          _component: 'hero',
          headline: 'Everything is 20% off',
          cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
        },
        { _component: 'cta', label: 'Questions?', link: { href: 'mailto:hi@example.test' } },
      ],
    }

    it('accepts a body that names each block and stores it exactly as sent', async () => {
      const { api } = await pages()
      const res = await api
        .put('landing/spring', 'en-US', { type: 'json', content: SPRING })
        .expect(200)
      expect(res.body.content).toEqual(SPRING)
      // The property is the compiler's, never the stored schema's.
      const schema = await api.get('_schemas/page', 'en-US').expect(200)
      expect(Object.keys(schema.body.content.properties)).toEqual(['title', 'sections'])

      // And the body the hash is taken over is the one that was sent: sending
      // it again is the no-op a save of the head is, which it would not be if
      // compiling had reached the object on its way past.
      const again = await api
        .put('landing/spring', 'en-US', { type: 'json', content: SPRING })
        .expect(200)
      expect(again.body.version).toBe(res.body.version)
      expect(again.body.contentHash).toBe(res.body.contentHash)
    })

    it('refuses a block that claims to be a component it is not', async () => {
      const { api } = await pages()
      const res = await api
        .put('landing/wrong', 'en-US', {
          type: 'json',
          content: { title: 'x', sections: [{ _component: 'cta', headline: 'not a cta' }] },
        })
        .expect(422)
      // `cta` is what the block says it is, so `cta`'s own rules are what refuse
      // it — and the whole map, because the point of the injection is as much
      // what it does *not* add: `cta` is the name the block gave and the name
      // the block should have given, so nothing is reported against it. The
      // rejected `hero` branch failing its own `const` is not the editor's
      // mistake and not a field they can fix.
      expect(res.body.fields).toEqual({
        'content.sections.0.label': 'Missing `label`.',
        'content.sections.0.link': 'Missing `link`.',
        'content.sections.0.headline': 'Unknown field `headline`.',
        'content.sections.0': 'Must be one of: hero, cta — say which with `_component`.',
      })
    })

    it('refuses a block naming a component the list does not offer', async () => {
      const { api } = await fixture()
      // Two components of one shape, so the only thing that can be wrong with
      // the block is the name — which is the whole point of the discriminant,
      // and what makes the listing sentence the entire answer here.
      const shape = {
        type: 'object',
        properties: { label: { type: 'string' }, href: { type: 'string' } },
        required: ['label', 'href'],
        additionalProperties: false,
      }
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: shape }).expect(200)
      await api.put('_schemas/button', 'en-US', { type: 'json', content: shape }).expect(200)
      await api
        .put('_schemas/row', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }, { $ref: 'button' }] } },
            },
            additionalProperties: false,
          },
        })
        .expect(200)

      const res = await api
        .put('rows/absent', 'en-US', {
          type: 'json',
          schema: 'row',
          content: { blocks: [{ _component: 'faq', label: 'Ask', href: '/ask' }] },
        })
        .expect(422)
      // `faq` is not on the list, so no branch's `const` passed and none of
      // them is the one the block meant: the answer is the list itself.
      expect(res.body.fields).toEqual({
        'content.blocks.0': 'Must be one of: cta, button — say which with `_component`.',
      })
    })

    it('names the schema itself when a whole body claims to be another one', async () => {
      const { api } = await fixture()
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      const res = await api
        .put('links/a', 'en-US', {
          type: 'json',
          schema: 'cta',
          content: { _component: 'button', label: 'Go', link: { href: 'https://x.test' } },
        })
        .expect(422)
      // Not a block list, so no `oneOf` says which names were on offer: the
      // `const` is the whole rule, and the field is the one that is wrong.
      expect(res.body.fields).toEqual({ 'content._component': 'Must be `cta`.' })
    })

    it('tells two overlapping components apart by name, and says so when nothing does', async () => {
      const { api } = await fixture()
      const shape = {
        type: 'object',
        properties: { label: { type: 'string' }, href: { type: 'string' } },
        required: ['label', 'href'],
        additionalProperties: false,
      }
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: shape }).expect(200)
      await api.put('_schemas/button', 'en-US', { type: 'json', content: shape }).expect(200)
      await api
        .put('_schemas/row', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }, { $ref: 'button' }] } },
            },
            additionalProperties: false,
          },
        })
        .expect(200)

      const named = await api
        .put('rows/a', 'en-US', {
          type: 'json',
          schema: 'row',
          content: { blocks: [{ _component: 'button', label: 'Go', href: '/go' }] },
        })
        .expect(200)
      expect(named.body.content.blocks[0]._component).toBe('button')

      const unnamed = await api
        .put('rows/b', 'en-US', {
          type: 'json',
          schema: 'row',
          content: { blocks: [{ label: 'Go', href: '/go' }] },
        })
        .expect(422)
      // The marker is required in a list of several components now (§4.2, an
      // orchestrator ruling), so an unnamed block is asked for it rather than
      // told which shapes it could have matched. A block naming a component
      // the list does not offer still gets the list — see the case below.
      expect(unnamed.body.fields).toEqual({
        'content.blocks.0': 'Say which component this block is.',
      })
    })

    it('lets a block list of one component accept an item with no name', async () => {
      const { api } = await fixture()
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('_schemas/row', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await api
        .put('rows/one', 'en-US', {
          type: 'json',
          schema: 'row',
          content: { blocks: [{ label: 'Go', link: { href: 'https://example.test' } }] },
        })
        .expect(200)
    })

    it('marks an embedded component and not a group, which is how a reader tells them apart', async () => {
      const { api } = await fixture()
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              // A group: an inline object, one level of nesting inside *this*
              // schema, which is not a component and has no name to be the
              // `const` of.
              address: {
                type: 'object',
                properties: { city: { type: 'string' } },
                additionalProperties: false,
              },
              // An embedded component: its own schema, its own `_component`.
              cta: { $ref: 'cta' },
            },
            additionalProperties: false,
          },
        })
        .expect(200)

      // Both are objects in the body, and only one may say what it is.
      await api
        .put('cards/a', 'en-US', {
          type: 'json',
          schema: 'card',
          content: {
            address: { city: 'Berlin' },
            cta: { _component: 'cta', label: 'Go', link: { href: 'https://x.test' } },
          },
        })
        .expect(200)
      const res = await api
        .put('cards/b', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { address: { _component: 'address', city: 'Berlin' } },
        })
        .expect(422)
      // Its own sentence rather than ajv's "Unknown field": the group closes
      // itself here, and the refusal has to read the same way as on one that
      // does not (§4.2, an orchestrator ruling — see `COMPONENT_ON_GROUP`).
      expect(res.body.fields).toEqual({
        'content.address._component': '`_component` names a component; this field is a group.',
      })
    })

    it('holds through a publish and through the validate action', async () => {
      const { api, cookie, slug } = await pages()
      await api.put('landing/spring', 'en-US', { type: 'json', content: SPRING }).expect(200)
      await api
        .publish([
          { key: '_schemas/cta' },
          { key: '_schemas/hero' },
          { key: '_schemas/page' },
          { key: 'landing/spring' },
        ])
        .expect(200)

      const report = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/page/validate?mode=published`)
        .set('Cookie', cookie)
        .expect(200)
      expect(report.body.results).toEqual([
        expect.objectContaining({
          key: 'landing/spring',
          locale: 'en-US',
          valid: true,
          fields: {},
        }),
      ])
    })
  })

  describe('rich text and links', () => {
    const ARTICLE = {
      type: 'object',
      properties: {
        body: { type: 'string', 'x-quillet': { widget: 'richtext' }, maxLength: 40 },
        more: { type: 'object', 'x-quillet': { widget: 'link' } },
        blocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: { prose: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
            additionalProperties: false,
          },
        },
        specs: {
          type: 'object',
          properties: { weight: { type: 'string' } },
        },
      },
      additionalProperties: false,
    }

    async function articles(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/article', 'en-US', { type: 'json', content: ARTICLE }).expect(200)
      await it.api.put('support/contact', 'en-US', { type: 'json', content: { x: 1 } }).expect(200)
      return it
    }

    it('stores the sanitised body, hashes it, and serves it', async () => {
      const { api, d } = await articles()
      const res = await api
        .put('docs/a', 'en-US', {
          type: 'json',
          schema: 'article',
          content: {
            body: '<p onclick="steal()">Hi<script>steal()</script></p>',
            blocks: [{ prose: '<img src="x"><p>Two</p>' }],
          },
        })
        .expect(200)
      expect(res.body.content).toEqual({ body: '<p>Hi</p>', blocks: [{ prose: '<p>Two</p>' }] })

      // Idempotent: re-sending the sanitised body appends no version.
      const again = await api
        .put('docs/a', 'en-US', { type: 'json', schema: 'article', content: res.body.content })
        .expect(200)
      expect(again.body.version).toBe(res.body.version)
      expect(again.body.contentHash).toBe(res.body.contentHash)

      await api.publish([{ key: '_schemas/article' }, { key: 'docs/a' }]).expect(200)
      const served = await d.content('docs/a').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hi</p>', blocks: [{ prose: '<p>Two</p>' }] })
    })

    it('measures maxLength after sanitising', async () => {
      const { api } = await articles()
      // 41 characters of markup and five of prose: accepted, because the
      // attributes are gone before the length is measured.
      await api
        .put('docs/b', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { body: '<p class="a b c d e f g h i j k">Short</p>' },
        })
        .expect(200)
      const res = await api
        .put('docs/c', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { body: `<p>${'x'.repeat(40)}</p>` },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.body': 'Use at most 40 characters.' })
    })

    it('sanitises a push the same way', async () => {
      const { api, cli } = await articles()
      await cli
        .bulk({
          documents: [
            {
              key: 'docs/pushed',
              locale: 'en-US',
              type: 'json',
              schema: 'article',
              content: { body: '<p><iframe src="x"></iframe>Pushed</p>' },
            },
          ],
        })
        .expect(200)
      const res = await api.get('docs/pushed', 'en-US').expect(200)
      expect(res.body.content).toEqual({ body: '<p>Pushed</p>' })
    })

    it('accepts exactly one of href and ref, and refuses the rest', async () => {
      const { api } = await articles()
      await api
        .put('docs/link-ok', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { more: { label: 'Contact', ref: 'support/contact' } },
        })
        .expect(200)

      for (const [value, message] of [
        [{}, 'A link needs either `href` or `ref`.'],
        [
          { href: 'https://x.test', ref: 'support/contact' },
          'A link needs either `href` or `ref`.',
        ],
        [{ href: 'javascript:x' }, 'Use an http, https, mailto or tel address.'],
        [{ ref: 'support/missing' }, 'No document at "support/missing".'],
        [{ ref: '_schemas/article' }, 'Reserved documents cannot be referenced.'],
      ] as const) {
        const res = await api
          .put('docs/link-bad', 'en-US', {
            type: 'json',
            schema: 'article',
            content: { more: value },
          })
          .expect(422)
        expect(res.body.fields).toEqual({ 'content.more': message })
      }
    })

    it('puts a link’s target in refs, guards the delete, and never inlines it', async () => {
      const { api, d, cookie, slug } = await articles()
      await api
        .put('docs/linked', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { more: { label: 'Contact', ref: 'support/contact' } },
        })
        .expect(200)

      const used = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/references/support/contact`)
        .set('Cookie', cookie)
        .expect(200)
      expect(used.body.usedBy).toEqual([
        expect.objectContaining({ key: 'docs/linked', locale: 'en-US', path: 'more' }),
      ])

      const refused = await api.del('support/contact', 'en-US').expect(409)
      expect(refused.body).toMatchObject({
        error: 'in_use',
        usedBy: [{ key: 'docs/linked', locale: 'en-US' }],
      })

      await api
        .publish([{ key: '_schemas/article' }, { key: 'support/contact' }, { key: 'docs/linked' }])
        .expect(200)
      const served = await d.content('docs/linked').expect(200)
      // A link wants the target's key for the site to route, not its body (§8.4).
      expect(served.body.content).toEqual({ more: { label: 'Contact', ref: 'support/contact' } })
      expect(served.body._meta.refs).toEqual([])
    })

    it('refuses a `_component` on a group, open or closed', async () => {
      const { api } = await articles()
      // `specs` is an inline object with no `additionalProperties: false`, so
      // ajv accepts the stray field and this rule is the only refusal.
      const open = await api
        .put('docs/stray', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { specs: { _component: 'specs', weight: '2kg' } },
        })
        .expect(422)
      expect(open.body.fields).toEqual({
        'content.specs._component': '`_component` names a component; this field is a group.',
      })

      // The closed one says the same thing, rather than ajv's "Unknown field".
      const shut = await api
        .put('docs/stray', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { blocks: [{ _component: 'block', prose: '<p>Hi</p>' }] },
        })
        .expect(422)
      expect(shut.body.fields).toEqual({
        'content.blocks.0._component': '`_component` names a component; this field is a group.',
      })

      // One answer for both mistakes: the stray and a genuine type error.
      const both = await api
        .put('docs/stray', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { specs: { _component: 'specs', weight: 2 } },
        })
        .expect(422)
      expect(both.body.fields).toEqual({
        'content.specs._component': '`_component` names a component; this field is a group.',
        'content.specs.weight': 'Must be a string.',
      })

      // The body's own root still carries it: that is what the injection is for.
      await api
        .put('docs/named', 'en-US', {
          type: 'json',
          schema: 'article',
          content: { _component: 'article', body: '<p>Hi</p>' },
        })
        .expect(200)
    })
  })

  describe('one descent per save', () => {
    /**
     * `level0` … `level5`, each embedding the next `n` times over.
     *
     * Six schemas and `n^5` leaf paths: the cheapest shape that tells a walk
     * per question apart from one walk, because the walk resolves a `$ref`
     * once per *path* it is reachable down.
     */
    function fan(levels: number, n: number): { name: string; content: unknown }[] {
      return Array.from({ length: levels + 1 }, (_, level) => ({
        name: `level${level}`,
        content:
          level === levels
            ? { type: 'object', properties: { leaf: { type: 'string' } } }
            : {
                type: 'object',
                properties: Object.fromEntries(
                  Array.from({ length: n }, (_, slot) => [
                    `s${slot}`,
                    { $ref: `level${level + 1}` },
                  ]),
                ),
              },
      }))
    }

    it('reads each schema once for the whole write, not once per question', async () => {
      const { api } = await fixture()
      for (const { name, content } of fan(5, 3).reverse()) {
        await api.put(`_schemas/${name}`, 'en-US', { type: 'json', content }).expect(200)
      }

      // `schemaIn` is the scoped read every other read funnels through. A save
      // asks the schema four questions — rich text paths, groups, link paths,
      // reference properties — plus the compile; the write's own batch cache is
      // the only thing that makes those one descent and one read per name.
      const schemas = app.get(SchemasService)
      const reads = jest.spyOn(schemas, 'schemaIn')
      try {
        await api
          .put('docs/deep', 'en-US', { type: 'json', schema: 'level0', content: {} })
          .expect(200)
        const names = reads.mock.calls.map(([, name]) => name)
        expect(new Set(names).size).toBe(6)
        // Once per name, for the whole write: uncached, the four descents alone
        // would resolve `level5` 243 times each.
        expect(names).toHaveLength(6)
      } finally {
        reads.mockRestore()
      }
    })
  })

  describe('a block list of two components', () => {
    /** Prose, a link and a reference to `cta`. */
    const QUOTE = {
      type: 'object',
      properties: {
        body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
        more: { type: 'object', 'x-quillet': { widget: 'link' } },
        meta: { type: 'object', properties: { note: { type: 'string' } } },
      },
      additionalProperties: false,
    }
    /** The same three names, meaning three different things. */
    const SNIPPET = {
      type: 'object',
      properties: {
        body: { type: 'string', 'x-quillet': { widget: 'code', language: 'html' } },
        more: { type: 'string' },
        meta: { $ref: 'cta' },
      },
      additionalProperties: false,
    }
    const DOC = {
      type: 'object',
      properties: {
        blocks: { type: 'array', items: { oneOf: [{ $ref: 'quote' }, { $ref: 'snippet' }] } },
      },
      additionalProperties: false,
    }

    async function listed(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await it.api.put('_schemas/quote', 'en-US', { type: 'json', content: QUOTE }).expect(200)
      await it.api.put('_schemas/snippet', 'en-US', { type: 'json', content: SNIPPET }).expect(200)
      await it.api.put('_schemas/doc', 'en-US', { type: 'json', content: DOC }).expect(200)
      return it
    }

    it('applies each component’s rules to its own blocks and nobody else’s', async () => {
      const { api } = await listed()
      const res = await api
        .put('docs/mixed', 'en-US', {
          type: 'json',
          schema: 'doc',
          content: {
            blocks: [
              {
                _component: 'quote',
                body: '<p onclick="steal()">Prose</p>',
                more: { label: 'Home', href: 'https://example.test' },
                meta: { note: 'a group' },
              },
              {
                // A `code` field at the same path as the quote's prose, holding
                // HTML source, and a plain string where the quote has a link.
                _component: 'snippet',
                body: '<div onclick="x">Source</div>',
                more: 'not a link',
                meta: { _component: 'cta', label: 'Go', link: { href: 'https://x.test' } },
              },
            ],
          },
        })
        .expect(200)
      expect(res.body.content.blocks[0].body).toBe('<p>Prose</p>')
      // Untouched: the author's source, at a path another component calls prose.
      expect(res.body.content.blocks[1].body).toBe('<div onclick="x">Source</div>')
      expect(res.body.content.blocks[1].more).toBe('not a link')
      // `snippet.meta` is a component and may name itself; `quote.meta` is a
      // group at the same path and may not.
      const stray = await api
        .put('docs/stray-block', 'en-US', {
          type: 'json',
          schema: 'doc',
          content: {
            blocks: [{ _component: 'quote', meta: { _component: 'quote', note: 'no' } }],
          },
        })
        .expect(422)
      expect(stray.body.fields).toEqual({
        'content.blocks.0.meta._component':
          '`_component` names a component; this field is a group.',
      })
    })

    it('makes a block say which component it is, and keeps a code field intact', async () => {
      const { api } = await listed()
      // Unnamed, in a list of two: refused at the block itself, because the
      // block is the control that has to say (§4.2).
      const unnamed = await api
        .put('docs/unnamed', 'en-US', {
          type: 'json',
          schema: 'doc',
          content: { blocks: [{ body: '<div onclick="x">Source</div>' }] },
        })
        .expect(422)
      expect(unnamed.body.fields['content.blocks.0']).toBe('Say which component this block is.')
      // Refused means nothing was stored, so the concern this closes — a
      // `code` field sanitised by the union of the branches, before the hash,
      // with no error — has no body to happen to.
      await api.get('docs/unnamed', 'en-US').expect(404)

      // Named, and the source survives exactly as written.
      const named = await api
        .put('docs/unnamed', 'en-US', {
          type: 'json',
          schema: 'doc',
          content: { blocks: [{ _component: 'snippet', body: '<div onclick="x">Source</div>' }] },
        })
        .expect(200)
      expect(named.body.content.blocks[0].body).toBe('<div onclick="x">Source</div>')
      const stored = await api.get('docs/unnamed', 'en-US').expect(200)
      expect(stored.body.content.blocks[0].body).toBe('<div onclick="x">Source</div>')
    })

    it('refuses a `oneOf` of anything but components, wherever it sits', async () => {
      const { api } = await fixture()
      // Accepted before this rule, and invisible to every gate once it was:
      // the walk cannot say which branch a body is under, so the field's rich
      // text was never sanitised and its `<script>` was served verbatim.
      const inline = await api
        .put('_schemas/picker', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              pick: {
                oneOf: [
                  {
                    type: 'object',
                    properties: { prose: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
                  },
                  { type: 'object', properties: { n: { type: 'number' } } },
                ],
              },
            },
          },
        })
        .expect(422)
      expect(inline.body.fields).toEqual({
        'content.properties.pick.oneOf.0': 'A block list may only list components by name.',
        'content.properties.pick.oneOf.1': 'A block list may only list components by name.',
      })

      // A `oneOf` of components in the same position is fine, and its rules
      // apply per branch like a block list's do.
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('_schemas/picker', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { pick: { oneOf: [{ $ref: 'cta' }] } },
            additionalProperties: false,
          },
        })
        .expect(200)
    })

    it('refuses every shape the walk cannot see, `anyOf` included', async () => {
      const { api } = await fixture()
      // The `oneOf` gate closed one keyword; this is the class. A rich text
      // field under an `anyOf` was saved, published and delivered with its
      // `<script>` intact, because the walk never went through the keyword and
      // so never reported the field at all.
      const anyOf = await api
        .put('_schemas/picky', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              pick: { anyOf: [{ type: 'string', 'x-quillet': { widget: 'richtext' } }] },
            },
          },
        })
        .expect(422)
      expect(anyOf.body.fields).toEqual({
        'content.properties.pick.anyOf': 'Schemas using anyOf are not editable as a form yet.',
      })
      // Nothing was stored, so there is no schema to bind a body to and
      // nothing reaches publish or delivery.
      await api.get('_schemas/picky', 'en-US').expect(404)

      for (const [keyword, value] of [
        ['allOf', [{ type: 'string' }]],
        ['not', { type: 'null' }],
        ['if', { type: 'string' }],
        ['contains', { type: 'string' }],
        ['propertyNames', { maxLength: 4 }],
        ['patternProperties', { '^a': { type: 'string' } }],
        ['unevaluatedProperties', false],
        ['dependentRequired', { a: ['b'] }],
      ] as const) {
        const res = await api
          .put('_schemas/picky', 'en-US', {
            type: 'json',
            content: { type: 'object', properties: { pick: { [keyword]: value } } },
          })
          .expect(422)
        expect(res.body.fields[`content.properties.pick.${keyword}`]).toBe(
          `Schemas using ${keyword} are not editable as a form yet.`,
        )
      }
    })

    it('leaves the marker optional in a list of one component', async () => {
      const { api } = await fixture()
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('_schemas/one', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } } },
            additionalProperties: false,
          },
        })
        .expect(200)
      // Every block in it is a `cta`, so there is nothing a marker would say.
      await api
        .put('docs/one', 'en-US', {
          type: 'json',
          schema: 'one',
          content: { blocks: [{ label: 'Go', link: { href: 'https://x.test' } }] },
        })
        .expect(200)
    })

    it('refuses a link only where the component declares one', async () => {
      const { api } = await listed()
      const res = await api
        .put('docs/bad-link', 'en-US', {
          type: 'json',
          schema: 'doc',
          content: { blocks: [{ _component: 'quote', more: { href: 'javascript:x' } }] },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.blocks.0.more': 'Use an http, https, mailto or tel address.',
      })
    })
  })

  describe('publish is the second gate', () => {
    /** `body` as plain text, which a later edit turns into rich text. */
    const PLAIN = {
      type: 'object',
      properties: {
        body: { type: 'string' },
        more: { type: 'object', 'x-quillet': { widget: 'link' } },
      },
      additionalProperties: false,
    }
    const RICH = {
      type: 'object',
      properties: {
        body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
        more: { type: 'object', 'x-quillet': { widget: 'link' } },
      },
      additionalProperties: false,
    }

    it('sanitises a body whose field became rich text after it was saved', async () => {
      const { api, d } = await fixture()
      await api.put('_schemas/post', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      const saved = await api
        .put('posts/a', 'en-US', {
          type: 'json',
          schema: 'post',
          content: { body: '<p onclick="steal()">Hi</p>' },
        })
        .expect(200)
      // Stored as written: under the schema in force at the time, it was text.
      expect(saved.body.content.body).toBe('<p onclick="steal()">Hi</p>')

      await api.put('_schemas/post', 'en-US', { type: 'json', content: RICH }).expect(200)
      await api.publish([{ key: '_schemas/post' }, { key: 'posts/a' }]).expect(200)

      // Sanitised on the way live, and the hash taken over what is stored.
      const served = await d.content('posts/a').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hi</p>' })
      const after = await api.get('posts/a', 'en-US').expect(200)
      expect(after.body.content).toEqual({ body: '<p>Hi</p>' })
      expect(after.body.contentHash).not.toBe(saved.body.contentHash)

      // Idempotent: a second publish changes nothing.
      await api.publish([{ key: 'posts/a' }]).expect(200)
      const again = await api.get('posts/a', 'en-US').expect(200)
      expect(again.body.contentHash).toBe(after.body.contentHash)
      expect(again.body.version).toBe(after.body.version)
    })

    it('relabels the instance it rewrites, rather than leaving a stale preview', async () => {
      const { api } = await fixture()
      const plain = { ...PLAIN, 'x-quillet': { preview: 'body' } }
      const rich = { ...RICH, 'x-quillet': { preview: 'body' } }
      await api.put('_schemas/post', 'en-US', { type: 'json', content: plain }).expect(200)
      const saved = await api
        .put('posts/c', 'en-US', {
          type: 'json',
          schema: 'post',
          content: { body: '<p onclick="steal()">Hi</p>' },
        })
        .expect(200)
      expect(saved.body.preview).toBe('<p onclick="steal()">Hi</p>')

      await api.put('_schemas/post', 'en-US', { type: 'json', content: rich }).expect(200)
      await api.publish([{ key: '_schemas/post' }, { key: 'posts/c' }]).expect(200)

      // The label is derived from the body, and publish has just rewritten the
      // body: a preview naming markup the stored version no longer holds is a
      // row labelled out of a body that is gone.
      const after = await api.get('posts/c', 'en-US').expect(200)
      expect(after.body.content).toEqual({ body: '<p>Hi</p>' })
      expect(after.body.preview).toBe('<p>Hi</p>')
      const listed = await api.list({ prefix: 'posts/' }).expect(200)
      expect(listed.body.items).toEqual([expect.objectContaining({ preview: '<p>Hi</p>' })])
    })

    it('refuses a publish whose link target is not live yet', async () => {
      const { api } = await fixture()
      await api.put('_schemas/post', 'en-US', { type: 'json', content: RICH }).expect(200)
      await api.put('support/contact', 'en-US', { type: 'json', content: { x: 1 } }).expect(200)
      await api
        .put('posts/b', 'en-US', {
          type: 'json',
          schema: 'post',
          content: { more: { label: 'Contact', ref: 'support/contact' } },
        })
        .expect(200)

      const refused = await api.publish([{ key: '_schemas/post' }, { key: 'posts/b' }]).expect(422)
      expect(refused.body.fields).toEqual({
        'documents.1.content.more': 'Publish "support/contact" first.',
      })

      // Together is one decision, which is what the batch is for.
      await api
        .publish([{ key: '_schemas/post' }, { key: 'support/contact' }, { key: 'posts/b' }])
        .expect(200)
    })
  })

  describe('a schema binds a key, not a locale', () => {
    /** One schema carrying all three rules: sanitise, validate, check a ref. */
    const NOTE = {
      type: 'object',
      properties: {
        body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
        count: { type: 'integer' },
        more: { type: 'object', 'x-quillet': { widget: 'link' } },
      },
      additionalProperties: false,
    }

    /** `notes/one` bound by its own `schema:`, in the default locale only. */
    async function notes(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it.api.put('support/contact', 'en-US', { type: 'json', content: { x: 1 } }).expect(200)
      await it.api
        .put('notes/one', 'en-US', { type: 'json', schema: 'note', content: { body: '<p>Hi</p>' } })
        .expect(200)
      return it
    }

    it('sanitises a translation saved without `schema:` on the wire', async () => {
      const { api } = await notes()
      const res = await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          content: { body: '<p onclick="steal()">Hallo<script>steal()</script></p>' },
        })
        .expect(200)
      expect(res.body.content).toEqual({ body: '<p>Hallo</p>' })
      // The row names nothing of its own: the binding is the key's.
      expect(res.body.schema).toBeNull()
    })

    it('keeps a translation bound when the row that binds it is deleted', async () => {
      const { api, d } = await notes()
      const dirty = '<p onclick="steal()">Hallo<script>steal()</script></p>'
      await api.put('notes/one', 'de-DE', { type: 'json', content: { body: dirty } }).expect(200)

      // The binding is the KEY's, and the default locale's row is where it is
      // written down. Deleting that row must not quietly take it away: a body
      // sanitised a moment before would be stored raw on its next save, served
      // raw, and the component would become deletable underneath it.
      await api.del('notes/one', 'en-US').expect(204)

      const res = await api
        .put('notes/one', 'de-DE', { type: 'json', content: { body: dirty } })
        .expect(200)
      expect(res.body.content).toEqual({ body: '<p>Hallo</p>' })
      // Stamped onto the row, so nothing is resolving through a row that is
      // no longer there.
      expect(res.body.schema).toBe('note')
      expect(res.body.effectiveSchema).toBe('note')
      expect(res.body.schemaSource).toBe('document')

      // And the component is still in use, which §8.5 is about.
      const refused = await api.del('_schemas/note', 'en-US').expect(409)
      expect(refused.body.usedBy).toEqual([{ key: 'notes/one', locale: 'de-DE' }])

      await api
        .publish([{ key: '_schemas/note' }, { key: 'notes/one', locale: 'de-DE' }])
        .expect(200)
      const served = await d.content('notes/one', { locale: 'de-DE' }).expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    it('rebinds and deletes in one transaction, or does neither', async () => {
      const { api } = await notes()
      await api
        .put('notes/one', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)

      // The delete stamps the key's binding onto its translations and then
      // marks the row deleted. Two writes, one decision: a stamp that lands
      // without its delete would rebind rows nothing asked to rebind, and —
      // when the single route held no session — a write landing between them
      // was never stamped at all.
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      const save = jest
        .spyOn(documents.prototype as unknown as { save: () => Promise<unknown> }, 'save')
        .mockRejectedValueOnce(new Error('the delete could not be written'))
      try {
        await api.del('notes/one', 'en-US').expect(500)
      } finally {
        save.mockRestore()
      }

      // Neither half is in the database: the row is still there, and still the
      // only place the key's binding is written down.
      expect((await api.get('notes/one', 'en-US').expect(200)).body.schema).toBe('note')
      const translation = await api.get('notes/one', 'de-DE').expect(200)
      expect(translation.body.schema).toBeNull()
      expect(translation.body.schemaSource).toBe('key')
    })

    it('binds a translation written after the binding row was deleted', async () => {
      const { api, d } = await fixture(['en-US', 'de-DE', 'fr-FR'])
      const dirty = '<p onclick="steal()">Hallo<script>steal()</script></p>'
      await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await api
        .put('notes/two', 'en-US', { type: 'json', schema: 'note', content: { body: '<p>Hi</p>' } })
        .expect(200)
      await api
        .put('notes/two', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)
      await api.del('notes/two', 'en-US').expect(204)

      // The key is still bound — the translation that was already there says
      // so, and the component cannot be deleted while it is.
      expect((await api.get('notes/two', 'de-DE').expect(200)).body).toMatchObject({
        effectiveSchema: 'note',
      })

      // So a locale this key has never held must be bound by it too. Stamping
      // the rows that existed cannot reach this one: the binding itself has to
      // survive the delete, which is what reading the deleted row gives it.
      const res = await api.put('notes/two', 'fr-FR', { type: 'json', content: { body: dirty } })
      expect(res.status).toBe(200)
      expect(res.body.content).toEqual({ body: '<p>Hallo</p>' })
      expect(res.body.schema).toBeNull()
      expect(res.body.effectiveSchema).toBe('note')
      // The key's, not this row's own: nothing stamped it.
      expect(res.body.schemaSource).toBe('key')

      // And it counts as an instance, so the component is still in use.
      const refused = await api.del('_schemas/note', 'en-US').expect(409)
      expect(refused.body.usedBy).toEqual([
        { key: 'notes/two', locale: 'de-DE' },
        { key: 'notes/two', locale: 'fr-FR' },
      ])

      await api
        .publish([{ key: '_schemas/note' }, { key: 'notes/two', locale: 'fr-FR' }])
        .expect(200)
      const served = await d.content('notes/two', { locale: 'fr-FR' }).expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    it('leaves an unbound key alone: there was nothing to stamp', async () => {
      const { api } = await notes()
      await api.put('plain/x', 'en-US', { type: 'json', content: { a: 1 } }).expect(200)
      await api.put('plain/x', 'de-DE', { type: 'json', content: { a: 2 } }).expect(200)
      await api.del('plain/x', 'en-US').expect(204)
      const res = await api.get('plain/x', 'de-DE').expect(200)
      expect(res.body.schema).toBeNull()
      expect(res.body.effectiveSchema).toBeNull()
    })

    it('stamps the binding on a push that deletes the default locale’s row', async () => {
      const { api, cli } = await notes()
      await api.put('notes/one', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
      await cli
        .bulk({ documents: [], deletions: [{ key: 'notes/one', locale: 'en-US' }] })
        .expect(200)
      const res = await api.get('notes/one', 'de-DE').expect(200)
      expect(res.body.schema).toBe('note')
    })

    it('validates such a translation against the key’s schema', async () => {
      const { api } = await notes()
      const res = await api
        .put('notes/one', 'de-DE', { type: 'json', content: { count: 'zwei' } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.count': 'Must be an integer.' })
    })

    it('reference-checks such a translation against the key’s schema', async () => {
      const { api } = await notes()
      const res = await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          content: { more: { label: 'Kontakt', ref: 'support/missing' } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.more': 'No document at "support/missing".' })
    })

    it('sanitises and checks such a translation on publish too', async () => {
      const { api, d, projectId, envId } = await notes()
      // Straight through the models: the save is what refuses this now, so a
      // body that never met it is the only way to reach the publish gate.
      await seedDocument(app, {
        projectId,
        envId,
        key: 'notes/one',
        locale: 'de-DE',
        content: { body: '<p onclick="steal()">Hallo</p>', more: { ref: 'support/missing' } },
      })
      const refused = await api
        .publish([
          { key: '_schemas/note' },
          { key: 'support/contact' },
          { key: 'notes/one', locale: 'en-US' },
          { key: 'notes/one', locale: 'de-DE' },
        ])
        .expect(422)
      expect(refused.body.fields).toEqual({
        'documents.3.content.more': 'No document at "support/missing".',
      })

      await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          content: { body: '<p onclick="steal()">Hallo</p>' },
        })
        .expect(200)
      await api
        .publish([
          { key: '_schemas/note' },
          { key: 'support/contact' },
          { key: 'notes/one', locale: 'en-US' },
          { key: 'notes/one', locale: 'de-DE' },
        ])
        .expect(200)
      const served = await d.content('notes/one', { locale: 'de-DE' }).expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    it('binds a translation pushed in the same batch as its default locale', async () => {
      const { api, cli } = await notes()
      await cli
        .bulk({
          documents: [
            {
              key: 'notes/two',
              locale: 'en-US',
              type: 'json',
              schema: 'note',
              content: { body: '<p>Hi</p>' },
            },
            {
              key: 'notes/two',
              locale: 'de-DE',
              type: 'json',
              content: { body: '<p onclick="steal()">Hallo</p>' },
            },
          ],
        })
        .expect(200)
      const stored = await api.get('notes/two', 'de-DE').expect(200)
      expect(stored.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    /**
     * Whether one `find` is the binding read: a set of keys in the default
     * locale, narrowed to json.
     *
     * The folder-settings read has the same shape without the `type`, which is
     * what tells the two apart — and what makes "one query for the page" a
     * countable claim rather than a hopeful one.
     */
    function isBindingRead(filter: unknown): boolean {
      const where = filter as { type?: unknown; locale?: unknown; key?: { $in?: unknown } }
      return where?.type === 'json' && where?.locale === 'en-US' && Array.isArray(where.key?.$in)
    }

    it('reports the key’s schema on every read of a translation, in one query', async () => {
      const { api, d } = await notes()
      await api
        .put('notes/one', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)
      await api
        .put('notes/two', 'en-US', {
          type: 'json',
          schema: 'note',
          content: { body: '<p>Two</p>' },
        })
        .expect(200)
      await api
        .put('notes/two', 'de-DE', { type: 'json', content: { body: '<p>Zwei</p>' } })
        .expect(200)

      // The single read: what the dashboard renders a form from.
      const one = await api.get('notes/one', 'de-DE').expect(200)
      expect([one.body.schema, one.body.effectiveSchema, one.body.schemaSource]).toEqual([
        null,
        'note',
        'key',
      ])

      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      const find = jest.spyOn(documents, 'find')
      const list = await api.list({ prefix: 'notes/', locale: 'de-DE' }).expect(200)
      const reads = find.mock.calls.filter(([filter]) => isBindingRead(filter))
      find.mockRestore()
      // One query for the page, whatever it holds.
      expect(reads).toHaveLength(1)
      expect(
        list.body.items.map((item: { key: string; effectiveSchema: string | null }) => [
          item.key,
          item.effectiveSchema,
        ]),
      ).toEqual([
        ['notes/one', 'note'],
        ['notes/two', 'note'],
      ])

      // And delivery's listing says the same thing about what it serves.
      await api
        .publish([
          { key: '_schemas/note' },
          { key: 'support/contact' },
          { key: 'notes/one', locale: 'en-US' },
          { key: 'notes/one', locale: 'de-DE' },
          { key: 'notes/two', locale: 'en-US' },
          { key: 'notes/two', locale: 'de-DE' },
        ])
        .expect(200)
      const served = await d.list({ prefix: 'notes/', locale: 'de-DE' }).expect(200)
      expect(
        served.body.items.map((item: { key: string; schema: string | null }) => [
          item.key,
          item.schema,
        ]),
      ).toEqual([
        ['notes/one', 'note'],
        ['notes/two', 'note'],
      ])
    })

    it('says which of the three places a binding came from', async () => {
      const { api } = await notes()
      await api
        .put('notes/one', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)
      // Inherited from the default locale's row: the key names it, this row
      // does not — which is what a translator has to be told, and what
      // `document` cannot say without meaning two different things.
      const inherited = await api.get('notes/one', 'de-DE').expect(200)
      expect([inherited.body.schema, inherited.body.schemaSource]).toEqual([null, 'key'])

      // The row that names it keeps `document`.
      const named = await api.get('notes/one', 'en-US').expect(200)
      expect([named.body.schema, named.body.schemaSource]).toEqual(['note', 'document'])

      // And the listing says the same thing about every row of the page.
      const listed = await api.list({ prefix: 'notes/' }).expect(200)
      expect(
        listed.body.items.map((item: { locale: string; schemaSource: string | null }) => [
          item.locale,
          item.schemaSource,
        ]),
      ).toEqual([
        ['de-DE', 'key'],
        ['en-US', 'document'],
      ])

      // A translation that names its own is the document's too.
      const own = await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          schema: 'note',
          content: { body: '<p>Hallo</p>' },
        })
        .expect(200)
      expect([own.body.schema, own.body.schemaSource]).toEqual(['note', 'document'])

      // And a folder default is still a folder's, in either locale.
      await api
        .put('inherited/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      const byFolder = await api
        .put('inherited/a', 'en-US', { type: 'json', content: { body: '<p>Hi</p>' } })
        .expect(200)
      expect([byFolder.body.schema, byFolder.body.schemaSource]).toEqual([null, 'folder'])
      const translated = await api
        .put('inherited/a', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)
      expect([translated.body.schema, translated.body.schemaSource]).toEqual([null, 'folder'])
    })

    it('finds a link written in such a translation', async () => {
      const { api, cookie, slug } = await notes()
      await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          content: { more: { label: 'Kontakt', ref: 'support/contact' } },
        })
        .expect(200)
      // A link is a pointer the *schema* marks, so the referrer's binding is
      // what finds it — and a translation's binding is its key's.
      const res = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/references/support/contact`)
        .set('Cookie', cookie)
        .expect(200)
      expect(res.body.usedBy).toEqual([
        { key: 'notes/one', locale: 'de-DE', path: 'more', preview: null },
      ])
    })

    it('accepts a reference to a translated target, in either locale', async () => {
      const { api } = await notes()
      // A typed reference: the target has to *be* a `note`, and the target's
      // translation names no schema of its own.
      await api
        .put('_schemas/board', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { pinned: { type: 'object', 'x-quillet': { ref: 'note' } } },
            additionalProperties: false,
          },
        })
        .expect(200)
      await api
        .put('notes/one', 'de-DE', { type: 'json', content: { body: '<p>Hallo</p>' } })
        .expect(200)

      const body = { type: 'json', schema: 'board', content: { pinned: { $ref: 'notes/one' } } }
      await api.put('boards/a', 'en-US', body).expect(200)
      // The same body as a translation: the target is looked up in *this*
      // locale first, and that row names nothing — the binding is its key's.
      await api.put('boards/a', 'de-DE', { type: 'json', content: body.content }).expect(200)

      // And a link's `ref` goes through the same check.
      await api
        .put('notes/one', 'de-DE', {
          type: 'json',
          content: { more: { label: 'Kontakt', ref: 'support/contact' } },
        })
        .expect(200)
    })
  })

  describe('shared fields', () => {
    const PRODUCT = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        sku: { type: 'string', pattern: '^[A-Z]-[0-9]$', 'x-quillet': { translatable: false } },
        specs: {
          type: 'object',
          properties: {
            weight: { type: 'string', 'x-quillet': { translatable: false } },
            note: { type: 'string' },
          },
          additionalProperties: false,
        },
        sizes: {
          type: 'array',
          items: { type: 'string', 'x-quillet': { translatable: false } },
        },
        // A pointer path: one path whose value is an object.
        more: { type: 'object', 'x-quillet': { widget: 'link', translatable: false } },
      },
      required: ['name', 'sku'],
      additionalProperties: false,
    }

    async function products(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/product', 'en-US', { type: 'json', content: PRODUCT }).expect(200)
      await it.api
        .put('shop/chair', 'en-US', {
          type: 'json',
          schema: 'product',
          content: {
            name: 'Chair',
            sku: 'A-1',
            specs: { weight: '4kg', note: 'Oak' },
            sizes: ['S', 'M'],
            more: { label: 'Shop', href: 'https://shop.test' },
          },
        })
        .expect(200)
      return it
    }

    it('refuses a shared path in a translation, at its own path', async () => {
      const { api } = await products()
      const res = await api
        .put('shop/chair', 'de-DE', {
          type: 'json',
          content: {
            name: 'Stuhl',
            sku: 'B-2',
            specs: { weight: '9kg' },
            more: { label: 'Kaufen', href: 'https://shop.test/de' },
          },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.more': 'This field is shared across locales; edit it in `en-US`.',
        'content.sku': 'This field is shared across locales; edit it in `en-US`.',
        'content.specs.weight': 'This field is shared across locales; edit it in `en-US`.',
      })
    })

    it('accepts the translation without them, and merges the base in', async () => {
      const { api, d } = await products()
      await api
        .put('shop/chair', 'de-DE', {
          type: 'json',
          content: { name: 'Stuhl', specs: { note: 'Eiche' } },
        })
        .expect(200)
      await api
        .publish([
          { key: '_schemas/product' },
          { key: 'shop/chair', locale: 'en-US' },
          { key: 'shop/chair', locale: 'de-DE' },
        ])
        .expect(200)

      const served = await d.content('shop/chair', { locale: 'de-DE' }).expect(200)
      expect(served.body.content).toEqual({
        name: 'Stuhl',
        sku: 'A-1',
        specs: { weight: '4kg', note: 'Eiche' },
        sizes: ['S', 'M'],
        // Whole, rather than field by field: a link is one shared path.
        more: { label: 'Shop', href: 'https://shop.test' },
      })
      // Shared is not untranslated: `sku` and `specs.weight` are not fallbacks,
      // and `sizes`, which the translation does not hold, is.
      expect(served.body._meta.fallbacks).toEqual(['sizes'])
      expect(served.body._meta.fallbackLocale).toBe('en-US')
    })

    it('takes the base at a shared path even for a body stored before the flag', async () => {
      const { api, d, projectId, envId } = await products()
      // Straight through the models, which is the only way to hold one now.
      await seedDocument(app, {
        projectId,
        envId,
        key: 'shop/desk',
        locale: 'en-US',
        content: { name: 'Desk', sku: 'D-1' },
      })
      await seedDocument(app, {
        projectId,
        envId,
        key: 'shop/desk',
        locale: 'de-DE',
        content: { name: 'Tisch', sku: 'IGNORED' },
      })
      await api
        .put('shop/_index', 'en-US', { type: 'json', content: { defaultSchema: 'product' } })
        .expect(200)
      await api
        .publish([
          { key: '_schemas/product' },
          { key: 'shop/desk', locale: 'en-US' },
          { key: 'shop/desk', locale: 'de-DE' },
        ])
        .expect(200)

      const served = await d.content('shop/desk', { locale: 'de-DE' }).expect(200)
      expect(served.body.content).toEqual({ name: 'Tisch', sku: 'D-1' })
      expect(served.body._meta.fallbacks).toEqual([])
    })

    it('is inert inside an array: the translation’s list is the translation’s', async () => {
      const { api, d } = await products()
      await api
        .put('shop/chair', 'de-DE', { type: 'json', content: { name: 'Stuhl', sizes: ['L'] } })
        .expect(200)
      await api
        .publish([
          { key: '_schemas/product' },
          { key: 'shop/chair', locale: 'en-US' },
          { key: 'shop/chair', locale: 'de-DE' },
        ])
        .expect(200)
      const served = await d.content('shop/chair', { locale: 'de-DE' }).expect(200)
      expect(served.body.content.sizes).toEqual(['L'])
    })

    it('refuses the same thing in a push, and reports it per entry', async () => {
      const { api, cli } = await products()
      const res = await cli
        .bulk({
          documents: [
            {
              key: 'shop/chair',
              locale: 'de-DE',
              type: 'json',
              content: { name: 'Stuhl', sku: 'B-2' },
            },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.content.sku': 'This field is shared across locales; edit it in `en-US`.',
      })
      await api.get('shop/chair', 'de-DE').expect(404)
    })

    it('agrees with the validate action', async () => {
      const { api, cookie, slug, projectId, envId } = await products()
      await api.put('shop/chair', 'de-DE', { type: 'json', content: { name: 'Stuhl' } }).expect(200)
      // A translation that *holds* a shared value, which only a body stored
      // before the flag can do — and one the pattern refuses, so the answer
      // says which locale's value the report measured.
      await seedDocument(app, {
        projectId,
        envId,
        key: 'shop/lamp',
        locale: 'en-US',
        content: { name: 'Lamp', sku: 'L-1' },
      })
      await seedDocument(app, {
        projectId,
        envId,
        key: 'shop/lamp',
        locale: 'de-DE',
        content: { name: 'Lampe', sku: 'nope' },
      })
      await api
        .put('shop/_index', 'en-US', { type: 'json', content: { defaultSchema: 'product' } })
        .expect(200)

      const report = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/product/validate`)
        .set('Cookie', cookie)
        .expect(200)
      expect(report.body.results).toEqual(
        expect.arrayContaining([
          // `sku` is required and the translation does not hold it; the shared
          // rule is what supplies it, so the translation is valid rather than
          // "Missing" — and the binding comes from the key, not from the row.
          expect.objectContaining({ key: 'shop/chair', locale: 'de-DE', valid: true, fields: {} }),
          // The base's value decides, not the stored one.
          expect.objectContaining({ key: 'shop/lamp', locale: 'de-DE', valid: true, fields: {} }),
        ]),
      )
    })
  })

  describe('one schema read per delivery request', () => {
    /** A body with a shared field, so the resolver has to ask about it. */
    const SHARED = (extra: Record<string, unknown> = {}) => ({
      type: 'object',
      properties: {
        body: { type: 'string' },
        sku: { type: 'string', 'x-quillet': { translatable: false } },
        ...extra,
      },
      additionalProperties: false,
    })

    it('reads each schema once for the whole inline, not once per document', async () => {
      const { api, d } = await fixture()
      // Three names over seven documents, two levels deep: `page` → `card` →
      // `bit`. The read is per `(mode, name)`, so the count tells one cache for
      // the request apart from one per document.
      await api.put('_schemas/bit', 'en-US', { type: 'json', content: SHARED() }).expect(200)
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: SHARED({ bit: { type: 'object' } }),
        })
        .expect(200)
      await api
        .put('_schemas/page', 'en-US', {
          type: 'json',
          content: SHARED({
            a: { type: 'object' },
            b: { type: 'object' },
            c: { type: 'object' },
          }),
        })
        .expect(200)

      // The default locale carries the shared `sku`; the translation does not,
      // which is the only way it may be written (§5).
      const both = async (key: string, schema: string, content: Record<string, unknown>) => {
        await api
          .put(key, 'en-US', { type: 'json', schema, content: { ...content, sku: `sku ${key}` } })
          .expect(200)
        // No `schema:` on the translation, which is what the CLI writes.
        await api.put(key, 'de-DE', { type: 'json', content }).expect(200)
      }
      for (const n of [1, 2, 3]) {
        await both(`bits/${n}`, 'bit', { body: `bit ${n}` })
        await both(`cards/${n}`, 'card', { body: `card ${n}`, bit: { $ref: `bits/${n}` } })
      }
      await both('pages/home', 'page', {
        body: 'home',
        a: { $ref: 'cards/1' },
        b: { $ref: 'cards/2' },
        c: { $ref: 'cards/3' },
      })
      await api
        .publish([
          { key: '_schemas/bit' },
          { key: '_schemas/card' },
          { key: '_schemas/page' },
          ...[1, 2, 3].flatMap((n) => [
            { key: `bits/${n}`, locale: 'en-US' },
            { key: `bits/${n}`, locale: 'de-DE' },
            { key: `cards/${n}`, locale: 'en-US' },
            { key: `cards/${n}`, locale: 'de-DE' },
          ]),
          { key: 'pages/home', locale: 'en-US' },
          { key: 'pages/home', locale: 'de-DE' },
        ])
        .expect(200)

      // `schemaIn` is the scoped read every other read funnels through.
      const schemas = app.get(SchemasService)
      const reads = jest.spyOn(schemas, 'schemaIn')
      try {
        const served = await d.content('pages/home', { locale: 'de-DE', refs: 2 }).expect(200)
        // The shared field of an *inlined* document comes from its own default
        // locale, and is not a fallback of the page that holds it.
        expect(served.body.content.a.sku).toBe('sku cards/1')
        expect(served.body.content.a.bit.sku).toBe('sku bits/1')
        expect(served.body._meta.fallbacks).toEqual([])
        const names = reads.mock.calls.map(([, name]) => name)
        // Three names, once each, for seven documents' worth of merging.
        expect([...new Set(names)].sort()).toEqual(['bit', 'card', 'page'])
        expect(names).toHaveLength(3)
      } finally {
        reads.mockRestore()
      }
    })

    it('reads each folder once for the whole inline, not once per document', async () => {
      const { api, d } = await fixture()
      // The same seven documents, bound by their folder's `_index` rather than
      // by a `schema:` of their own — which is the binding a CLI push writes,
      // and the one that costs a second read. The answer is a property of the
      // folder, so seven documents in three folders are three questions.
      await api.put('_schemas/bit', 'en-US', { type: 'json', content: SHARED() }).expect(200)
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: SHARED({ bit: { type: 'object' } }),
        })
        .expect(200)
      await api
        .put('_schemas/page', 'en-US', {
          type: 'json',
          content: SHARED({
            a: { type: 'object' },
            b: { type: 'object' },
            c: { type: 'object' },
          }),
        })
        .expect(200)
      for (const [folder, schema] of [
        ['bits', 'bit'],
        ['cards', 'card'],
        ['pages', 'page'],
      ]) {
        await api
          .put(`${folder}/_index`, 'en-US', { type: 'json', content: { defaultSchema: schema } })
          .expect(200)
      }

      const both = async (key: string, content: Record<string, unknown>) => {
        await api
          .put(key, 'en-US', { type: 'json', content: { ...content, sku: `sku ${key}` } })
          .expect(200)
        await api.put(key, 'de-DE', { type: 'json', content }).expect(200)
      }
      for (const n of [1, 2, 3]) {
        await both(`bits/${n}`, { body: `bit ${n}` })
        await both(`cards/${n}`, { body: `card ${n}`, bit: { $ref: `bits/${n}` } })
      }
      await both('pages/home', {
        body: 'home',
        a: { $ref: 'cards/1' },
        b: { $ref: 'cards/2' },
        c: { $ref: 'cards/3' },
      })
      await api
        .publish([
          { key: '_schemas/bit' },
          { key: '_schemas/card' },
          { key: '_schemas/page' },
          ...[1, 2, 3].flatMap((n) => [
            { key: `bits/${n}`, locale: 'en-US' },
            { key: `bits/${n}`, locale: 'de-DE' },
            { key: `cards/${n}`, locale: 'en-US' },
            { key: `cards/${n}`, locale: 'de-DE' },
          ]),
          { key: 'pages/home', locale: 'en-US' },
          { key: 'pages/home', locale: 'de-DE' },
        ])
        .expect(200)

      const folders = app.get(FoldersService)
      const reads = jest.spyOn(folders, 'effectiveSettingsFor')
      try {
        const served = await d.content('pages/home', { locale: 'de-DE', refs: 2 }).expect(200)
        expect(served.body.content.a.sku).toBe('sku cards/1')
        expect(served.body.content.a.bit.sku).toBe('sku bits/1')
        // Three folders, once each — not one read per document merged.
        const asked = reads.mock.calls.map(([, , keys]) => keys).flat()
        expect(asked).toHaveLength(3)
      } finally {
        reads.mockRestore()
      }
    })
  })
  describe('preview and the component listing', () => {
    async function library(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      return it
    }

    it('derives a preview on save and carries it on the view, the listing and the references', async () => {
      const { api, cookie, slug } = await library()
      const saved = await api
        .put('blocks/a', 'en-US', {
          type: 'json',
          schema: 'hero',
          content: { headline: '  Everything is 20% off  ' },
        })
        .expect(200)
      expect(saved.body.preview).toBe('Everything is 20% off')

      const read = await api.get('blocks/a', 'en-US').expect(200)
      expect(read.body.preview).toBe('Everything is 20% off')

      const listed = await api.list({ prefix: 'blocks/' }).expect(200)
      expect(listed.body.items).toEqual([
        expect.objectContaining({ key: 'blocks/a', preview: 'Everything is 20% off' }),
      ])

      const report = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/schemas/hero/validate`)
        .set('Cookie', cookie)
        .expect(200)
      expect(report.body.results).toEqual([
        expect.objectContaining({ key: 'blocks/a', preview: 'Everything is 20% off' }),
      ])

      // And the panel that says who points at it names the referrer by its own
      // label rather than by its key.
      await api
        .put('_schemas/card', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            title: 'Card',
            properties: {
              headline: { type: 'string' },
              target: { type: 'object', 'x-quillet': { ref: 'hero' } },
            },
            required: ['headline'],
            additionalProperties: false,
            'x-quillet': { preview: 'headline', order: ['headline', 'target'] },
          },
        })
        .expect(200)
      await api
        .put('pages/home', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { headline: 'The landing page', target: { $ref: 'blocks/a' } },
        })
        .expect(200)
      const used = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/references/blocks/a`)
        .set('Cookie', cookie)
        .expect(200)
      expect(used.body.usedBy).toEqual([
        { key: 'pages/home', locale: 'en-US', path: 'target', preview: 'The landing page' },
      ])
    })

    it('answers null where the field is empty, absent or not text, and cuts at 120', async () => {
      const { api } = await library()
      const empty = await api
        .put('blocks/b', 'en-US', { type: 'json', schema: 'hero', content: { headline: '' } })
        .expect(200)
      expect(empty.body.preview).toBeNull()

      const long = await api
        .put('blocks/c', 'en-US', {
          type: 'json',
          schema: 'hero',
          content: { headline: 'x'.repeat(200) },
        })
        .expect(200)
      expect(long.body.preview).toHaveLength(120)

      // No schema, no preview.
      const unbound = await api
        .put('free/d', 'en-US', { type: 'json', content: { headline: 'Hi' } })
        .expect(200)
      expect(unbound.body.preview).toBeNull()

      // And a component is not an instance of itself: a schema document's own
      // body is measured by the meta-schema, which has no preview field.
      const component = await api.get('_schemas/hero', 'en-US').expect(200)
      expect(component.body.preview).toBeNull()
    })

    it('reads the body as written, so a translation that omits the field has none', async () => {
      const { api } = await library()
      await api
        .put('blocks/t', 'en-US', {
          type: 'json',
          schema: 'hero',
          content: { headline: 'Everything is 20% off' },
        })
        .expect(200)
      // The translation is bound by the key and validated against the merge,
      // but its label is a fact about *this* row — the dashboard falls back to
      // the title and then to the key.
      const translated = await api
        .put('blocks/t', 'de-DE', { type: 'json', content: {} })
        .expect(200)
      expect(translated.body.preview).toBeNull()
      expect(translated.body.effectiveSchema).toBe('hero')

      const own = await api
        .put('blocks/t', 'de-DE', { type: 'json', content: { headline: 'Alles 20% günstiger' } })
        .expect(200)
      expect(own.body.preview).toBe('Alles 20% günstiger')

      const listed = await api.list({ prefix: 'blocks/' }).expect(200)
      expect(
        listed.body.items.map((item: { locale: string; preview: string | null }) => [
          item.locale,
          item.preview,
        ]),
      ).toEqual([
        ['de-DE', 'Alles 20% günstiger'],
        ['en-US', 'Everything is 20% off'],
      ])
    })

    it('relabels an instance on its next save, not on the schema change', async () => {
      const { api } = await library()
      await api
        .put('blocks/e', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'First' } })
        .expect(200)
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: {
            ...HERO,
            'x-quillet': { order: HERO['x-quillet'].order },
          },
        })
        .expect(200)
      // Unchanged until somebody saves the instance.
      expect((await api.get('blocks/e', 'en-US').expect(200)).body.preview).toBe('First')
      const resaved = await api
        .put('blocks/e', 'en-US', { type: 'json', content: { headline: 'Second' } })
        .expect(200)
      expect(resaved.body.preview).toBeNull()
    })

    it('reports each component’s title, field count, embeds and singleton flag', async () => {
      const { api, cookie, slug } = await library()
      await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
      await api
        .put('_schemas/settings', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            title: 'Settings',
            properties: { locale: { type: 'string' } },
            'x-quillet': { order: ['locale'], singleton: true },
          },
        })
        .expect(200)

      const res = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/schemas`)
        .set('Cookie', cookie)
        .expect(200)
      expect(res.body.items).toEqual([
        expect.objectContaining({
          name: 'cta',
          title: 'CTA',
          fields: 2,
          embeds: [],
          singleton: false,
        }),
        expect.objectContaining({
          name: 'hero',
          title: 'Hero',
          fields: 2,
          embeds: ['cta'],
          singleton: false,
        }),
        expect.objectContaining({
          name: 'page',
          title: 'Page',
          fields: 2,
          embeds: ['cta', 'hero'],
          singleton: false,
        }),
        expect.objectContaining({
          name: 'settings',
          title: 'Settings',
          fields: 1,
          embeds: [],
          singleton: true,
        }),
      ])
    })

    it('falls back to the document’s title where the body has none', async () => {
      const { api, cookie, slug } = await fixture()
      await api
        .put('_schemas/bare', 'en-US', {
          type: 'json',
          title: 'From the metadata',
          content: { type: 'object', properties: {} },
        })
        .expect(200)
      const res = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/schemas`)
        .set('Cookie', cookie)
        .expect(200)
      expect(res.body.items).toEqual([
        expect.objectContaining({ name: 'bare', title: 'From the metadata', fields: 0 }),
      ])
    })
  })
  describe('singletons', () => {
    const SETTINGS = {
      type: 'object',
      title: 'Settings',
      properties: { title: { type: 'string' }, locale: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
      'x-quillet': { preview: 'title', order: ['title', 'locale'], singleton: true },
    }

    /** The plain version of it: same shape, no flag. */
    const PLAIN_SETTINGS = {
      ...SETTINGS,
      'x-quillet': { preview: 'title', order: ['title', 'locale'] },
    }

    async function singleton(): Promise<Fixture> {
      const it = await fixture()
      await it.api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(200)
      return it
    }

    it('binds `_singletons/<name>` to its component implicitly, and says so', async () => {
      const { api } = await singleton()
      const res = await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      expect(res.body).toMatchObject({
        key: '_singletons/settings',
        schema: null,
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
        preview: 'Acme',
      })
      // And on every surface that draws it, not only on the write's answer.
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body).toMatchObject({
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
      })
      const listed = await api.list({ prefix: '_singletons/' }).expect(200)
      expect(listed.body.items).toEqual([
        expect.objectContaining({
          key: '_singletons/settings',
          effectiveSchema: 'settings',
          schemaSource: 'singleton',
        }),
      ])

      // The binding is the key's, so the body is measured against it.
      const bad = await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 42 } })
        .expect(422)
      expect(bad.body.fields).toEqual({ 'content.title': 'Must be a string.' })
    })

    it('refuses a key under `_singletons/` that names no singleton component', async () => {
      const { api } = await singleton()
      let res = await api
        .put('_singletons/nope', 'en-US', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.fields).toEqual({
        key: '`_singletons/nope` needs a singleton component called `nope`.',
      })
      // A component that exists but is not a singleton is the same refusal.
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      res = await api.put('_singletons/cta', 'en-US', { type: 'json', content: {} }).expect(422)
      expect(res.body.fields).toEqual({
        key: '`_singletons/cta` needs a singleton component called `cta`.',
      })
      // And so is a key two segments deep.
      res = await api
        .put('_singletons/settings/extra', 'en-US', { type: 'json', content: {} })
        .expect(422)
      expect(res.body.fields).toEqual({
        key: 'A singleton lives directly under _singletons/, one segment deep.',
      })
      // A singleton is a json document, like the schema it is an instance of.
      res = await api
        .put('_singletons/settings', 'en-US', { type: 'md', content: '# x' })
        .expect(422)
      expect(res.body.fields).toEqual({ type: 'A singleton is a json document.' })
    })

    it('refuses a `schema` on a singleton’s own key', async () => {
      const { api } = await singleton()
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      const res = await api
        .put('_singletons/settings', 'en-US', {
          type: 'json',
          schema: 'cta',
          content: { title: 'x' },
        })
        .expect(422)
      expect(res.body.fields).toEqual({ schema: 'A singleton is bound to its component.' })
    })

    it('refuses a second instance the request names', async () => {
      const { api } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)

      const named = await api
        .put('pages/also', 'en-US', { type: 'json', schema: 'settings', content: { title: 'x' } })
        .expect(422)
      expect(named.body.fields).toEqual({
        schema: '`settings` is a singleton; its one instance is `_singletons/settings`.',
      })
      // A binding the request cannot name — the row's own, the default locale's
      // row — lands on `content` instead, and has a test of its own below. A
      // folder is no longer one of them: naming a singleton on an `_index` is
      // refused, and so is turning the flag on while an `_index` names it.
    })

    it('refuses turning the flag on while a folder defaults to the component', async () => {
      const { api } = await fixture()
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      // Legal while the component is an ordinary one, and the folder may be
      // empty — so the instance count has nothing to say about it.
      await api
        .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
        .expect(200)

      const res = await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Change the folder defaults first: 1 folder defaults to this component.',
      })
      // Which is the point: the folder stays editable, rather than being frozen
      // by a contradiction the flag would have created behind it.
      await api
        .put('conf/_index', 'en-US', {
          type: 'json',
          content: { defaultSchema: 'settings', title: 'Conf' },
        })
        .expect(200)

      await api
        .put('other/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
        .expect(200)
      const two = await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(422)
      expect(two.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Change the folder defaults first: 2 folders default to this component.',
      })

      // Once no folder names it, the flag goes on.
      await api
        .put('conf/_index', 'en-US', { type: 'json', content: { title: 'Conf' } })
        .expect(200)
      await api.put('other/_index', 'en-US', { type: 'json', content: {} }).expect(200)
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)

      // And an ordinary component is still a perfectly good folder default.
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'cta' } })
        .expect(200)
    })

    it('refuses a folder that defaults to a singleton, and leaves its documents alone', async () => {
      const { api, cli } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      // A document the folder would sweep up: bound to nothing, and savable.
      await api.put('conf/a', 'en-US', { type: 'json', content: { title: 'a' } }).expect(200)

      const res = await api
        .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.defaultSchema': '`settings` is a singleton; a folder cannot default to it.',
      })
      // And in a push, at the entry that says it, with nothing else applied.
      const pushed = await cli
        .bulk({
          documents: [
            {
              key: 'conf/_index',
              locale: 'en-US',
              type: 'json',
              content: { defaultSchema: 'settings' },
            },
            { key: 'notes/x', locale: 'en-US', type: 'json', content: {} },
          ],
        })
        .expect(422)
      expect(pushed.body.fields).toEqual({
        'documents.0.content.defaultSchema':
          '`settings` is a singleton; a folder cannot default to it.',
      })
      await api.get('notes/x', 'en-US').expect(404)

      // The folder bound nothing, so its documents are untouched: still bound
      // to nothing, and still savable rather than frozen.
      expect((await api.get('conf/a', 'en-US').expect(200)).body).toMatchObject({
        effectiveSchema: null,
        schemaSource: null,
      })
      await api.put('conf/a', 'en-US', { type: 'json', content: { title: 'a2' } }).expect(200)

      // An ordinary component is still a perfectly good folder default.
      await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await api
        .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'cta' } })
        .expect(200)
    })

    it('refuses a second instance in a push, at the entry that names it', async () => {
      const { api, cli } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      const res = await cli
        .bulk({
          documents: [
            {
              key: 'pages/also',
              locale: 'en-US',
              type: 'json',
              schema: 'settings',
              content: { title: 'x' },
            },
          ],
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'documents.0.schema':
          '`settings` is a singleton; its one instance is `_singletons/settings`.',
      })
    })

    it('refuses turning the flag on while instances exist elsewhere, and counts them', async () => {
      const { api } = await fixture()
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      for (const key of ['conf/a', 'conf/b', 'conf/c']) {
        await api
          .put(key, 'en-US', { type: 'json', schema: 'settings', content: { title: key } })
          .expect(200)
      }
      const res = await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Delete the other instances first: 3 documents use this component.',
      })
    })

    it('counts one instance in the singular, and allows the flag once they are gone', async () => {
      const { api } = await fixture()
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      await api
        .put('conf/a', 'en-US', { type: 'json', schema: 'settings', content: { title: 'a' } })
        .expect(200)
      const res = await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Delete the other instances first: 1 document uses this component.',
      })
      // The component's own singleton is not one of the others.
      await api.del('conf/a', 'en-US').expect(204)
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)
    })

    it('ignores a reserved folder’s own `_index`, which binds nothing either way', async () => {
      const { api } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)

      // Accepted under the two reserved folders, where a `defaultSchema` binds
      // nothing whatever it says — so there is nothing to refuse.
      await api
        .put('_singletons/_index', 'en-US', {
          type: 'json',
          content: { defaultSchema: 'settings' },
        })
        .expect(200)
      await api
        .put('_schemas/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
        .expect(200)
      // And it binds nothing: the key is still the only binding here.
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body).toMatchObject({
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
      })

      // Neither one blocks the flag, in either direction — off…
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      // …and the key goes on being the binding with the flag off, so the
      // reserved `_index` is still not what binds this document: the flag
      // decides how many instances there may be, not what one is bound to.
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body).toMatchObject({
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
      })
      // …and on again.
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)

      // While an ordinary folder still blocks it, and still may not name one.
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      await api
        .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
        .expect(200)
      const res = await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Change the folder defaults first: 1 folder defaults to this component.',
      })
    })

    it('leaves the singleton where it is when the flag goes off', async () => {
      const { api } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      const res = await api.get('_singletons/settings', 'en-US').expect(200)
      // A legal instance at a reserved key, still bound to its component: the
      // key is the binding, flag or no flag, and unbinding it would leave a
      // body that had been sanitised against `settings` measured by nothing.
      expect(res.body).toMatchObject({ effectiveSchema: 'settings', schemaSource: 'singleton' })
    })

    it('has one document per locale, and `translatable` applies', async () => {
      const { api } = await singleton()
      const shared = {
        ...SETTINGS,
        properties: {
          title: { type: 'string' },
          locale: { type: 'string', 'x-quillet': { translatable: false } },
        },
      }
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: shared }).expect(200)
      await api
        .put('_singletons/settings', 'en-US', {
          type: 'json',
          content: { title: 'Acme', locale: 'en-US' },
        })
        .expect(200)
      const res = await api
        .put('_singletons/settings', 'de-DE', {
          type: 'json',
          content: { title: 'Acme DE', locale: 'de-DE' },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.locale': 'This field is shared across locales; edit it in `en-US`.',
      })
      // Without it, the translation is a document of its own.
      await api
        .put('_singletons/settings', 'de-DE', { type: 'json', content: { title: 'Acme DE' } })
        .expect(200)
    })

    it('is served and listed by delivery, unlike `_schemas/`', async () => {
      const { api, d } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      await api.publish([{ key: '_schemas/settings' }, { key: '_singletons/settings' }]).expect(200)

      const served = await d.content('_singletons/settings').expect(200)
      expect(served.body).toMatchObject({
        key: '_singletons/settings',
        content: { title: 'Acme' },
      })

      const listed = await d.list({ prefix: '_singletons/' }).expect(200)
      expect(listed.body.items).toEqual([
        expect.objectContaining({ key: '_singletons/settings', schema: 'settings' }),
      ])
      // And in a listing of the whole environment — two levels deep, because
      // the folder is one — where `_schemas/` is not.
      const all = await d.list({ depth: 2 }).expect(200)
      expect(all.body.items.some((i: { key: string }) => i.key.startsWith('_singletons/'))).toBe(
        true,
      )
      expect(all.body.items.some((i: { key: string }) => i.key.startsWith('_schemas/'))).toBe(false)
    })

    it('is an ordinary content prefix for sync', async () => {
      const { api, cli } = await singleton()
      await cli
        .bulk({
          documents: [
            {
              key: '_singletons/settings',
              locale: 'en-US',
              type: 'json',
              content: { title: 'Pushed' },
            },
          ],
        })
        .expect(200)
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body.content).toEqual({
        title: 'Pushed',
      })
      const diff = await cli.diff({ scope: [{ prefix: '' }], documents: [] }).expect(200)
      expect(diff.body.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: '_singletons/settings', status: 'missing-local' }),
        ]),
      )
      // And nameable as a scope of its own, which needs the folder to be a prefix.
      const scoped = await cli
        .diff({ scope: [{ prefix: '_singletons/' }], documents: [] })
        .expect(200)
      expect(scoped.body.results).toEqual([
        expect.objectContaining({ key: '_singletons/settings' }),
      ])
    })

    it('refuses reviving an instance the flag was turned on behind', async () => {
      const { api } = await fixture()
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      await api
        .put('conf/a', 'en-US', { type: 'json', schema: 'settings', content: { title: 'a' } })
        .expect(200)
      // A soft delete leaves `schemaName` on the row, and the count sees live
      // rows only — so the flag goes on with an instance still stored.
      await api.del('conf/a', 'en-US').expect(204)
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)

      // The write that used to make a second live instance: no `schema` on the
      // wire, and a stored row that still names one. Which is what a CLI push
      // of a restored file sends.
      const res = await api
        .put('conf/a', 'en-US', { type: 'json', content: { title: 'a' } })
        .expect(422)
      expect(res.body.fields).toEqual({
        content: '`settings` is a singleton; its one instance is `_singletons/settings`.',
      })
      // And the environment still holds exactly one.
      const listed = await api.list({ prefix: 'conf/' }).expect(200)
      expect(listed.body.items).toEqual([])
    })

    it('refuses a translation of a key the default locale bound to a singleton', async () => {
      const { api, projectId, envId } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      // Past the API, because the refusals above are what stop this row
      // existing: a live default-locale row naming the singleton, which is what
      // a translation of that key is bound by.
      await seedDocument(app, {
        projectId,
        envId,
        key: 'conf/a',
        locale: 'en-US',
        content: { title: 'a' },
      })
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      // Scoped to this fixture's environment: `conf/a` is a key other tests in
      // this file use too, and an unscoped filter would reach one of theirs.
      await documents.updateOne(
        {
          projectId: new Types.ObjectId(projectId),
          envId: new Types.ObjectId(envId),
          key: 'conf/a',
          locale: 'en-US',
        },
        { $set: { schemaName: 'settings' } },
      )

      const res = await api
        .put('conf/a', 'de-DE', { type: 'json', content: { title: 'a' } })
        .expect(422)
      expect(res.body.fields).toEqual({
        content: '`settings` is a singleton; its one instance is `_singletons/settings`.',
      })
    })

    it('keeps editing the leftover instance once the flag goes off', async () => {
      const { api, cli } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)

      // §6.6: a legal instance at a reserved key. Legal means editable.
      const saved = await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Edited' } })
        .expect(200)
      expect(saved.body).toMatchObject({ effectiveSchema: 'settings', schemaSource: 'singleton' })
      // And pushable, which is the case that took 499 other entries down with it.
      await cli
        .bulk({
          documents: [
            {
              key: '_singletons/settings',
              locale: 'en-US',
              type: 'json',
              content: { title: 'Pushed' },
            },
            { key: 'notes/x', locale: 'en-US', type: 'json', content: {} },
          ],
        })
        .expect(200)
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body.content).toEqual({
        title: 'Pushed',
      })
      await api.get('notes/x', 'en-US').expect(200)

      // And translatable: a binding is a property of the key, so a locale this
      // instance does not have yet is not a new document stashed under the
      // reserved folder. Through the push too, which is where the refusal used
      // to take the entries beside it down.
      const translated = await api
        .put('_singletons/settings', 'de-DE', { type: 'json', content: { title: 'Acme DE' } })
        .expect(200)
      expect(translated.body).toMatchObject({
        locale: 'de-DE',
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
      })
      await cli
        .bulk({
          documents: [
            {
              key: '_singletons/settings',
              locale: 'de-DE',
              type: 'json',
              content: { title: 'Pushed DE' },
            },
            { key: 'notes/y', locale: 'en-US', type: 'json', content: {} },
          ],
        })
        .expect(200)
      await api.get('notes/y', 'en-US').expect(200)

      // Nothing *new* may be stashed under the reserved folder, which is what
      // that refusal is for — a revive included. "New" is of the *key*, so the
      // instance has to be gone in every locale before it counts as one.
      await api.del('_singletons/settings', 'en-US').expect(204)
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Back' } })
        .expect(200)
      await api.del('_singletons/settings', 'en-US').expect(204)
      await api.del('_singletons/settings', 'de-DE').expect(204)
      const revived = await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Back' } })
        .expect(422)
      expect(revived.body.fields).toEqual({
        key: '`_singletons/settings` needs a singleton component called `settings`.',
      })
    })

    it('does not let the reserved folder’s own `_index` bind its documents', async () => {
      const { api } = await singleton()
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      await api
        .put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      // A *different* component, so the answer below says which of the two
      // bound the document rather than agreeing with both.
      await api
        .put('_schemas/other', 'en-US', { type: 'json', content: PLAIN_SETTINGS })
        .expect(200)
      await api
        .put('_singletons/_index', 'en-US', { type: 'json', content: { defaultSchema: 'other' } })
        .expect(200)
      // The key is the only binding under `_singletons/`, exactly as under
      // `_schemas/`: the folder's default binds nothing here whatever it names,
      // and the key binds whatever the flag says.
      const res = await api.get('_singletons/settings', 'en-US').expect(200)
      expect(res.body).toMatchObject({ effectiveSchema: 'settings', schemaSource: 'singleton' })

      // And with the flag back on, which is the other direction.
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)
      expect((await api.get('_singletons/settings', 'en-US').expect(200)).body).toMatchObject({
        effectiveSchema: 'settings',
        schemaSource: 'singleton',
      })
    })
  })

  describe('deleting a bound component', () => {
    async function bound(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
      await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
      return it
    }

    it('refuses while a document names it directly', async () => {
      const { api } = await bound()
      await api
        .put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } })
        .expect(200)
      const res = await api.del('_schemas/hero', 'en-US').expect(409)
      expect(res.body).toEqual({
        error: 'in_use',
        message: 'This component is in use.',
        usedBy: [{ key: 'blocks/a', locale: 'en-US' }],
      })
    })

    it('refuses while a folder binds it, and names the documents', async () => {
      const { api } = await bound()
      await api
        .put('blocks/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      await api.put('blocks/b', 'en-US', { type: 'json', content: { headline: 'Hi' } }).expect(200)
      const res = await api.del('_schemas/hero', 'en-US').expect(409)
      expect(res.body.usedBy).toEqual([{ key: 'blocks/b', locale: 'en-US' }])
    })

    it('refuses while a translation of it is all that is left', async () => {
      const { api } = await bound()
      await api
        .put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } })
        .expect(200)
      await api
        .put('blocks/a', 'de-DE', { type: 'json', content: { headline: 'Hallo' } })
        .expect(200)
      const res = await api.del('_schemas/hero', 'en-US').expect(409)
      // The binding is the key's, so both locales are instances of it.
      expect(res.body.usedBy).toEqual([
        { key: 'blocks/a', locale: 'de-DE' },
        { key: 'blocks/a', locale: 'en-US' },
      ])
    })

    it('refuses while another component embeds or references it', async () => {
      const { api } = await bound()
      const embeds = await api.del('_schemas/cta', 'en-US').expect(409)
      expect(embeds.body.usedBy).toEqual([{ key: '_schemas/hero', locale: 'en-US' }])

      await api
        .put('_schemas/page', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
          },
        })
        .expect(200)
      const references = await api.del('_schemas/hero', 'en-US').expect(409)
      expect(references.body.usedBy).toEqual([{ key: '_schemas/page', locale: 'en-US' }])
    })

    it('refuses while its singleton exists', async () => {
      const { api } = await fixture()
      await api
        .put('_schemas/settings', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { title: { type: 'string' } },
            'x-quillet': { order: ['title'], singleton: true },
          },
        })
        .expect(200)
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
        .expect(200)
      const res = await api.del('_schemas/settings', 'en-US').expect(409)
      expect(res.body.usedBy).toEqual([{ key: '_singletons/settings', locale: 'en-US' }])
    })

    it('allows it once nothing is bound, and allows the whole batch that clears it', async () => {
      const { api, cli } = await bound()
      await api
        .put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } })
        .expect(200)
      // The dependants go in the same push, so there is nothing left to refuse.
      await cli
        .bulk({
          deletions: [
            { key: 'blocks/a', locale: 'en-US' },
            { key: '_schemas/hero', locale: 'en-US' },
          ],
        })
        .expect(200)
      await api.get('_schemas/hero', 'en-US').expect(404)

      // `cta` is free now that `hero` is gone.
      await api.del('_schemas/cta', 'en-US').expect(204)
    })

    it('refuses the whole batch when a dependant stays', async () => {
      const { api, cli } = await bound()
      await api
        .put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } })
        .expect(200)
      const res = await cli
        .bulk({
          documents: [{ key: 'notes/x', locale: 'en-US', type: 'json', content: {} }],
          deletions: [{ key: '_schemas/hero', locale: 'en-US' }],
        })
        .expect(409)
      expect(res.body).toMatchObject({ error: 'in_use', message: 'This component is in use.' })
      // Nothing applied.
      await api.get('notes/x', 'en-US').expect(404)
      await api.get('_schemas/hero', 'en-US').expect(200)
    })

    it('says nothing about a document that points at it, which is the other guard', async () => {
      const { api } = await bound()
      // A plain document under no schema at all: deleting `cta` is refused for
      // `hero` embedding it and for nothing else.
      await api.put('notes/x', 'en-US', { type: 'json', content: {} }).expect(200)
      const res = await api.del('_schemas/cta', 'en-US').expect(409)
      expect(res.body.usedBy).toEqual([{ key: '_schemas/hero', locale: 'en-US' }])
    })
  })

  describe('nothing may be left bound to nothing', () => {
    /** A component with a rich text field: the body is sanitised while bound. */
    const NOTE = {
      type: 'object',
      properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
      additionalProperties: false,
    }

    /** What a caller writes when it wants a script on the delivery API. */
    const DIRTY = '<p onclick="steal()">Hallo<script>steal()</script></p>'

    /** `zzz/` defaults to `note`, and `zzz/p` is bound by the folder alone. */
    async function folderBound(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      const saved = await it.api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(saved.body.content).toEqual({ body: '<p>Hallo</p>' })
      expect(saved.body.schemaSource).toBe('folder')
      return it
    }

    it('refuses deleting an `_index` that binds documents, and names them', async () => {
      const { api, d } = await folderBound()

      // The asymmetry this closes: deleting the component is refused *for
      // these very documents*, and deleting the folder that binds them was a
      // 204 with no guard at all — so the next ordinary save stored the script
      // verbatim, published it and delivered it.
      const component = await api.del('_schemas/note', 'en-US').expect(409)
      expect(component.body.usedBy).toEqual([{ key: 'zzz/p', locale: 'en-US' }])

      const res = await api.del('zzz/_index', 'en-US').expect(409)
      expect(res.body).toEqual({
        error: 'in_use',
        message: 'This folder binds documents to a component.',
        usedBy: [{ key: 'zzz/p', locale: 'en-US' }],
      })

      // Still bound, so the body is still sanitised, published and served.
      const again = await api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
      expect(again.status).toBe(200)
      expect(again.body.content).toEqual({ body: '<p>Hallo</p>' })
      await api.publish([{ key: '_schemas/note' }, { key: 'zzz/p' }]).expect(200)
      const served = await d.content('zzz/p').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    /**
     * The seventh route, and the same asymmetry as the fifth: *deleting* the
     * `_index` was refused 409 naming the documents it binds, while *saving* it
     * without a `defaultSchema` did exactly the same thing and answered 200.
     * The next ordinary save then stored the script verbatim, published it and
     * delivered it. One reader, asked two ways.
     */
    it('refuses saving an `_index` that drops the default the documents under it are bound by', async () => {
      const { api, d } = await folderBound()

      const res = await api.put('zzz/_index', 'en-US', { type: 'json', content: {} }).expect(409)
      expect(res.body).toEqual({
        error: 'in_use',
        message: 'This folder binds documents to a component.',
        usedBy: [{ key: 'zzz/p', locale: 'en-US' }],
      })

      // Nothing was written: the folder still binds, so the body is still
      // sanitised on the way in and still served sanitised.
      const again = await api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(again.body.content).toEqual({ body: '<p>Hallo</p>' })
      await api.publish([{ key: '_schemas/note' }, { key: 'zzz/p' }]).expect(200)
      const served = await d.content('zzz/p').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    it('refuses the same write through sync/bulk, and applies none of the push', async () => {
      const { api, cli } = await folderBound()
      const refused = await cli
        .bulk({
          documents: [
            { key: 'notes/x', locale: 'en-US', type: 'json', content: {} },
            { key: 'zzz/_index', locale: 'en-US', type: 'json', content: { title: 'Zed' } },
          ],
        })
        .expect(409)
      expect(refused.body).toMatchObject({
        error: 'in_use',
        message: 'This folder binds documents to a component.',
        usedBy: [{ key: 'zzz/p', locale: 'en-US' }],
      })
      await api.get('notes/x', 'en-US').expect(404)
    })

    /**
     * `parseFolderSettings` drops a field it cannot read rather than refusing
     * the body (folder metadata is data, not a request), so a `defaultSchema`
     * of the wrong type or an impossible name leaves the settings *without*
     * one — which is the hole exactly. The refusal is about what the parsed
     * settings say, never about what the caller wrote.
     */
    it('refuses a `defaultSchema` the settings parser drops, whatever it was written as', async () => {
      const { api } = await folderBound()
      for (const defaultSchema of [12345, 'NOT A NAME!!', null, { name: 'note' }]) {
        const res = await api
          .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema } })
          .expect(409)
        expect(res.body.usedBy).toEqual([{ key: 'zzz/p', locale: 'en-US' }])
      }
    })

    it('allows every `_index` save that leaves the documents bound to something', async () => {
      const { api } = await folderBound()
      // The same default, with other settings beside it.
      await api
        .put('zzz/_index', 'en-US', {
          type: 'json',
          content: { defaultSchema: 'note', title: 'Zed' },
        })
        .expect(200)
      // A *different* component: the documents move to it, and none of them is
      // left bound to nothing, which is the whole of the invariant.
      await api.put('_schemas/memo', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'memo' } })
        .expect(200)
      expect((await api.get('zzz/p', 'en-US').expect(200)).body.effectiveSchema).toBe('memo')
      // A well-formed name for a component that does not exist fails closed —
      // the binding is still there and the next save is refused 422 — so it is
      // not a way to unbind anything either.
      await api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'ghost' } })
        .expect(200)

      // And a folder that binds nothing is untouched by any of this.
      await api.put('aaa/_index', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api.put('aaa/q', 'en-US', { type: 'json', content: {} }).expect(200)
      await api.put('aaa/_index', 'en-US', { type: 'json', content: {} }).expect(200)
    })

    it('is about the default locale`s `_index` alone, as the delete is', async () => {
      const { api } = await folderBound()
      await api.put('zzz/_index', 'de-DE', { type: 'json', content: { title: 'Z' } }).expect(200)
      await api.put('zzz/_index', 'de-DE', { type: 'json', content: {} }).expect(200)
    })

    it('allows it once nothing under the folder is bound by it', async () => {
      const { api } = await folderBound()
      await api.del('zzz/p', 'en-US').expect(204)
      await api.del('zzz/_index', 'en-US').expect(204)
    })

    it('allows an `_index` that binds nothing, and one in another locale', async () => {
      const { api } = await folderBound()
      // Folder settings are read from the default locale's row, so no other
      // locale's `_index` binds anything and none of them is refused.
      await api.put('zzz/_index', 'de-DE', { type: 'json', content: { title: 'Z' } }).expect(200)
      await api.del('zzz/_index', 'de-DE').expect(204)

      // And a folder that names no default binds nothing whatever it holds.
      await api.put('aaa/_index', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
      await api.put('aaa/q', 'en-US', { type: 'json', content: {} }).expect(200)
      await api.del('aaa/_index', 'en-US').expect(204)
    })

    it('does not count a document bound nearer than the folder', async () => {
      const { api } = await folderBound()
      // Its own `schema:` is what binds it, so the folder default is not.
      await api
        .put('zzz/p', 'en-US', { type: 'json', schema: 'note', content: { body: DIRTY } })
        .expect(200)
      await api.del('zzz/_index', 'en-US').expect(204)
    })

    it('refuses the whole push, or lets the folder go with its documents', async () => {
      const { api, cli } = await folderBound()
      const refused = await cli
        .bulk({
          documents: [{ key: 'notes/x', locale: 'en-US', type: 'json', content: {} }],
          deletions: [{ key: 'zzz/_index', locale: 'en-US' }],
        })
        .expect(409)
      expect(refused.body).toMatchObject({
        error: 'in_use',
        message: 'This folder binds documents to a component.',
        usedBy: [{ key: 'zzz/p', locale: 'en-US' }],
      })
      await api.get('notes/x', 'en-US').expect(404)

      // The documents it binds go in the same push, so nothing is left unbound.
      await cli
        .bulk({
          deletions: [
            { key: 'zzz/p', locale: 'en-US' },
            { key: 'zzz/_index', locale: 'en-US' },
          ],
        })
        .expect(200)
      await api.get('zzz/_index', 'en-US').expect(404)
    })

    it('refuses a save that unbinds a bound document', async () => {
      const { api, d } = await fixture()
      await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await api
        .put('notes/one', 'en-US', { type: 'json', schema: 'note', content: { body: DIRTY } })
        .expect(200)

      // One call from bound-and-sanitised to raw-on-delivery: the binding goes
      // and the body arrives in the same request, so the body is stored exactly
      // as it was sent.
      const res = await api
        .put('notes/one', 'en-US', { type: 'json', schema: null, content: { body: DIRTY } })
        .expect(422)
      expect(res.body.fields).toEqual({
        schema: 'This document is bound to `note`; delete it to write a body without one.',
      })

      // Nothing was written: the stored body is still the sanitised one.
      const stored = await api.get('notes/one', 'en-US').expect(200)
      expect(stored.body.content).toEqual({ body: '<p>Hallo</p>' })
      expect(stored.body.effectiveSchema).toBe('note')
      await api.publish([{ key: '_schemas/note' }, { key: 'notes/one' }]).expect(200)
      expect((await d.content('notes/one').expect(200)).body.content).toEqual({
        body: '<p>Hallo</p>',
      })
    })

    it('allows `schema: null` where the document stays bound, or never was', async () => {
      const { api } = await folderBound()
      // The dashboard's New instance sends `schema: null` where the folder's
      // default *is* the component, so the instance inherits it (§6.4). Nothing
      // is unbound by that, so nothing refuses it.
      const inherited = await api
        .put('zzz/q', 'en-US', { type: 'json', schema: null, content: { body: DIRTY } })
        .expect(200)
      expect(inherited.body.content).toEqual({ body: '<p>Hallo</p>' })
      expect(inherited.body.schemaSource).toBe('folder')

      // And a document that never had a binding has none to lose.
      await api
        .put('notes/plain', 'en-US', { type: 'json', schema: null, content: { body: DIRTY } })
        .expect(200)
    })

    it('keeps the singleton bound to its component once the flag goes off', async () => {
      const { api, d } = await fixture()
      const settings = {
        type: 'object',
        properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
        additionalProperties: false,
        'x-quillet': { singleton: true },
      }
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: settings }).expect(200)
      await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)

      // §6.6 sanctions turning the flag off, and it stays legal. What it may
      // not do is unbind the instance: the key *is* the binding, flag or no
      // flag, which is what the `schema` refusal on that key already says.
      const plain = { ...settings, 'x-quillet': {} }
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: plain }).expect(200)

      const res = await api
        .put('_singletons/settings', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(res.body.content).toEqual({ body: '<p>Hallo</p>' })
      expect(res.body).toMatchObject({ effectiveSchema: 'settings', schemaSource: 'singleton' })

      await api.publish([{ key: '_schemas/settings' }, { key: '_singletons/settings' }]).expect(200)
      expect((await d.content('_singletons/settings').expect(200)).body.content).toEqual({
        body: '<p>Hallo</p>',
      })
    })
  })

  /**
   * The second layer under all seven refusals: the component a row's stored
   * body was written under, stamped on the row itself.
   *
   * It is a *floor*, not a ceiling — consulted only where the four documented
   * inheritance routes say nothing — so it changes no answer inheritance has
   * and cannot freeze a binding in place. What it makes impossible is a row
   * that *had* a binding ending up with none, which is the whole invariant and
   * the only thing a `<script>` on the public API has ever needed.
   */
  describe('the component a body was written under is stamped on its row', () => {
    const NOTE = {
      type: 'object',
      properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
      additionalProperties: false,
    }
    const DIRTY = '<p onclick="steal()">Hallo<script>steal()</script></p>'

    it('keeps a folder-bound document bound when its folder default vanishes anyway', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      const saved = await it_.api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(saved.body.schemaSource).toBe('folder')

      // Behind every guard's back, which is the only way to reach this state
      // now: the row the folder default is read from stops being live without
      // any request having asked for it. That is the shape of all seven routes
      // — the binding lives somewhere other than the row it governs — and the
      // stamp is what holds when a route with no guard is found next.
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      await documents
        .updateOne(
          { envId: new Types.ObjectId(it_.envId), key: 'zzz/_index', locale: 'en-US' },
          { $set: { deletedAt: new Date() } },
        )
        .exec()

      const read = await it_.api.get('zzz/p', 'en-US').expect(200)
      expect(read.body.effectiveSchema).toBe('note')
      // The row is where it is written down now, so that is what it reports.
      expect(read.body.schemaSource).toBe('document')

      // And the next ordinary save is still sanitised, published and served.
      const again = await it_.api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(again.body.content).toEqual({ body: '<p>Hallo</p>' })
      await it_.api.publish([{ key: '_schemas/note' }, { key: 'zzz/p' }]).expect(200)
      const served = await it_.d.content('zzz/p').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    /**
     * The reason the stamp sits *under* inheritance rather than over it.
     *
     * Read first, a stamp would freeze a binding: a key whose default-locale
     * row is rebound would keep its translations on the old component, and a
     * translation is validated as its own fields merged over the default
     * locale's body — so the two halves of one key would be measured against
     * two different components, which is a translation nobody can save. Both
     * rebinds below are ordinary and stay ordinary.
     */
    it('is a floor, not a ceiling: inheritance still rebinds what it binds', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('_schemas/memo', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
            additionalProperties: false,
          },
        })
        .expect(200)

      // A folder default that changes moves the documents under it.
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      await it_.api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'memo' } })
        .expect(200)
      const moved = await it_.api.get('zzz/p', 'en-US').expect(200)
      expect(moved.body.effectiveSchema).toBe('memo')
      expect(moved.body.schemaSource).toBe('folder')

      // A key that is rebound moves its translations with it, which is what
      // keeps a translation measured against the same component as the body it
      // is merged over.
      await it_.api
        .put('blog/q', 'en-US', { type: 'json', schema: 'note', content: { body: '<p>hi</p>' } })
        .expect(200)
      await it_.api.put('blog/q', 'de-DE', { type: 'json', content: { body: DIRTY } }).expect(200)
      await it_.api
        .put('blog/q', 'en-US', { type: 'json', schema: 'memo', content: { body: '<p>hi</p>' } })
        .expect(200)
      const translation = await it_.api.get('blog/q', 'de-DE').expect(200)
      expect(translation.body.effectiveSchema).toBe('memo')
      expect(translation.body.schemaSource).toBe('key')
    })

    it('does not give an `_index` or a schema document a binding of its own', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      const index = await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      expect(index.body.effectiveSchema).toBeNull()
      const schema = await it_.api.get('_schemas/note', 'en-US').expect(200)
      expect(schema.body.effectiveSchema).toBeNull()
    })

    /**
     * The stamp is a **fifth** way to be bound, so the guard has to count it.
     *
     * Five ordinary calls, no race: bind a document through its folder, delete
     * the document, delete the now-empty folder's `_index`, and save the
     * document again. It comes back bound by its stamp alone — and while
     * `effectiveSchemaOf` said so, `countBoundTo` still counted the four it
     * always counted, so the component delete answered 204 about a row that
     * was bound to it. The row was then unsavable by every route the API
     * offers: a save, a `schema: null`, a delete-and-recreate and a type
     * change all 422, because the stamp survives all four and names a
     * component the environment no longer has.
     *
     * Two readers of one rule, for the fifth time on this branch. The
     * assertions below are the two readers being asked the same question.
     */
    it('counts a row bound by its stamp alone, so the component cannot go', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      await it_.api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)

      // Nothing live is bound any more, so both deletes are allowed — and then
      // the key comes back, with only its stamp to bind it.
      await it_.api.del('zzz/p', 'en-US').expect(204)
      await it_.api.del('zzz/_index', 'en-US').expect(204)
      const revived = await it_.api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(revived.body.schema).toBeNull()
      expect(revived.body.effectiveSchema).toBe('note')
      expect(revived.body.schemaSource).toBe('document')
      // Bound means sanitised: this is a real instance of the component.
      expect(revived.body.content).toEqual({ body: '<p>Hallo</p>' })

      const refused = await it_.api.del('_schemas/note', 'en-US').expect(409)
      expect(refused.body).toMatchObject({
        error: 'in_use',
        message: 'This component is in use.',
        usedBy: [{ key: 'zzz/p', locale: 'en-US' }],
      })

      // Which is what the refusal is for: the row goes on being savable.
      const again = await it_.api
        .put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(again.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    /**
     * The same clause, on the other refusal that shares the count: turning the
     * singleton flag on asks `countBoundTo` how many instances are elsewhere,
     * and a stamp-bound row is an instance like any other. Without it the flag
     * goes on over a live second instance, which is the one thing the flag
     * promises cannot happen.
     */
    it('counts a stamp-bound row as an instance when the flag goes on', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      await it_.api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
      await it_.api.del('zzz/p', 'en-US').expect(204)
      await it_.api.del('zzz/_index', 'en-US').expect(204)
      await it_.api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)

      const res = await it_.api
        .put('_schemas/note', 'en-US', {
          type: 'json',
          content: { ...NOTE, 'x-quillet': { singleton: true } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Delete the other instances first: 1 document uses this component.',
      })
    })

    /**
     * And the narrowed count is left alone. `boundByFolder` asks which rows
     * *this folder's own* `defaultSchema` binds — the rows deleting its
     * `_index` would leave bound to nothing — and a row's stamp is not the
     * folder's doing. Counting it there would make every folder's `_index`
     * undeletable for ever, since every row it ever bound carries the stamp.
     */
    it('still lets an emptied folder’s `_index` go', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      await it_.api.put('zzz/p', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
      await it_.api.del('zzz/p', 'en-US').expect(204)
      await it_.api.del('zzz/_index', 'en-US').expect(204)
    })
  })

  /**
   * The sixth route, and the one that moves every binding in the project at
   * once: bindings are read from the **default locale** — a key's from its
   * default-locale row, a folder's from the default-locale `_index`, a
   * component from `_schemas/<name>` at that locale — so `PATCH
   * /api/v1/projects/{slug}` with a new `defaultLocale` unbound every document
   * in the project without touching one of them, and the next ordinary save
   * stored, published and delivered a `<script>`.
   *
   * The stamp below is the second layer; this is the first, and it is the one
   * that ends the class rather than closing a seventh route: it makes the row a
   * binding is read from immovable instead of chasing each thing that can move
   * it.
   */
  describe('the row a binding is read from cannot move', () => {
    const NOTE = {
      type: 'object',
      properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
      additionalProperties: false,
    }
    const DIRTY = '<p onclick="steal()">Hallo<script>steal()</script></p>'

    const moveDefault = (it: Fixture, defaultLocale: string) =>
      request(app.getHttpServer())
        .patch(`/api/v1/projects/${it.slug}`)
        .set('Cookie', it.cookie)
        .send({ defaultLocale })

    it('refuses the move while a folder binds documents, naming what would change', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('pages/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
        .expect(200)
      const saved = await it_.api
        .put('pages/a', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(saved.body.schemaSource).toBe('folder')

      const res = await moveDefault(it_, 'de-DE').expect(409)
      expect(res.body).toMatchObject({ error: 'in_use' })
      // Named by the rows a binding is *read from*, which are the rows that
      // would have to move: the component, the folder settings.
      expect(res.body.usedBy).toEqual(
        expect.arrayContaining([
          { env: 'prod', key: '_schemas/note' },
          { env: 'prod', key: 'pages/_index' },
        ]),
      )

      // Nothing moved, so nothing unbound: the same save is still sanitised,
      // and the delivery answer still is too.
      const again = await it_.api
        .put('pages/a', 'en-US', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(again.body.effectiveSchema).toBe('note')
      expect(again.body.content).toEqual({ body: '<p>Hallo</p>' })
      await it_.api.publish([{ key: '_schemas/note' }, { key: 'pages/a' }]).expect(200)
      const served = await it_.d.content('pages/a').expect(200)
      expect(served.body.content).toEqual({ body: '<p>Hallo</p>' })
    })

    it('refuses it while a key binds its translations through the default locale', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      await it_.api
        .put('blog/p', 'en-US', { type: 'json', schema: 'note', content: { body: '<p>hi</p>' } })
        .expect(200)
      const fr = await it_.api
        .put('blog/p', 'de-DE', { type: 'json', content: { body: DIRTY } })
        .expect(200)
      expect(fr.body.schemaSource).toBe('key')

      const res = await moveDefault(it_, 'de-DE').expect(409)
      expect(res.body.usedBy).toEqual(
        expect.arrayContaining([
          { env: 'prod', key: '_schemas/note' },
          { env: 'prod', key: 'blog/p' },
        ]),
      )
    })

    /**
     * The half that fails closed rather than open, and is Important for that:
     * `_schemas/<name>` is itself a row at the default locale, so the move made
     * every component in the project unreadable and every explicitly-bound
     * document unsavable — from one 200 on a route whose documented purpose is
     * to add a locale.
     */
    it('refuses it while the project holds a component at all', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)

      const res = await moveDefault(it_, 'de-DE').expect(409)
      expect(res.body.usedBy).toEqual([{ env: 'prod', key: '_schemas/note' }])

      // Still readable, and still savable against.
      const listed = await it_.api.list()
      expect(listed.status).toBe(200)
      await it_.api
        .put('blog/p', 'en-US', { type: 'json', schema: 'note', content: { body: '<p>hi</p>' } })
        .expect(200)
    })

    it('lets the move through when nothing reads a binding from the old locale', async () => {
      const it_ = await fixture()
      await it_.api.put('pages/a', 'en-US', { type: 'json', content: { body: DIRTY } }).expect(200)
      await it_.api
        .put('pages/_index', 'en-US', { type: 'json', content: { title: 'Pages' } })
        .expect(200)

      await moveDefault(it_, 'de-DE').expect(200)
      const after = await it_.api.get('pages/a', 'en-US').expect(200)
      expect(after.body.effectiveSchema).toBeNull()
    })

    it('leaves every other project update alone', async () => {
      const it_ = await fixture()
      await it_.api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
      // A rename, and adding a locale, touch no binding at all.
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${it_.slug}`)
        .set('Cookie', it_.cookie)
        .send({ name: 'Renamed', locales: ['en-US', 'de-DE', 'fr-FR'] })
        .expect(200)
      // And a default locale sent unchanged is not a move.
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${it_.slug}`)
        .set('Cookie', it_.cookie)
        .send({ defaultLocale: 'en-US' })
        .expect(200)
    })
  })

  describe('a decision never rests on a bounded scan', () => {
    /**
     * `MAX_SCANNED` bounds the scan behind the component listing and the
     * validate action, which report *examples*. It used to bound the two
     * refusals as well — the flag-on instance count and the delete guard's
     * inherited half — so past the bound both of them read zero and said yes.
     * No race, no unusual body: 2 000 json documents is a small CMS.
     */
    const BEYOND = 2100

    /** `count` bare json rows in key order, straight through the model. */
    async function fill(projectId: string, envId: string, count: number): Promise<void> {
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      await documents.insertMany(
        Array.from({ length: count }, (_, index) => ({
          projectId: new Types.ObjectId(projectId),
          envId: new Types.ObjectId(envId),
          key: `bulk/${String(index).padStart(5, '0')}`,
          locale: 'en-US',
          type: 'json',
          createdBy: 'user:000000000000000000000000',
        })),
      )
    }

    const PLAIN = {
      type: 'object',
      title: 'Settings',
      properties: { t: { type: 'string' } },
      additionalProperties: false,
    }

    /** `count` bare `_index` rows in key order, straight through the model. */
    async function fillFolders(projectId: string, envId: string, count: number): Promise<void> {
      const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
      await documents.insertMany(
        Array.from({ length: count }, (_, index) => ({
          projectId: new Types.ObjectId(projectId),
          envId: new Types.ObjectId(envId),
          key: `bulk/${String(index).padStart(5, '0')}/_index`,
          locale: 'en-US',
          type: 'json',
          createdBy: 'user:000000000000000000000000',
        })),
      )
    }

    it('refuses the singleton flag for a folder default past the scan bound', async () => {
      const { api, projectId, envId } = await fixture()
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      // Sorts after every filler folder, so a truncated scan cannot see it.
      await api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      await fillFolders(projectId, envId, BEYOND)

      const res = await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { ...PLAIN, 'x-quillet': { singleton: true } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Change the folder defaults first: 1 folder defaults to this component.',
      })

      // Which is the whole point of the refusal: past the bound the flag went
      // on, and `zzz/_index` could then never be saved again — not even to
      // change its title — while every document written into that folder was
      // refused as a second instance.
      await api
        .put('zzz/_index', 'en-US', {
          type: 'json',
          content: { defaultSchema: 'hero', title: 'Z' },
        })
        .expect(200)
      await api.put('zzz/real', 'en-US', { type: 'json', content: { t: 'en' } }).expect(200)
    })

    it('refuses the singleton flag for a folder default in another locale', async () => {
      const { api } = await fixture()
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      // An `_index` is refused in every locale for naming a singleton
      // (`assertFolderDefault` does not look at one), so the refusal that
      // mirrors it has to see every locale too — a reader narrowed to the
      // default locale would freeze this row instead.
      await api
        .put('zzz/_index', 'de-DE', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)

      const res = await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { ...PLAIN, 'x-quillet': { singleton: true } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Change the folder defaults first: 1 folder defaults to this component.',
      })
    })

    it('refuses the singleton flag for an instance past the scan bound', async () => {
      const { api, projectId, envId } = await fixture()
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      // Sorts after every filler key, so a truncated scan cannot see it.
      await api
        .put('zzz/real', 'en-US', { type: 'json', schema: 'settings', content: { t: 'en' } })
        .expect(200)
      await fill(projectId, envId, BEYOND)

      const res = await api
        .put('_schemas/settings', 'en-US', {
          type: 'json',
          content: { ...PLAIN, 'x-quillet': { singleton: true } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Delete the other instances first: 1 document uses this component.',
      })
    })

    it('refuses the delete of a component a folder past the bound still binds', async () => {
      const { api, projectId, envId } = await fixture()
      await api.put('_schemas/hero', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      await api
        .put('zzz/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } })
        .expect(200)
      // Unbound on the row, bound by the folder — and past the bound.
      await api.put('zzz/real', 'en-US', { type: 'json', content: { t: 'en' } }).expect(200)
      await fill(projectId, envId, BEYOND)

      const res = await api.del('_schemas/hero', 'en-US').expect(409)
      expect(res.body).toMatchObject({ error: 'in_use', message: 'This component is in use.' })
      expect(res.body.usedBy).toEqual([{ key: 'zzz/real', locale: 'en-US' }])
    })

    it('counts a translation bound by its key, past the bound, exactly once', async () => {
      const { api, projectId, envId } = await fixture()
      await api.put('_schemas/settings', 'en-US', { type: 'json', content: PLAIN }).expect(200)
      await api
        .put('zzz/real', 'en-US', { type: 'json', schema: 'settings', content: { t: 'en' } })
        .expect(200)
      // No `schema:` on the wire: bound by the key, which is the default
      // locale's row above.
      await api.put('zzz/real', 'de-DE', { type: 'json', content: { t: 'de' } }).expect(200)
      await fill(projectId, envId, BEYOND)

      const res = await api
        .put('_schemas/settings', 'en-US', {
          type: 'json',
          content: { ...PLAIN, 'x-quillet': { singleton: true } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.x-quillet.singleton':
          'Delete the other instances first: 2 documents use this component.',
      })
    })
  })

  describe('a stop keyword with a sibling the compiler still applies', () => {
    // Three shapes whose node says "this property *is* its value" — an object
    // widget, an `x-quillet.ref`, a bare `$ref` — and which write a sibling
    // `properties` beside it. ajv applies the sibling; the walk used to stop
    // at the node, so a rich text field under one of them was saved, published
    // and served with its `<script>` intact, and the §5 refusal, the link and
    // reference checks and the group check all went quiet with it.
    const CARD = {
      type: 'object',
      title: 'Card',
      additionalProperties: false,
      properties: {
        // A — an object widget with fields under it.
        clip: {
          type: 'object',
          'x-quillet': { widget: 'video' },
          additionalProperties: false,
          properties: {
            caption: { type: 'string', 'x-quillet': { widget: 'richtext' } },
            sku: { type: 'string', 'x-quillet': { translatable: false } },
            more: { type: 'object', 'x-quillet': { widget: 'link' } },
            // Open, so ajv accepts a stray `_component` and the group rule is
            // the only thing that can refuse it.
            specs: { type: 'object', properties: { weight: { type: 'string' } } },
          },
        },
        // B — a typed reference with fields under it.
        rel: {
          type: 'object',
          'x-quillet': { ref: 'target' },
          additionalProperties: false,
          properties: {
            $ref: { type: 'string' },
            caption: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          },
        },
        // C — a bare `$ref` with a sibling map. ajv needs the `type` here or
        // `strictTypes` refuses the compile, which is the only thing that ever
        // stopped this variant.
        emb: {
          type: 'object',
          $ref: 'inner',
          properties: { caption: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
        },
      },
    }

    const INNER = {
      type: 'object',
      title: 'Inner',
      properties: { note: { type: 'string' } },
    }

    const TARGET = {
      type: 'object',
      title: 'Target',
      properties: { name: { type: 'string' } },
      additionalProperties: false,
    }

    const DIRTY = '<p onclick="steal()">Hi<script>steal()</script></p>'
    const CLEAN = '<p>Hi</p>'

    async function cards(): Promise<Fixture> {
      const it = await fixture()
      await it.api.put('_schemas/target', 'en-US', { type: 'json', content: TARGET }).expect(200)
      await it.api.put('_schemas/inner', 'en-US', { type: 'json', content: INNER }).expect(200)
      await it.api.put('_schemas/card', 'en-US', { type: 'json', content: CARD }).expect(200)
      return it
    }

    it('sanitises rich text under all three, on save and through delivery', async () => {
      const { api, d } = await cards()
      const res = await api
        .put('cards/a', 'en-US', {
          type: 'json',
          schema: 'card',
          content: {
            clip: { caption: DIRTY },
            rel: { $ref: 't/one', caption: DIRTY },
            emb: { caption: DIRTY },
          },
        })
        .expect(200)
      expect(res.body.content).toEqual({
        clip: { caption: CLEAN },
        rel: { $ref: 't/one', caption: CLEAN },
        emb: { caption: CLEAN },
      })

      await api
        .publish([
          { key: '_schemas/target' },
          { key: '_schemas/inner' },
          { key: '_schemas/card' },
          { key: 'cards/a' },
        ])
        .expect(200)
      const served = await d.content('cards/a').expect(200)
      expect(served.body.content).toEqual({
        clip: { caption: CLEAN },
        rel: { $ref: 't/one', caption: CLEAN },
        emb: { caption: CLEAN },
      })
    })

    it('refuses a shared field below a stop keyword, which §5 promises', async () => {
      const { api } = await cards()
      await api
        .put('cards/b', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { clip: { sku: 'A-1' } },
        })
        .expect(200)
      const res = await api
        .put('cards/b', 'de-DE', { type: 'json', content: { clip: { sku: 'B-2' } } })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.clip.sku': 'This field is shared across locales; edit it in `en-US`.',
      })
    })

    it('checks a link below a stop keyword, and puts its target in refs', async () => {
      const { api, cookie, slug } = await cards()
      await api.put('support/contact', 'en-US', { type: 'json', content: { x: 1 } }).expect(200)
      const bad = await api
        .put('cards/c', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { clip: { more: { label: 'Go', href: 'javascript:steal()' } } },
        })
        .expect(422)
      expect(Object.keys(bad.body.fields)).toEqual(['content.clip.more'])

      await api
        .put('cards/c', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { clip: { more: { label: 'Contact', ref: 'support/contact' } } },
        })
        .expect(200)
      const used = await request(app.getHttpServer())
        .get(`/api/v1/projects/${slug}/envs/prod/references/support/contact`)
        .set('Cookie', cookie)
        .expect(200)
      expect(used.body.usedBy).toEqual([
        expect.objectContaining({ key: 'cards/c', locale: 'en-US', path: 'clip.more' }),
      ])
    })

    it('refuses a stray `_component` on the group below a stop keyword', async () => {
      const { api } = await cards()
      const res = await api
        .put('cards/d', 'en-US', {
          type: 'json',
          schema: 'card',
          content: { clip: { specs: { _component: 'card' } } },
        })
        .expect(422)
      expect(Object.keys(res.body.fields)).toEqual(['content.clip.specs._component'])
    })
  })

  describe('a template field', () => {
    const GREETING = {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } },
      },
    }
    const MISMATCH = 'Use exactly these placeholders: {{ name }}.'

    async function greetings(): Promise<Fixture> {
      const it = await fixture(['en-US', 'uk-UA'])
      await it.api
        .put('_schemas/greeting', 'en-US', { type: 'json', content: GREETING })
        .expect(200)
      return it
    }

    it('accepts text with the declared placeholders and refuses text without them', async () => {
      const { api } = await greetings()
      await api
        .put('notes/hello', 'en-US', {
          type: 'json',
          schema: 'greeting',
          content: { text: 'Hi {{ name }}' },
        })
        .expect(200)

      const refused = await api
        .put('notes/hello', 'en-US', { type: 'json', schema: 'greeting', content: { text: 'Hi' } })
        .expect(422)
      expect(refused.body.fields['content.text']).toBe(MISMATCH)
    })

    it('checks a translation on the body it resolves to', async () => {
      const { api } = await greetings()
      await api
        .put('notes/hello', 'en-US', {
          type: 'json',
          schema: 'greeting',
          content: { text: 'Hi {{ name }}' },
        })
        .expect(200)

      const refused = await api
        .put('notes/hello', 'uk-UA', { type: 'json', content: { text: 'Привіт' } })
        .expect(422)
      expect(refused.body.fields['content.text']).toBe(MISMATCH)

      // Inherited from the default locale, whose text is sound.
      await api.put('notes/hello', 'uk-UA', { type: 'json', content: {} }).expect(200)
    })

    it('refuses the same text in a push', async () => {
      const { api, cli } = await greetings()
      const res = await cli
        .bulk({
          documents: [
            {
              key: 'notes/hello',
              locale: 'en-US',
              type: 'json',
              schema: 'greeting',
              content: { text: 'Hi' },
            },
          ],
        })
        .expect(422)
      expect(res.body.fields['documents.0.content.text']).toBe(MISMATCH)
      await api.get('notes/hello', 'en-US').expect(404)
    })
  })

  describe('a plural field', () => {
    const CART = {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string' },
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      },
    }

    async function carts(): Promise<Fixture> {
      const it = await fixture(['en-US', 'uk-UA'])
      await it.api.put('_schemas/cart', 'en-US', { type: 'json', content: CART }).expect(200)
      await it.api
        .put('shop/cart', 'en-US', {
          type: 'json',
          schema: 'cart',
          content: { items: { one: '{{ count }} item', other: '{{ count }} items' } },
        })
        .expect(200)
      return it
    }

    it('holds each locale to its own forms', async () => {
      const { api } = await carts()

      const refused = await api
        .put('shop/cart', 'uk-UA', {
          type: 'json',
          content: { items: { one: '{{ count }} товар', other: '{{ count }} товарів' } },
        })
        .expect(422)
      expect(refused.body.fields).toEqual({
        'content.items': 'Give exactly these forms for uk-UA: one, few, many, other.',
      })

      await api
        .put('shop/cart', 'uk-UA', {
          type: 'json',
          content: {
            items: {
              one: '{{ count }} товар',
              few: '{{ count }} товари',
              many: '{{ count }} товарів',
              other: '{{ count }} товару',
            },
          },
        })
        .expect(200)
    })

    it('refuses a form without the declared placeholders, and one that is not text', async () => {
      const { api } = await carts()
      const res = await api
        .put('shop/cart', 'en-US', {
          type: 'json',
          content: { items: { one: 'One item', other: '' } },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.items.one': 'Use exactly these placeholders: {{ count }}.',
        'content.items.other': 'Write this form as text.',
      })
    })

    it('accepts a translation that leaves the field out, which inherits it whole', async () => {
      const { api } = await carts()
      await api.put('shop/cart', 'uk-UA', { type: 'json', content: { title: 'Кошик' } }).expect(200)
    })

    it('refuses the forms in a push, at the entry', async () => {
      const { cli } = await carts()
      const res = await cli
        .bulk({
          documents: [
            {
              key: 'shop/cart',
              locale: 'uk-UA',
              type: 'json',
              content: { items: { other: '{{ count }} товару' } },
            },
          ],
        })
        .expect(422)
      expect(res.body.fields['documents.0.content.items']).toBe(
        'Give exactly these forms for uk-UA: one, few, many, other.',
      )
    })

    it('refuses a plural that writes its own properties, and a default', async () => {
      const { api } = await fixture()
      const res = await api
        .put('_schemas/cart', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              items: {
                type: 'object',
                'x-quillet': { widget: 'plural' },
                properties: { one: { type: 'string' } },
              },
              seats: {
                type: 'object',
                'x-quillet': { widget: 'plural' },
                default: { other: 'seats' },
              },
            },
          },
        })
        .expect(422)
      expect(res.body.fields).toEqual({
        'content.properties.items.x-quillet':
          'A plural field defines its own forms: remove properties.',
        'content.properties.seats.default': 'This kind of field cannot have a default.',
      })
    })

    it('refuses a plural that would be shared across locales', async () => {
      const { api } = await fixture()
      const res = await api
        .put('_schemas/cart', 'en-US', {
          type: 'json',
          content: {
            type: 'object',
            properties: {
              items: { type: 'object', 'x-quillet': { widget: 'plural', translatable: false } },
              meta: {
                type: 'object',
                'x-quillet': { translatable: false },
                properties: { seats: { type: 'object', 'x-quillet': { widget: 'plural' } } },
              },
            },
          },
        })
        .expect(422)
      expect(res.body.error).toBe('validation_failed')
      expect(res.body.fields).toEqual({
        'content.properties.items.x-quillet.translatable':
          'A plural field is written in each locale: remove translatable.',
        'content.properties.meta.properties.seats.x-quillet.widget':
          'A plural field cannot sit inside a field that is not translatable.',
      })
    })
  })
})
