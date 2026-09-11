import { Logger, type INestApplication } from '@nestjs/common'
import { contentHash } from '../src/documents/content-hash'
import { DEFAULT_REF_DEPTH } from '../src/documents/resolved'
import { ResolverService, type ResolveContext } from '../src/documents/resolver.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import { createProject, docs, registerAndLogin, type DocumentsClient } from './helpers/factory'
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

  /** A project with `en` as its default and `de` and `fr` alongside it. */
  type Fixture = {
    api: DocumentsClient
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
      defaultLocale: 'en',
      locales: ['en', 'de', 'fr'],
    })
    const envId = (await app.get(EnvironmentsService).byKey(project.id, 'main'))._id.toString()
    const api = docs(app, cookie, project.slug, 'main')
    const ctx: ResolveContext = { projectId: project.id, envId, defaultLocale: 'en' }

    return {
      api,
      ctx,
      // The depth is explicit because `resolve` has no default: these fixtures
      // hold no references, so the number only has to be a legal one.
      resolve: (key, locale, at = null) =>
        resolver.resolve(ctx, key, locale, at, DEFAULT_REF_DEPTH),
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
      await live(fx, 'landing/hero', 'en', 'json', {
        title: 'Hello',
        body: 'Text',
        cta: 'Get started',
        hero: { headline: 'Big', sub: 'Small' },
      })
      await live(fx, 'landing/hero', 'de', 'json', {
        title: 'Hallo',
        body: 'Text DE',
        hero: { headline: 'Gross' },
      })
      await live(fx, 'landing/complete', 'en', 'json', { title: 'Hello' })
      await live(fx, 'landing/complete', 'de', 'json', { title: 'Hallo' })
      await live(fx, 'landing/de-only', 'de', 'json', { title: 'Nur Deutsch' })
    })

    it('merges against the default locale and reports the fallbacks', async () => {
      const res = await fx.resolve('landing/hero', 'de')
      expect(res).not.toBeNull()
      expect(res?.content).toEqual({
        title: 'Hallo',
        body: 'Text DE',
        cta: 'Get started',
        hero: { headline: 'Gross', sub: 'Small' },
      })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de',
        fallbackLocale: 'en',
        fallbacks: ['cta', 'hero.sub'],
      })
    })

    it('answers with the key and the locale that were asked for', async () => {
      const res = await fx.resolve('landing/hero', 'de')
      expect(res).toMatchObject({ key: 'landing/hero', locale: 'de', type: 'json' })
    })

    it('returns the requested locale untouched when it is complete', async () => {
      const res = await fx.resolve('landing/complete', 'de')
      expect(res?.content).toEqual({ title: 'Hallo' })
      expect(res?._meta.fallbacks).toEqual([])
      expect(res?._meta.fallbackLocale).toBeNull()
    })

    it('does not look the default locale up when it is the one asked for', async () => {
      const res = await fx.resolve('landing/hero', 'en')
      expect(res?.content).toMatchObject({ cta: 'Get started' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('falls back to the default wholesale when only it is published', async () => {
      const res = await fx.resolve('landing/complete', 'fr')
      expect(res?.content).toEqual({ title: 'Hello' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en',
        fallbackLocale: 'en',
        fallbacks: ['*'],
      })
    })

    it('serves a locale that exists without a default to fall back to', async () => {
      const res = await fx.resolve('landing/de-only', 'de')
      expect(res?.content).toEqual({ title: 'Nur Deutsch' })
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de',
        fallbackLocale: null,
        fallbacks: [],
      })
    })
  })

  describe('markdown and text documents', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'docs/intro', 'en', 'md', '# Intro')
      await live(fx, 'docs/guide', 'en', 'md', '# Guide')
      await live(fx, 'docs/guide', 'de', 'md', '# Anleitung')
      await live(fx, 'legal/notice', 'en', 'text', 'All rights reserved.')
    })

    it('falls back wholesale rather than merging text', async () => {
      const res = await fx.resolve('docs/intro', 'de')
      expect(res?.content).toBe('# Intro')
      expect(res?.type).toBe('md')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'en',
        fallbackLocale: 'en',
        fallbacks: ['*'],
      })
    })

    it('serves the translation whole when there is one', async () => {
      const res = await fx.resolve('docs/guide', 'de')
      expect(res?.content).toBe('# Anleitung')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('treats text the same way as markdown', async () => {
      const res = await fx.resolve('legal/notice', 'fr')
      expect(res?.content).toBe('All rights reserved.')
      expect(res?.type).toBe('text')
      expect(res?._meta).toMatchObject({ resolvedLocale: 'en', fallbacks: ['*'] })
    })
  })

  describe('nothing to serve', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.api.put('landing/draft-only', 'en', { type: 'json', content: { a: 1 } }).expect(200)
      await live(fx, 'landing/pulled', 'en', 'json', { a: 1 })
      await fx.api.unpublish([{ key: 'landing/pulled', locale: 'en' }]).expect(200)
    })

    it('returns null for a key that does not exist', async () => {
      expect(await fx.resolve('landing/nope', 'de')).toBeNull()
    })

    it('returns null when neither the locale nor the default is published', async () => {
      expect(await fx.resolve('landing/draft-only', 'de')).toBeNull()
      expect(await fx.resolve('landing/draft-only', 'en')).toBeNull()
    })

    it('returns null once the only published locale has been unpublished', async () => {
      expect(await fx.resolve('landing/pulled', 'de')).toBeNull()
    })
  })

  describe('the metadata of the resolved version', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/meta', 'en', 'json', { title: 'One', cta: 'EN' })
      await fx.api
        .put('landing/meta', 'en', { type: 'json', content: { title: 'Two', cta: 'EN' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/meta', locale: 'en' }]).expect(200)
      await live(fx, 'landing/meta', 'de', 'json', { title: 'Zwei' })
      await live(fx, 'docs/only-en', 'en', 'md', '# Only EN')
    })

    it('reports the requested locale version when the requested locale resolved', async () => {
      const res = await fx.resolve('landing/meta', 'de')
      expect(res?._meta.version).toBe(1)
      const published = await fx.publishedAt('landing/meta', 'de', 1)
      expect(res?._meta.publishedAt).toBe(published.toISOString())
    })

    it('reports the default locale version when the whole document fell back', async () => {
      const res = await fx.resolve('docs/only-en', 'de')
      expect(res?._meta.version).toBe(1)
      const published = await fx.publishedAt('docs/only-en', 'en', 1)
      expect(res?._meta.publishedAt).toBe(published.toISOString())
    })

    it('hashes the resolved payload, not either locale on its own', async () => {
      const res = await fx.resolve('landing/meta', 'de')
      expect(res?._meta.contentHash).toBe(
        contentHash({ key: 'landing/meta', locale: 'de', type: 'json', content: res?.content }),
      )
      // The merged body is neither locale's, so neither locale's stored hash
      // can stand in for it — an ETag built from one would go stale the moment
      // the *other* locale changed.
      const stored = await fx.api.get('landing/meta', 'de').expect(200)
      expect(res?._meta.contentHash).not.toBe(stored.body.contentHash)
    })

    it('gives two locales that resolve alike two different hashes', async () => {
      const de = await fx.resolve('docs/only-en', 'de')
      const fr = await fx.resolve('docs/only-en', 'fr')
      expect(de?.content).toBe(fr?.content)
      expect(de?._meta.contentHash).not.toBe(fr?._meta.contentHash)
    })
  })

  describe('resolving at a past instant', () => {
    let fx: Fixture
    let between: Date

    beforeAll(async () => {
      fx = await fixture()
      await live(fx, 'landing/hero', 'en', 'json', { title: 'EN 1', cta: 'Old CTA' })
      await tick()
      await live(fx, 'landing/hero', 'de', 'json', { title: 'DE 1' })
      between = await fx.publishedAt('landing/hero', 'de', 1)

      await tick()
      await fx.api
        .put('landing/hero', 'en', { type: 'json', content: { title: 'EN 2', cta: 'New CTA' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
    })

    it('resolves both locales at the requested instant, not one now and one then', async () => {
      // The bug this guards: reading `de` at a past instant and its fallback at
      // "now" produces a page that never existed — last year's translation
      // beside this morning's English.
      const then = await fx.resolve('landing/hero', 'de', between)
      expect(then?.content).toEqual({ title: 'DE 1', cta: 'Old CTA' })
      expect(then?._meta).toMatchObject({ resolvedLocale: 'de', fallbacks: ['cta'] })

      const now = await fx.resolve('landing/hero', 'de')
      expect(now?.content).toEqual({ title: 'DE 1', cta: 'New CTA' })
    })

    it('returns null at an instant before anything was published', async () => {
      expect(await fx.resolve('landing/hero', 'de', new Date(0))).toBeNull()
    })

    it('resolves a since-deleted document before its deletion and nothing after', async () => {
      await fx.api.del('landing/hero', 'de').expect(204)
      await fx.api.del('landing/hero', 'en').expect(204)
      await tick()

      // Before it was deleted, it was live, and time travel says what was
      // served rather than what still exists.
      expect(await fx.resolve('landing/hero', 'de', between)).not.toBeNull()
      // At or after the deletion it serves nothing — otherwise `?at=<now>`
      // would be a way to read a deleted document.
      expect(await fx.resolve('landing/hero', 'de', new Date())).toBeNull()
      expect(await fx.resolve('landing/hero', 'de')).toBeNull()
    })
  })

  describe('a type that differs between locales', () => {
    let fx: Fixture
    let warn: jest.SpyInstance

    beforeAll(async () => {
      fx = await fixture()
      // The type is a property of the `(key, locale)` row, so nothing stops an
      // editor creating `de` as markdown where `en` is json.
      await live(fx, 'mixed/page', 'en', 'json', { title: 'Hello' })
      await live(fx, 'mixed/page', 'de', 'md', '# Hallo')
      await live(fx, 'mixed/other', 'en', 'md', '# Hello')
      await live(fx, 'mixed/other', 'de', 'json', { title: 'Hallo' })
    })

    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => {
      warn.mockRestore()
    })

    it('takes the requested locale as authoritative and does not merge', async () => {
      const res = await fx.resolve('mixed/page', 'de')
      expect(res?.type).toBe('md')
      expect(res?.content).toBe('# Hallo')
      expect(res?._meta).toMatchObject({
        resolvedLocale: 'de',
        fallbackLocale: null,
        fallbacks: [],
      })
    })

    it('behaves the same way with the types the other way round', async () => {
      const res = await fx.resolve('mixed/other', 'de')
      expect(res?.type).toBe('json')
      expect(res?.content).toEqual({ title: 'Hallo' })
      expect(res?._meta.fallbacks).toEqual([])
    })

    it('says so in the log, because it is a mistake somebody has to fix', async () => {
      await fx.resolve('mixed/page', 'de')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toMatch(/mixed\/page/)
    })

    it('stays quiet when the two locales agree', async () => {
      await fx.resolve('mixed/page', 'en')
      expect(warn).not.toHaveBeenCalled()
    })
  })
})
