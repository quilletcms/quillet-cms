import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import { backup, stageBody } from './helpers/archive'
import { createProject, docs, imports, registerAndLogin, sync } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * Waits for `done`, or gives up after two and a half seconds.
 *
 * For the handlers that deliberately do not await their rebuild — the import's
 * and the toggle-on backfill's — where the response is evidence that nothing
 * stale is served and not yet that everything findable is.
 */
async function poll(done: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await done()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

describe('the search index listener', () => {
  let harness: TestApp
  let app: INestApplication
  let entries: Model<SearchEntryDocument>
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let content: ReturnType<typeof docs>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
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
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    content = docs(app, cookie, slug, 'prod')
  })

  const count = (filter: Record<string, unknown> = {}) =>
    entries.countDocuments({ projectId, envId, ...filter }).exec()

  const write = (key: string, body: string, locale = 'en-US') =>
    content.put(key, locale, { type: 'md', content: body }).expect(200)

  it('indexes a page when it is published and forgets it when it is unpublished', async () => {
    await write('docs/guides/intro', '# Intro\n\nOpening.\n\n## Getting started\n\nInstall it.')
    expect(await count({ key: 'docs/guides/intro' })).toBe(0)

    await content.publish([{ key: 'docs/guides/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/guides/intro' })).toBe(2)

    await content.unpublish([{ key: 'docs/guides/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/guides/intro' })).toBe(0)
  })

  it('forgets a published page when it is deleted', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)

    await content.del('docs/intro', 'en-US').expect(204)
    expect(await count({ key: 'docs/intro' })).toBe(0)
  })

  it('re-evaluates a subtree when a folder’s _index is published, and not when it is only saved', async () => {
    await write('docs/internal/runbook', 'Secret runbook.')
    await write('docs/public/guide', 'Public guide.')
    await content
      .publish([
        { key: 'docs/internal/runbook', locale: 'en-US' },
        { key: 'docs/public/guide', locale: 'en-US' },
      ])
      .expect(200)
    expect(await count()).toBe(2)

    // Saved and not published: the published `_index` has not moved, so
    // nothing a reader is served has, and the index does not move either.
    await content
      .put('docs/internal/_index', 'en-US', { type: 'json', content: { searchable: false } })
      .expect(200)
    expect(await count()).toBe(2)

    // Published: now the subtree goes, and only that subtree.
    await content.publish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(0)
    expect(await count({ key: 'docs/public/guide' })).toBe(1)
    // The `_index` itself is never indexed.
    expect(await count({ key: 'docs/internal/_index' })).toBe(0)

    // Unpublishing it puts the subtree back under whatever its ancestors say.
    await content.unpublish([{ key: 'docs/internal/_index', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(1)
  })

  it('honours a document’s own searchable the moment it is saved, with no publish', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)

    await content
      .put('docs/intro', 'en-US', { type: 'md', content: 'Body.', searchable: false })
      .expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(0)

    // And back to inheriting brings it back.
    await content
      .put('docs/intro', 'en-US', { type: 'md', content: 'Body.', searchable: null })
      .expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)
  })

  it('drops an environment’s entries when the environment is deleted', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const staging = await app.get(EnvironmentsService).byKey(projectId, 'staging')
    const stagingDocs = docs(app, cookie, slug, 'staging')
    await stagingDocs.put('docs/intro', 'en-US', { type: 'md', content: 'Body.' }).expect(200)
    await stagingDocs.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await entries.countDocuments({ projectId, envId: staging._id.toString() })).toBe(1)

    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(await entries.countDocuments({ projectId, envId: staging._id.toString() })).toBe(0)
  })

  it('drops the entries of a locale the project no longer has', async () => {
    await write('docs/intro', 'Body.', 'en-US')
    await write('docs/intro', 'Körper.', 'de-DE')
    await content
      .publish([
        { key: 'docs/intro', locale: 'en-US' },
        { key: 'docs/intro', locale: 'de-DE' },
      ])
      .expect(200)
    expect(await count({ locale: 'de-DE' })).toBe(1)

    // The locale goes only once nothing is written in it, so the German
    // document is deleted first — which is the API's own rule, not this test's.
    await content.del('docs/intro', 'de-DE').expect(204)
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ locales: ['en-US'] })
      .expect(200)
    expect(await count({ locale: 'de-DE' })).toBe(0)
    expect(await count({ locale: 'en-US' })).toBe(1)
  })

  it('drops a project’s entries when search is turned off, and backfills when it is turned on', async () => {
    await write('docs/intro', 'Body.')
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count()).toBe(1)

    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { search: { enabled: false } } })
      .expect(200)
    // Awaited: the 200 on the PATCH is the owner's evidence that the text is
    // out of the database, which is the whole point of the switch.
    expect(await count()).toBe(0)

    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .send({ settings: { search: { enabled: true } } })
      .expect(200)
    // Not awaited: the backfill runs behind the response, so this polls.
    await expect(poll(async () => (await count()) === 1)).resolves.toBe(true)
  })

  it('follows a push that moves only searchable, though the body did not change', async () => {
    const cli = sync(app, cookie, slug, 'prod')
    await cli
      .bulk({
        documents: [{ key: 'docs/intro', locale: 'en-US', type: 'md', content: 'Body.' }],
      })
      .expect(200)
    await content.publish([{ key: 'docs/intro', locale: 'en-US' }]).expect(200)
    expect(await count({ key: 'docs/intro' })).toBe(1)

    // The same bytes again with the flag turned off. `unchanged` is a
    // statement about the *body* — it is a hash compare — so this is the one
    // push whose result says nothing happened and whose row moved.
    const pushed = await cli
      .bulk({
        documents: [
          {
            key: 'docs/intro',
            locale: 'en-US',
            type: 'md',
            content: 'Body.',
            searchable: false,
          },
        ],
      })
      .expect(200)
    expect((pushed.body.results as { status: string }[])[0].status).toBe('unchanged')
    expect(await count({ key: 'docs/intro' })).toBe(0)
  })

  it('puts a subtree back when the folder’s _index is deleted', async () => {
    await write('docs/internal/runbook', 'Secret runbook.')
    await content
      .put('docs/internal/_index', 'en-US', { type: 'json', content: { searchable: false } })
      .expect(200)
    await content
      .publish([
        { key: 'docs/internal/runbook', locale: 'en-US' },
        { key: 'docs/internal/_index', locale: 'en-US' },
      ])
      .expect(200)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(0)

    // A delete announces itself through `announceLiveChange`, which is
    // `PUBLISH_CHANGED` again — so the subtree is re-evaluated against the
    // ancestors the folder has left, which say nothing.
    await content.del('docs/internal/_index', 'en-US').expect(204)
    expect(await count({ key: 'docs/internal/runbook' })).toBe(1)
  })

  it('rebuilds an environment behind the response when an archive is imported', async () => {
    // A project of its own, read back as the archive `quillet backup` writes.
    // One page published and one left as a draft, because what the rebuild has
    // to honour is the publish pointer the archive carries.
    const source = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const sourceDocs = docs(app, cookie, source.slug, 'prod')
    await sourceDocs
      .put('docs/imported', 'en-US', { type: 'md', content: 'Imported body.' })
      .expect(200)
    await sourceDocs.put('docs/draft', 'en-US', { type: 'md', content: 'Draft body.' }).expect(200)
    await sourceDocs.publish([{ key: 'docs/imported', locale: 'en-US' }]).expect(200)
    const archive = await backup(app, cookie, {
      slug: source.slug,
      projectId: source.id,
      locales: ['en-US', 'de-DE'],
      environments: ['prod'],
    })

    // An import writes into an *empty* environment — the API refuses any
    // other, which is why nothing is seeded here and why the handler's delete
    // is a no-op on this path. What it leaves to prove is the other half: the
    // rebuild, which is the only thing in the process that can put an entry in
    // for a document nobody published through this API.
    expect(await count()).toBe(0)
    const api = imports(app, cookie, slug)
    const staged = await api.stage(stageBody(archive)).expect(201)
    expect(staged.body.assets.needed).toEqual([])
    await api.commit(staged.body.id as string).expect(200)

    await expect(poll(async () => (await count({ key: 'docs/imported' })) === 1)).resolves.toBe(
      true,
    )
    // And the draft is not in it, at any point: no code path reaches an entry
    // from an unpublished version.
    expect(await count({ key: 'docs/draft' })).toBe(0)
  })
})
