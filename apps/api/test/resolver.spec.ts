import { Logger, type INestApplication } from '@nestjs/common'
import { contentHash } from '../src/documents/content-hash'
import { DEFAULT_REF_DEPTH } from '../src/documents/resolved'
import { ResolverService, type ResolveContext } from '../src/documents/resolver.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  createProject,
  docs,
  registerAndLogin,
  sync,
  type DocumentsClient,
} from './helpers/factory'
import { countQueries } from './helpers/queries'
import { withTestApp, type TestApp } from './setup'

/** Long enough that two publishes land in different milliseconds. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5))
}

describe('locale fallback resolution', () => {
  let harness: TestApp
  let app: INestApplication
  let resolver: ResolverService

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    resolver = app.get(ResolverService)
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A project with `en-US` as its default and `de-DE` and `fr-FR` alongside it. */
  type Fixture = {
    api: DocumentsClient
    /** The owner's session, for the routes `api` does not cover. */
    cookie: string[]
    ctx: ResolveContext
    /** `resolve` bound to this project, defaulting to "what is live now". */
    resolve: (
      key: string,
      locale: string,
      at?: Date | null,
    ) => ReturnType<ResolverService['resolve']>
    /** When a version of a document went live, from its history. */
    publishedAt: (key: string, locale: string, version: number) => Promise<Date>
  }

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    const api = docs(app, cookie, project.slug, 'prod')
    const ctx: ResolveContext = {
      projectId: project.id,
      envId,
      projectSlug: project.slug,
      defaultLocale: 'en-US',
      // This fixture holds no asset references, so the capability is never
      // read; false is the correct answer regardless.
      signPrivateAssets: false,
    }

    return {
      api,
      cookie,
      ctx,
      // The depth is explicit because `resolve` has no default: these fixtures
      // hold no references, so the number only has to be a legal one. The
      // source is explicit for the same reason, and this suite is about what a
      // reader gets.
      resolve: (key, locale, at = null) =>
        resolver.resolve(ctx, key, locale, at, DEFAULT_REF_DEPTH, 'published'),
      publishedAt: async (key, locale, version) => {
        const history = await api.versions(key, locale).expect(200)
        const entry = (history.body.items as { number: number; publishedAt: string }[]).find(
          (row) => row.number === version,
        )
        if (!entry?.publishedAt) throw new Error(`${key}@${locale} v${version} is not published`)
        return new Date(entry.publishedAt)
      },
    }
  }

  /** Saves and publishes one document, so a fixture is one line per locale. */
  async function live(
    fx: Fixture,
    key: string,
    locale: string,
    type: string,
    content: unknown,
  ): Promise<void> {
    await fx.api.put(key, locale, { type, content }).expect(200)
    await fx.api.publish([{ key, locale }]).expect(200)
  }

  describe('json documents', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/hero', 'en-US', 'json', {
        title: 'Hello',
        body: 'Text',
        cta: 'Get started',
        hero: { headline: 'Big', sub: 'Small' },
      })
      await live(fx, 'landing/hero', 'de-DE', 'json', {
        title: 'Hallo',
        body: 'Text DE',
        hero: { headline: 'Gross' },
      })
      await live(fx, 'landing/complete', 'en-US', 'json', { title: 'Hello' })
      await live(fx, 'landing/complete', 'de-DE', 'json', { title: 'Hallo' })
      await live(fx, 'landing/de-only', 'de-DE', 'json', { title: 'Nur Deutsch' })
    })

    it('merges against the default locale and reports the fallbacks', async () => {
      const res = await fx.resolve('landing/hero', 'de-DE')
      expect(res).not.toBeNull()
      expect(res?.content).toEqual({
        title: 'Hallo',
        body: 'Text DE',
        cta: 'Get started',
        hero: { headline: 'Gross', sub: 'Small' },
      })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de-DE',
        fallbackLocale: 'en-US',
        fallbacks: ['cta', 'hero.sub'],
      })
    })

    it('answers with the key and the locale that were asked for', async () => {
      const res = await fx.resolve('landing/hero', 'de-DE')
      expect(res).toMatchObject({ key: 'landing/hero', locale: 'de-DE', type: 'json' })
    })

    it('returns the requested locale untouched when it is complete', async () => {
      const res = await fx.resolve('landing/complete', 'de-DE')
      expect(res?.content).toEqual({ title: 'Hallo' })
      expect(res?._meta.fallbacks).toEqual([])
      expect(res?._meta.fallbackLocale).toBeNull()
    })

    it('does not look the default locale up when it is the one asked for', async () => {
      const res = await fx.resolve('landing/hero', 'en-US')
      expect(res?.content).toMatchObject({ cta: 'Get started' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en-US',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('falls back to the default wholesale when only it is published', async () => {
      const res = await fx.resolve('landing/complete', 'fr-FR')
      expect(res?.content).toEqual({ title: 'Hello' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en-US',
        fallbackLocale: 'en-US',
        fallbacks: ['*'],
      })
    })

    it('serves a locale that exists without a default to fall back to', async () => {
      const res = await fx.resolve('landing/de-only', 'de-DE')
      expect(res?.content).toEqual({ title: 'Nur Deutsch' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de-DE',
        fallbackLocale: null,
        fallbacks: [],
      })
    })
  })

  describe('markdown and text documents', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'docs/intro', 'en-US', 'md', '# Intro')
      await live(fx, 'docs/guide', 'en-US', 'md', '# Guide')
      await live(fx, 'docs/guide', 'de-DE', 'md', '# Anleitung')
      await live(fx, 'legal/notice', 'en-US', 'text', 'All rights reserved.')
    })

    it('falls back wholesale rather than merging text', async () => {
      const res = await fx.resolve('docs/intro', 'de-DE')
      expect(res?.content).toBe('# Intro')
      expect(res?.type).toBe('md')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en-US',
        fallbackLocale: 'en-US',
        fallbacks: ['*'],
      })
    })

    it('serves the translation whole when there is one', async () => {
      const res = await fx.resolve('docs/guide', 'de-DE')
      expect(res?.content).toBe('# Anleitung')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de-DE',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('treats text the same way as markdown', async () => {
      const res = await fx.resolve('legal/notice', 'fr-FR')
      expect(res?.content).toBe('All rights reserved.')
      expect(res?.type).toBe('text')
      expect(res?._meta).toMatchObject({ resolvedLocale: 'en-US', fallbacks: ['*'] })
    })
  })

  describe('nothing to serve', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api
        .put('landing/draft-only', 'en-US', { type: 'json', content: { a: 1 } })
        .expect(200)
      await live(fx, 'landing/pulled', 'en-US', 'json', { a: 1 })
      await fx.api.unpublish([{ key: 'landing/pulled', locale: 'en-US' }]).expect(200)
    })

    it('returns null for a key that does not exist', async () => {
      expect(await fx.resolve('landing/nope', 'de-DE')).toBeNull()
    })

    it('returns null when neither the locale nor the default is published', async () => {
      expect(await fx.resolve('landing/draft-only', 'de-DE')).toBeNull()
      expect(await fx.resolve('landing/draft-only', 'en-US')).toBeNull()
    })

    it('returns null once the only published locale has been unpublished', async () => {
      expect(await fx.resolve('landing/pulled', 'de-DE')).toBeNull()
    })
  })

  describe('the metadata of the resolved version', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/meta', 'en-US', 'json', { title: 'One', cta: 'EN' })
      await fx.api
        .put('landing/meta', 'en-US', { type: 'json', content: { title: 'Two', cta: 'EN' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/meta', locale: 'en-US' }]).expect(200)
      await live(fx, 'landing/meta', 'de-DE', 'json', { title: 'Zwei' })
      await live(fx, 'docs/only-en', 'en-US', 'md', '# Only EN')
    })

    it('reports the requested locale version when the requested locale resolved', async () => {
      const res = await fx.resolve('landing/meta', 'de-DE')
      expect(res?._meta.version).toBe(1)
      const published = await fx.publishedAt('landing/meta', 'de-DE', 1)
      expect(res?._meta.publishedAt).toBe(published.toISOString())
    })

    it('reports the default locale version when the whole document fell back', async () => {
      const res = await fx.resolve('docs/only-en', 'de-DE')
      expect(res?._meta.version).toBe(1)
      const published = await fx.publishedAt('docs/only-en', 'en-US', 1)
      expect(res?._meta.publishedAt).toBe(published.toISOString())
    })

    it('hashes the resolved payload, not either locale on its own', async () => {
      const res = await fx.resolve('landing/meta', 'de-DE')
      expect(res?._meta.contentHash).toBe(
        contentHash({ key: 'landing/meta', locale: 'de-DE', type: 'json', content: res?.content }),
      )
      // The merged body is neither locale's, so neither locale's stored hash
      // can stand in for it — an ETag built from one would go stale the moment
      // the *other* locale changed.
      const stored = await fx.api.get('landing/meta', 'de-DE').expect(200)
      expect(res?._meta.contentHash).not.toBe(stored.body.contentHash)
    })

    it('gives two locales that resolve alike two different hashes', async () => {
      const german = await fx.resolve('docs/only-en', 'de-DE')
      const french = await fx.resolve('docs/only-en', 'fr-FR')
      expect(german?.content).toBe(french?.content)
      expect(german?._meta.contentHash).not.toBe(french?._meta.contentHash)
    })
  })

  describe('resolving at a past instant', () => {
    let fx: Fixture
    let between: Date

    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/hero', 'en-US', 'json', { title: 'EN 1', cta: 'Old CTA' })
      await tick()
      await live(fx, 'landing/hero', 'de-DE', 'json', { title: 'DE 1' })
      between = await fx.publishedAt('landing/hero', 'de-DE', 1)

      await tick()
      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'EN 2', cta: 'New CTA' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    })

    it('resolves both locales at the requested instant, not one now and one then', async () => {
      // The bug this guards: reading `de-DE` at a past instant and its fallback at
      // "now" produces a page that never existed — last year's translation
      // beside this morning's English.
      const then = await fx.resolve('landing/hero', 'de-DE', between)
      expect(then?.content).toEqual({ title: 'DE 1', cta: 'Old CTA' })
      expect(then?._meta).toMatchObject({ resolvedLocale: 'de-DE', fallbacks: ['cta'] })

      const now = await fx.resolve('landing/hero', 'de-DE')
      expect(now?.content).toEqual({ title: 'DE 1', cta: 'New CTA' })
    })

    it('returns null at an instant before anything was published', async () => {
      expect(await fx.resolve('landing/hero', 'de-DE', new Date(0))).toBeNull()
    })

    it('resolves a since-deleted document before its deletion and nothing after', async () => {
      await fx.api.del('landing/hero', 'de-DE').expect(204)
      await fx.api.del('landing/hero', 'en-US').expect(204)
      await tick()

      // Before it was deleted, it was live, and time travel says what was
      // served rather than what still exists.
      expect(await fx.resolve('landing/hero', 'de-DE', between)).not.toBeNull()
      // At or after the deletion it serves nothing — otherwise `?at=<now>`
      // would be a way to read a deleted document.
      expect(await fx.resolve('landing/hero', 'de-DE', new Date())).toBeNull()
      expect(await fx.resolve('landing/hero', 'de-DE')).toBeNull()
    })
  })

  describe('a type that differs between locales', () => {
    let fx: Fixture
    let warn: jest.SpyInstance

    beforeAll(async () => {
      fx = await fixture()
      // The type is a property of the `(key, locale)` row, so nothing stops an
      // editor creating `de-DE` as markdown where `en-US` is json.
      await live(fx, 'mixed/page', 'en-US', 'json', { title: 'Hello' })
      await live(fx, 'mixed/page', 'de-DE', 'md', '# Hallo')
      await live(fx, 'mixed/other', 'en-US', 'md', '# Hello')
      await live(fx, 'mixed/other', 'de-DE', 'json', { title: 'Hallo' })
    })

    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => {
      warn.mockRestore()
    })

    it('takes the requested locale as authoritative and does not merge', async () => {
      const res = await fx.resolve('mixed/page', 'de-DE')
      expect(res?.type).toBe('md')
      expect(res?.content).toBe('# Hallo')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de-DE',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('behaves the same way with the types the other way round', async () => {
      const res = await fx.resolve('mixed/other', 'de-DE')
      expect(res?.type).toBe('json')
      expect(res?.content).toEqual({ title: 'Hallo' })
      expect(res?._meta.fallbacks).toEqual([])
    })

    it('says so in the log, because it is a mistake somebody has to fix', async () => {
      await fx.resolve('mixed/page', 'de-DE')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toMatch(/mixed\/page/)
    })

    it('stays quiet when the two locales agree', async () => {
      await fx.resolve('mixed/page', 'en-US')
      expect(warn).not.toHaveBeenCalled()
    })
  })

  describe('resolving many keys at once', () => {
    /** A component whose `sku` is one value across every locale. */
    const PART = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        sku: { type: 'string', 'x-quillet': { translatable: false } },
      },
      additionalProperties: false,
    }
    const fiftyKeys = Array.from({ length: 50 }, (_, i) => `bulk/k${i}`)
    let fx: Fixture
    let warn: jest.SpyInstance

    // A project, a dozen writes, a 50-document sync and a 50-key publish: under a
    // full four-worker run this setup alone outlasts the ten-second default.
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/hero', 'en-US', 'json', {
        title: 'Hello',
        body: 'Text',
        hero: { headline: 'Big', sub: 'Small' },
      })
      await live(fx, 'landing/hero', 'de-DE', 'json', {
        title: 'Hallo',
        hero: { headline: 'Gross' },
      })
      await live(fx, 'landing/de-only', 'de-DE', 'json', { title: 'Nur Deutsch' })
      await live(fx, 'docs/intro', 'en-US', 'md', '# Intro')
      await live(fx, 'docs/mixed', 'en-US', 'text', 'Plain')
      await live(fx, 'docs/mixed', 'de-DE', 'md', '# Gemischt')

      await fx.api.put('_schemas/part', 'en-US', { type: 'json', content: PART }).expect(200)
      await fx.api.publish([{ key: '_schemas/part' }]).expect(200)
      await fx.api
        .put('components/shared', 'en-US', {
          type: 'json',
          schema: 'part',
          content: { title: 'Widget', sku: 'A1' },
        })
        .expect(200)
      // Bound by the default locale's row: the translation names no schema.
      await fx.api
        .put('components/shared', 'de-DE', { type: 'json', content: { title: 'Teil' } })
        .expect(200)
      // Bound by its folder, which is the one binding only the folder read sees.
      await fx.api
        .put('shelf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'part' } })
        .expect(200)
      await fx.api
        .put('shelf/lamp', 'en-US', { type: 'json', content: { title: 'Lamp', sku: 'L1' } })
        .expect(200)
      await fx.api
        .put('shelf/lamp', 'de-DE', { type: 'json', content: { title: 'Lampe' } })
        .expect(200)
      await fx.api
        .publish([
          { key: 'components/shared', locale: 'en-US' },
          { key: 'components/shared', locale: 'de-DE' },
          { key: 'shelf/lamp', locale: 'en-US' },
          { key: 'shelf/lamp', locale: 'de-DE' },
        ])
        .expect(200)

      await sync(app, fx.cookie, fx.ctx.projectSlug, 'prod')
        .bulk({
          documents: fiftyKeys.map((key, i) => ({
            key,
            locale: 'en-US',
            type: 'text',
            content: `Copy ${i}`,
          })),
        })
        .expect(200)
      await fx.api.publish(fiftyKeys.map((key) => ({ key, locale: 'en-US' }))).expect(200)
    }, 30_000)

    // `docs/mixed` is two types in two locales, which `decide` says out loud.
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => {
      warn.mockRestore()
    })

    it('answers each key exactly as resolve() does at refs=0', async () => {
      const keys = [
        'landing/hero',
        'landing/de-only',
        'docs/intro',
        'docs/mixed',
        'components/shared',
        'shelf/lamp',
        'nothing/here',
      ]
      for (const locale of ['en-US', 'de-DE']) {
        const many = await resolver.resolvePublishedMany(fx.ctx, keys, locale)
        for (const key of keys) {
          expect(many.get(key) ?? null).toEqual(
            await resolver.resolve(fx.ctx, key, locale, null, 0, 'published'),
          )
        }
      }
    })

    it('applies the shared paths of the component the key is bound to', async () => {
      const many = await resolver.resolvePublishedMany(
        fx.ctx,
        ['components/shared', 'shelf/lamp'],
        'de-DE',
      )
      // `sku` comes from the default locale and is not a fallback: it is shared.
      expect(many.get('components/shared')?.content).toEqual({ title: 'Teil', sku: 'A1' })
      expect(many.get('components/shared')?._meta.fallbacks).toEqual([])
      expect(many.get('shelf/lamp')?.content).toEqual({ title: 'Lampe', sku: 'L1' })
      expect(many.get('shelf/lamp')?._meta.fallbacks).toEqual([])
    })

    it('answers a key asked twice once, and a key that is nothing with null', async () => {
      const many = await resolver.resolvePublishedMany(
        fx.ctx,
        ['docs/intro', 'docs/intro', 'nothing/here'],
        'de-DE',
      )
      expect([...many.keys()]).toEqual(['docs/intro', 'nothing/here'])
      expect(many.get('nothing/here')).toBeNull()
    })

    it('asks Mongo the same number of times for 2 keys as for 50', async () => {
      const two = await countQueries(app, () =>
        resolver.resolvePublishedMany(fx.ctx, ['bulk/k0', 'bulk/k1'], 'de-DE'),
      )
      const fifty = await countQueries(app, () =>
        resolver.resolvePublishedMany(fx.ctx, fiftyKeys, 'de-DE'),
      )
      expect(fifty).toBe(two)
      expect(two).toBeLessThanOrEqual(4)
      // A hook that never fired would pass both of the above with nothing
      // counted: these copies are text in one locale, so a row read and a
      // version read, and no schema or folder to ask.
      expect(two).toBe(2)
    })

    it('reads the shared paths once per component, not once per key bound to it', async () => {
      // `shelf/lamp` in both, so both ask the folder once: what differs is only
      // that the second also holds `components/shared`, bound to the same
      // `part`. In de-DE, so both keys merge and the component is asked about.
      const one = await countQueries(app, () =>
        resolver.resolvePublishedMany(fx.ctx, ['shelf/lamp'], 'de-DE'),
      )
      const several = await countQueries(app, () =>
        resolver.resolvePublishedMany(fx.ctx, ['shelf/lamp', 'components/shared'], 'de-DE'),
      )
      expect(several).toBe(one)
      // More than the row and version reads of plain copies: the folder and
      // the component were asked about, so the claim is not about nothing.
      expect(one).toBeGreaterThan(2)
    })

    it('reads a draft never', async () => {
      await fx.api.put('docs/intro', 'en-US', { type: 'md', content: '# Draft' }).expect(200)
      const many = await resolver.resolvePublishedMany(fx.ctx, ['docs/intro'], 'en-US')
      expect(many.get('docs/intro')?.content).not.toBe('# Draft')
      expect(many.get('docs/intro')?.content).toBe('# Intro')
    })
  })
})
