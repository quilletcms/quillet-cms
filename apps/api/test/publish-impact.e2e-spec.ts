import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type DocumentsClient,
  type TestAuth,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

const HERO = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/**
 * A page: two typed slots, so a reference to a draft is refused on publish.
 *
 * One per component type, because a typed slot refuses a document of another
 * type — a page holds its section through `section`, never through `hero`.
 */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
    section: { type: 'object', 'x-quillet': { ref: 'section' } },
  },
  additionalProperties: false,
}

/** A component that itself holds a hero, for the second hop. */
const SECTION = {
  type: 'object',
  properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
  additionalProperties: false,
}

/** `body` as plain text: what it was on Monday, so a save sanitises nothing. */
const PLAIN_NOTE = {
  type: 'object',
  properties: { body: { type: 'string' } },
  additionalProperties: false,
}

/** The same field on Tuesday. Only a publish measures a body against this. */
const RICH_NOTE = {
  type: 'object',
  properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
  additionalProperties: false,
}

/** What the sanitiser strips, and what it leaves. */
const DIRTY = '<p onclick="steal()">Hi<script>steal()</script></p>'
const CLEAN = '<p>Hi</p>'

type Fixture = { api: DocumentsClient; cookie: string[]; slug: string }

describe('publish impact', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE', 'fr-FR'],
    })
    const api = docs(app, cookie, project.slug, 'prod')
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    await api.put('_schemas/section', 'en-US', { type: 'json', content: SECTION }).expect(200)
    await api
      .publish([{ key: '_schemas/hero' }, { key: '_schemas/page' }, { key: '_schemas/section' }])
      .expect(200)
    await api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'A' }, schema: 'hero' })
      .expect(200)
    return { api, cookie, slug: project.slug }
  }

  function impact(it: Fixture, key: string, locale?: string, auth?: TestAuth): request.Test {
    const query = locale ? `?locale=${locale}` : ''
    const req = request(app.getHttpServer()).get(
      `/api/v1/projects/${it.slug}/envs/prod/publish-impact/${key}${query}`,
    )
    const credential = auth ?? it.cookie
    return Array.isArray(credential)
      ? req.set('Cookie', credential)
      : req.set('Authorization', credential)
  }

  /** A CLI key on this project holding exactly `scopes`. */
  async function key(it: Fixture, ...scopes: string[]): Promise<string> {
    const minted = await createKey(app, it.cookie, it.slug, { name: 'CLI', scopes })
    return basicAuth(minted.keyId, minted.secret)
  }

  it('says a draft would go live and nothing else changes', async () => {
    const it = await fixture()
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body).toEqual({
      key: 'components/hero',
      locale: 'en-US',
      version: 1,
      status: 'published',
      affects: [],
      affectsLimit: 200,
      affectsDepth: 2,
      fallbackLocales: ['de-DE', 'fr-FR'],
      problems: {},
      blockers: [],
    })
  })

  it('says how far the list reaches and where it stops', async () => {
    const it = await fixture()
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.affectsLimit).toBe(200)
    expect(res.body.affectsDepth).toBe(2)
  })

  it('says when the current version is already live', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.status).toBe('unchanged')
    expect(res.body.version).toBe(1)
  })

  it('does not write anything: a dry run leaves the document as it was', async () => {
    const it = await fixture()
    await impact(it, 'components/hero').expect(200)
    const after = await it.api.get('components/hero').expect(200)
    expect(after.body.version).toBe(1)
    expect(after.body.publishedVersion).toBeNull()
  })

  it('lists the live documents whose published body uses this one, two hops deep', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('components/section', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
        schema: 'section',
      })
      .expect(200)
    await it.api
      .put('pages/about', 'en-US', {
        type: 'json',
        content: { title: 'About', section: { $ref: 'components/section' } },
        schema: 'page',
      })
      .expect(200)
    // A draft that points here but is not live is not affected.
    await it.api
      .put('pages/draft', 'en-US', {
        type: 'json',
        content: { title: 'Draft', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .publish([{ key: 'components/section' }, { key: 'pages/home' }, { key: 'pages/about' }])
      .expect(200)

    // A new hero version, so there is something to publish.
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)
    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.status).toBe('published')
    expect(res.body.version).toBe(2)
    expect(res.body.affects).toEqual([
      { key: 'components/section', locale: 'en-US' },
      { key: 'pages/about', locale: 'en-US' },
      { key: 'pages/home', locale: 'en-US' },
    ])
  })

  it('ignores a live page whose published body no longer points here', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    // Live version 2 drops the reference; the draft (v3) takes it back. What
    // readers are served no longer points here, so the row is out — whatever
    // the draft says.
    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.affects).toEqual([])
  })

  it('lists a live page whose draft dropped the reference its published body still holds', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    // v1 points at the hero and goes live.
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    // v2 drops it and stays a draft: readers are still served v1.
    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' })
      .expect(200)
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'en-US' }])
  })

  it('finds that page under the reader’s locale when a translation is published', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    // The page exists only in en-US, so a de-DE reader is served its live body
    // whole — and that body still points at the hero the draft has dropped.
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)
    await it.api
      .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' })
      .expect(200)

    const res = await impact(it, 'components/hero', 'de-DE').expect(200)
    expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'de-DE' }])
  })

  it('scopes a translation’s publish to pages in that locale, with no fallback locales', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    for (const locale of ['en-US', 'de-DE']) {
      await it.api
        .put('pages/home', locale, {
          type: 'json',
          content: { title: 'Home', hero: { $ref: 'components/hero' } },
          ...(locale === 'en-US' ? { schema: 'page' } : {}),
        })
        .expect(200)
    }
    // The de-DE hero goes live in the same call: a reference is resolved in the
    // referrer's own locale first, so a de-DE page over a de-DE draft is refused.
    await it.api
      .publish([
        { key: 'components/hero', locale: 'de-DE' },
        { key: 'pages/home' },
        { key: 'pages/home', locale: 'de-DE' },
      ])
      .expect(200)

    const res = await impact(it, 'components/hero', 'de-DE').expect(200)
    expect(res.body.locale).toBe('de-DE')
    expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'de-DE' }])
    expect(res.body.fallbackLocales).toEqual([])
  })

  it('reaches a referrer live only in the default locale, under the reader’s locale', async () => {
    const it = await fixture()
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    // One page, written in en-US only. A de-DE reader falls back to it whole,
    // and the hero inside it is resolved in *their* locale — so publishing the
    // German hero changes what they are served by a page that has no German
    // row at all.
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    await it.api.publish([{ key: 'pages/home' }]).expect(200)

    const res = await impact(it, 'components/hero', 'de-DE').expect(200)
    expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'de-DE' }])
  })

  it('names the locales that will be served this version because they have no live translation', async () => {
    const it = await fixture()
    // The default locale has to be live before a translation may be published
    // over it, so en-US goes first; then de-DE; then a new en-US draft.
    await it.api.publish([{ key: 'components/hero' }]).expect(200)
    await it.api
      .put('components/hero', 'de-DE', { type: 'json', content: { title: 'A de' } })
      .expect(200)
    await it.api.publish([{ key: 'components/hero', locale: 'de-DE' }]).expect(200)
    await it.api
      .put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' })
      .expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.fallbackLocales).toEqual(['fr-FR'])
  })

  it('reports why the publish would be refused, keyed the way the publish would key it', async () => {
    const it = await fixture()
    // components/hero is still a draft: a page pointing at it cannot go live.
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)
    const res = await impact(it, 'pages/home').expect(200)
    expect(res.body.status).toBe('published')
    expect(res.body.problems).toEqual({ 'content.hero': 'Publish "components/hero" first.' })

    // And the real publish agrees, entry-prefixed.
    const refused = await it.api.publish([{ key: 'pages/home' }]).expect(422)
    expect(refused.body.fields).toEqual({
      'documents.0.content.hero': 'Publish "components/hero" first.',
    })
  })

  it('names the document a blocker is about', async () => {
    const it = await fixture()
    await it.api
      .put('pages/home', 'en-US', {
        type: 'json',
        content: { title: 'Home', hero: { $ref: 'components/hero' } },
        schema: 'page',
      })
      .expect(200)

    const res = await impact(it, 'pages/home').expect(200)
    expect(res.body.blockers).toEqual([
      {
        path: 'content.hero',
        message: 'Publish "components/hero" first.',
        target: 'components/hero',
      },
    ])
    // Beside the map, not instead of it: `problems` is the publish's own 422.
    expect(res.body.problems).toEqual({ 'content.hero': 'Publish "components/hero" first.' })
  })

  it('names the schema a blocker asks to publish first', async () => {
    const it = await fixture()
    // A name the fixture does not publish: `page` is already live there.
    await it.api
      .put('_schemas/article', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { title: { type: 'string' } } },
      })
      .expect(200)
    await it.api
      .put('pages/about', 'en-US', {
        type: 'json',
        content: { title: 'About' },
        schema: 'article',
      })
      .expect(200)
    const res = await impact(it, 'pages/about').expect(200)
    expect(res.body.blockers).toEqual([
      {
        path: 'schema',
        message: 'Publish the schema "article" first.',
        target: '_schemas/article',
      },
    ])
  })

  it('leaves target empty for a blocker about the body itself', async () => {
    const it = await fixture()
    // The schema gains a required field after the body was written, which is
    // the one refusal that is about nothing but this document's own content.
    await it.api
      .put('_schemas/hero', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { title: { type: 'string' }, subtitle: { type: 'string' } },
          required: ['title', 'subtitle'],
          additionalProperties: false,
        },
      })
      .expect(200)
    await it.api.publish([{ key: '_schemas/hero' }]).expect(200)

    const res = await impact(it, 'components/hero').expect(200)
    expect(res.body.blockers).toEqual([
      { path: 'content.subtitle', message: 'Missing `subtitle`.', target: null },
    ])
  })

  it('rolls back the one write a dry run can make: the publish’s sanitise', async () => {
    const it = await fixture()
    // The body is stored while `note.body` is a plain string, so the *save*
    // sanitiser has no rich text path to work on and the markup survives. The
    // schema then becomes rich text and goes live, which is the “text on
    // Monday, richtext on Tuesday” case the publish exists to catch: the next
    // publish of this document rewrites the stored version in place.
    await it.api.put('_schemas/note', 'en-US', { type: 'json', content: PLAIN_NOTE }).expect(200)
    await it.api.publish([{ key: '_schemas/note' }]).expect(200)
    await it.api
      .put('components/note', 'en-US', { type: 'json', content: { body: DIRTY }, schema: 'note' })
      .expect(200)
    await it.api.put('_schemas/note', 'en-US', { type: 'json', content: RICH_NOTE }).expect(200)
    await it.api.publish([{ key: '_schemas/note' }]).expect(200)

    const before = await it.api.get('components/note').expect(200)
    expect(before.body.content).toEqual({ body: DIRTY })

    await impact(it, 'components/note').expect(200)

    const after = await it.api.get('components/note').expect(200)
    expect(after.body.content).toEqual({ body: DIRTY })
    expect(after.body.contentHash).toBe(before.body.contentHash)
    expect(after.body.version).toBe(before.body.version)

    // And the write the dry run undid is real: the publish makes it.
    await it.api.publish([{ key: 'components/note' }]).expect(200)
    const published = await it.api.get('components/note').expect(200)
    expect(published.body.content).toEqual({ body: CLEAN })
    expect(published.body.contentHash).not.toBe(before.body.contentHash)
  })

  it('needs the publish’s own scope, because it does the publish’s own work', async () => {
    const it = await fixture()
    const readOnly = await key(it, 'content:read')
    const refused = await impact(it, 'components/hero', undefined, readOnly).expect(403)
    expect(refused.body.message).toMatch(/content:publish/)

    const publisher = await key(it, 'content:read', 'content:publish')
    const allowed = await impact(it, 'components/hero', undefined, publisher).expect(200)
    expect(allowed.body.key).toBe('components/hero')
  })

  it('refuses a key that names nothing the way a publish does', async () => {
    const it = await fixture()
    const res = await impact(it, 'pages/nowhere').expect(422)
    expect(res.body.fields).toEqual({ 'pages/nowhere': 'Document not found.' })
  })

  it('refuses a locale the project does not have', async () => {
    const it = await fixture()
    const res = await impact(it, 'components/hero', 'xx-XX').expect(422)
    expect(res.body.fields).toEqual({ locale: 'This project does not have a xx-XX locale.' })
  })
})
