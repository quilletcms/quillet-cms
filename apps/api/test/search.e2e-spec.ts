import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type DeliverySearchQuery,
} from './helpers/factory'
import { seedAccessProject, type AccessFixture } from './helpers/access'
import { withTestApp, type TestApp } from './setup'

describe('the delivery search route', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let slug: string
  let authorization: string
  let content: ReturnType<typeof docs>
  let read: ReturnType<typeof delivery>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    slug = project.slug
    content = docs(app, cookie, slug, 'prod')
    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    authorization = basicAuth(key.keyId, key.secret)
    read = delivery(app, slug, 'prod', authorization)
  })

  /** Writes a Markdown page and publishes it. */
  const page = async (
    key: string,
    body: string,
    options: { locale?: string; title?: string; tags?: string[] } = {},
  ) => {
    const locale = options.locale ?? 'en-US'
    await content
      .put(key, locale, { type: 'md', content: body, title: options.title, tags: options.tags })
      .expect(200)
    await content.publish([{ key, locale }]).expect(200)
  }

  it('answers a hit naming the page, the heading and the heading’s anchor', async () => {
    await page(
      'docs/cms/publishing',
      '# Publishing\n\nAn introduction.\n\n## Promoting an environment\n\nBefore a promotion the CMS compares the two.',
      { title: 'Publishing' },
    )

    const res = await read.search({ q: 'promotion' }).expect(200)
    expect(res.body.total).toBeGreaterThan(0)
    expect(res.body._meta).toEqual({ q: 'promotion', locale: 'en-US', limit: 10, offset: 0 })
    const section = res.body.hits.find((hit: { anchor: string | null }) => hit.anchor !== null)
    expect(section).toMatchObject({
      key: 'docs/cms/publishing',
      title: 'Publishing',
      heading: 'Promoting an environment',
      anchor: 'promoting-an-environment',
      locale: 'en-US',
    })
    expect(section.snippet).toContain('promotion')
    expect(section.fallbackLocale).toBeUndefined()
    // A document-level hit is the two together, or neither.
    for (const hit of res.body.hits) {
      expect(hit.heading === null).toBe(hit.anchor === null)
    }
  })

  it('forgets a page that is unpublished, and one that is deleted', async () => {
    await page('docs/one', '# One\n\nA unicorn lives here.')
    await page('docs/two', '# Two\n\nA unicorn lives here as well.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBeGreaterThan(1)

    await content.unpublish([{ key: 'docs/one', locale: 'en-US' }]).expect(200)
    await content.del('docs/two', 'en-US').expect(204)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.hits).toEqual([])
  })

  it('hides a subtree when its _index is published with searchable false, and only that subtree', async () => {
    await page('docs/internal/runbook', '# Runbook\n\nA unicorn lives here.')
    await page('docs/public/guide', '# Guide\n\nA unicorn lives here too.')

    await content
      .put('docs/internal/_index', 'en-US', { type: 'json', content: { searchable: false } })
      .expect(200)
    // Saved and not published: nothing a reader is served has moved.
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(2)

    await content.publish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    const after = await read.search({ q: 'unicorn' }).expect(200)
    expect(after.body.hits.map((hit: { key: string }) => hit.key)).toEqual(['docs/public/guide'])
  })

  it('removes a page the moment its own searchable goes false, with no publish', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)

    await content
      .put('docs/intro', 'en-US', {
        type: 'md',
        content: '# Intro\n\nA unicorn lives here.',
        searchable: false,
      })
      .expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(0)

    await content
      .put('docs/intro', 'en-US', {
        type: 'md',
        content: '# Intro\n\nA unicorn lives here.',
        searchable: null,
      })
      .expect(200)
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('falls back to the default locale, and stops as soon as a translation exists', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')

    const fell = await read.search({ q: 'unicorn', locale: 'de-DE' }).expect(200)
    expect(fell.body.hits[0]).toMatchObject({
      key: 'docs/intro',
      locale: 'en-US',
      fallbackLocale: 'en-US',
    })

    // A German translation that does *not* contain the query's terms makes the
    // English hit disappear rather than persist: the reader would be served
    // the German page, which does not say what the snippet promised.
    await page('docs/intro', '# Einleitung\n\nHier wohnt ein Pferd.', { locale: 'de-DE' })
    expect((await read.search({ q: 'unicorn', locale: 'de-DE' }).expect(200)).body.hits).toEqual([])
    // And the English reader is unaffected.
    expect((await read.search({ q: 'unicorn' }).expect(200)).body.total).toBe(1)
  })

  it('stops the fallback at a published translation the editor hid from search', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')
    await page('docs/intro', '# Einleitung\n\nHier wohnt ein Pferd.', { locale: 'de-DE' })

    // The German page stays published — only its `searchable` goes false, so
    // it leaves the index while delivery keeps serving it.
    await content
      .put('docs/intro', 'de-DE', {
        type: 'md',
        content: '# Einleitung\n\nHier wohnt ein Pferd.',
        searchable: false,
      })
      .expect(200)

    // Neither locale answers the German reader: the English hit must not
    // survive, because clicking it serves the German page the editor hid.
    expect((await read.search({ q: 'unicorn', locale: 'de-DE' }).expect(200)).body.hits).toEqual([])
    expect((await read.search({ q: 'Pferd', locale: 'de-DE' }).expect(200)).body.hits).toEqual([])
    // The English reader still has their own page.
    const english = await read.search({ q: 'unicorn' }).expect(200)
    expect(english.body.total).toBe(1)
    expect(english.body.hits[0]).toMatchObject({ key: 'docs/intro', locale: 'en-US' })
  })

  it('filters by prefix and by tags, and answers nothing under _schemas/', async () => {
    await page('docs/guides/intro', '# Intro\n\nA unicorn.', { tags: ['guide', 'beta'] })
    await page('docs/reference/api', '# API\n\nA unicorn.', { tags: ['reference'] })

    const guides = await read.search({ q: 'unicorn', prefix: 'docs/guides/' }).expect(200)
    expect(
      guides.body.hits.every((hit: { key: string }) => hit.key.startsWith('docs/guides/')),
    ).toBe(true)

    const tagged = await read.search({ q: 'unicorn', tags: 'guide,beta' }).expect(200)
    expect(tagged.body.hits.map((hit: { key: string }) => hit.key)).toEqual(['docs/guides/intro'])
    const both = await read.search({ q: 'unicorn', tags: 'guide,reference' }).expect(200)
    expect(both.body.hits).toEqual([])

    expect((await read.search({ q: 'unicorn', prefix: '_schemas/' }).expect(200)).body.total).toBe(
      0,
    )
    await read.search({ q: 'unicorn', prefix: 'not-a-prefix' }).expect(404)
  })

  it('refuses a missing or oversized q, a bad limit and an unreachable offset, with the exact sentences', async () => {
    const refuse = async (params: DeliverySearchQuery, field: string, sentence: string) => {
      const res = await read.search(params).expect(422)
      expect(res.body).toMatchObject({
        error: 'validation_failed',
        message: 'Could not search the content.',
        fields: { [field]: sentence },
      })
    }

    await refuse({}, 'q', 'Enter something to search for.')
    await refuse({ q: '   ' }, 'q', 'Enter something to search for.')
    await refuse({ q: 'a'.repeat(201) }, 'q', 'Use at most 200 characters.')
    await refuse({ q: 'x', limit: 0 }, 'limit', 'Ask for between 1 and 50 results.')
    await refuse({ q: 'x', limit: 51 }, 'limit', 'Ask for between 1 and 50 results.')
    await refuse(
      { q: 'x', limit: 10, offset: 195 },
      'offset',
      'Search reaches the first 200 results.',
    )
  })

  it('refuses a preview token and an instant, and reads an empty one as absent', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')

    const mint = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}/environments/prod`)
      .set('Cookie', cookie)
      .send({ previewUrl: 'https://www.example.com/api/preview' })
      .expect(200)
    expect(mint.body.previewUrl).toBe('https://www.example.com/api/preview')
    const token = (
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/envs/prod/preview-tokens`)
        .set('Cookie', cookie)
        .send({ key: 'docs/intro', locale: 'en-US' })
        .expect(201)
    ).body.token

    const previewed = await read.search({ q: 'unicorn', preview: token }).expect(422)
    expect(previewed.body.fields).toEqual({ preview: 'Search covers published content only.' })

    const pinned = await read.search({ q: 'unicorn', at: '2026-01-01T00:00:00Z' }).expect(422)
    expect(pinned.body.fields).toEqual({ at: 'Search covers published content only.' })

    // Wrong in two ways: the parameter this route does not answer at all is
    // what the caller is told about, not the `limit` they could correct.
    const both = await read.search({ q: 'unicorn', preview: 'x', limit: 0 }).expect(422)
    expect(both.body.fields).toEqual({ preview: 'Search covers published content only.' })

    // A client assembling a query string from optional values writes the
    // parameter for a value it does not have.
    await read.search({ q: 'unicorn', preview: '', at: '' }).expect(200)
  })

  it('echoes the caller’s exact q, and holds two spellings of a phrase apart', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn lives here.')

    // Trimmed and otherwise untouched. The spacing inside a query is the
    // caller's — inside a quoted phrase it is part of the question — and a
    // cache entry shared across spellings would echo somebody else's back here.
    const spaced = await read.search({ q: '  a  unicorn  ' }).expect(200)
    expect(spaced.body._meta.q).toBe('a  unicorn')
    expect(spaced.body.total).toBe(1)

    const single = await read.search({ q: 'a unicorn' }).expect(200)
    expect(single.body._meta.q).toBe('a unicorn')
    expect(single.body.total).toBe(1)
  })

  it('answers a stable ETag, a 304 on a repeat, and a new tag after a publish', async () => {
    await page('docs/intro', '# Intro\n\nA unicorn.')
    const first = await read.search({ q: 'unicorn' }).expect(200)
    const etag = first.headers.etag
    expect(etag).toMatch(/^W\//)
    expect(first.headers['cache-control']).toBe(
      'public, max-age=60, s-maxage=300, stale-while-revalidate=60',
    )
    expect(first.headers.vary).toBe('Authorization')

    const again = await read.search({ q: 'unicorn' }).expect(200)
    expect(again.headers.etag).toBe(etag)
    await request(app.getHttpServer())
      .get(`/d/v1/${slug}/prod/search?q=unicorn`)
      .set('Authorization', authorization)
      .set('If-None-Match', etag)
      .expect(304)

    // A publish retires the cached answer through the generation, which is the
    // bump this listener performs itself.
    await page('docs/second', '# Second\n\nAnother unicorn.')
    const third = await read.search({ q: 'unicorn' }).expect(200)
    expect(third.body.total).toBe(2)
    expect(third.headers.etag).not.toBe(etag)
  })

  it('indexes a very long page, finds it by a word near the top, and caps the snippet', async () => {
    const body = ['# Long', '', 'A unicorn opens the page.', '', 'filler '.repeat(30000)].join('\n')
    await page('docs/long', body)
    const res = await read.search({ q: 'unicorn' }).expect(200)
    expect(res.body.hits[0].key).toBe('docs/long')
    // 180 characters plus at most two ellipses.
    expect(res.body.hits[0].snippet.length).toBeLessThanOrEqual(182)
  })

  it('pages within the window and reports a total that only counts what is reachable', async () => {
    for (let i = 0; i < 12; i++) await page(`docs/p${i}`, `# Page ${i}\n\nA unicorn lives here.`)
    const first = await read.search({ q: 'unicorn', limit: 5 }).expect(200)
    const second = await read.search({ q: 'unicorn', limit: 5, offset: 5 }).expect(200)
    expect(first.body.hits).toHaveLength(5)
    expect(second.body.hits).toHaveLength(5)
    expect(first.body.total).toBe(second.body.total)
    expect(
      new Set([...first.body.hits, ...second.body.hits].map((hit: { key: string }) => hit.key))
        .size,
    ).toBe(10)
  })
})

describe('the delivery search route under access limits', () => {
  let harness: TestApp
  let fx: AccessFixture

  beforeAll(async () => {
    harness = await withTestApp()
    const { cookie } = await registerAndLogin(harness.app)
    fx = await seedAccessProject(harness.app, cookie)
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  const keysOf = (body: { hits: { key: string }[] }) => body.hits.map((hit) => hit.key).sort()
  /** What every live answer carries when no limit the asking key may read shapes it. */
  const SHARED = 'public, max-age=60, s-maxage=300, stale-while-revalidate=60'

  it('leaves a limited folder out of the hits and the total, for a key outside it', async () => {
    // The key inside asks first, so a shared cache entry would be there to serve.
    const inside = await fx.d.M.search({ q: 'unicorn' }).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome', 'site/home'])
    expect(inside.body.total).toBe(2)

    const outside = await fx.d.W.search({ q: 'unicorn' }).expect(200)
    expect(keysOf(outside.body)).toEqual(['site/home'])
    expect(outside.body.total).toBe(1)
  })

  it('answers the key inside its whole search after a key outside was answered', async () => {
    const q = 'unicorn lives writes'
    const outside = await fx.d.W.search({ q }).expect(200)
    expect(keysOf(outside.body)).toEqual(['site/home'])
    expect(outside.body.total).toBe(1)

    const inside = await fx.d.M.search({ q }).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome', 'site/home'])
    expect(inside.body.total).toBe(2)
  })

  it('searches a folder a key may read, with folders denied to it', async () => {
    const res = await fx.d.W.search({ q: 'unicorn', prefix: 'site/' }).expect(200)
    expect(keysOf(res.body)).toEqual(['site/home'])
    expect(res.body.total).toBe(1)
  })

  it('answers a search inside a limited folder as one in a folder with nothing in it', async () => {
    // The key inside asks first, so a shared cache entry would be there to serve.
    const inside = await fx.d.M.search({ q: 'unicorn', prefix: 'email/' }).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome'])

    for (const reader of ['W', 'N'] as const) {
      const denied = await fx.d[reader].search({ q: 'unicorn', prefix: 'email/' }).expect(200)
      const empty = await fx.d[reader].search({ q: 'unicorn', prefix: 'nothing/' }).expect(200)
      expect(denied.body).toMatchObject({ hits: [], total: 0 })
      expect(denied.body).toEqual(empty.body)
      expect(Object.keys(denied.headers).sort()).toEqual(Object.keys(empty.headers).sort())
      // The header a project with no limits sends, so it confirms no guess.
      expect(denied.headers['cache-control']).toBe(empty.headers['cache-control'])
      expect(denied.headers['cache-control']).toBe(SHARED)
    }
  })

  it('answers a key outside every limit a search with no prefix as a shared cache may keep it', async () => {
    for (const reader of ['W', 'N'] as const) {
      const res = await fx.d[reader].search({ q: 'unicorn' }).expect(200)
      expect(keysOf(res.body)).toEqual(['site/home'])
      expect(res.headers['cache-control']).toBe(SHARED)
    }
  })

  it('answers a key outside a limit its own search for the ETag of the search inside', async () => {
    const inside = await fx.d.M.search({ q: 'unicorn', prefix: 'email/' }).expect(200)
    const etag = inside.headers.etag as string
    expect(etag).toBeTruthy()

    const outside = await fx.d.W.search({ q: 'unicorn', prefix: 'email/' }).set(
      'If-None-Match',
      etag,
    )
    expect(outside.status).toBe(200)
    expect(outside.body).toMatchObject({ hits: [], total: 0 })
    expect(outside.headers.etag).not.toBe(etag)
  })
})
