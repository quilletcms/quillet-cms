import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { FoldersService, type EffectiveFolderSettings } from '../src/documents/folders.service'
import { createProject, registerAndLogin, seedIndex } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('folder settings inheritance', () => {
  let harness: TestApp
  let app: INestApplication
  let folders: FoldersService
  let projectId: string
  let envId: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    folders = app.get(FoldersService)
  })

  afterAll(async () => {
    await harness.close()
  })

  // A fresh project per test, so one test's `_index` documents cannot reach
  // another's — every query here is already scoped by project id, which is the
  // cheapest isolation available and also exercises that scoping.
  beforeEach(async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
  })

  /** Seeds one folder's `_index` in this test's project. */
  const seed = (folder: string, settings: unknown, locale = 'en-US') =>
    seedIndex(app, { projectId, envId, folder, settings, locale })

  /** The settings a document at `key` would inherit. */
  const settings = (key: string): Promise<EffectiveFolderSettings> =>
    folders.effectiveSettings(projectId, envId, key, 'en-US')

  it('inherits the nearest ancestor _index setting', async () => {
    await seed('', { searchable: true })
    await seed('docs/', { searchable: true, defaultType: 'md' })
    await seed('docs/internal/', { searchable: false })

    expect(await settings('docs/guides/intro')).toMatchObject({
      searchable: true,
      defaultType: 'md',
    })
    expect(await settings('docs/internal/runbook')).toMatchObject({
      searchable: false,
      defaultType: 'md',
    })
  })

  it('takes each field from the deepest ancestor that defines it', async () => {
    await seed('docs/', { defaultType: 'md', syncSource: 'cli', title: 'Docs' })
    // Names only `searchable`, so everything else still comes from `docs/`.
    await seed('docs/internal/', { searchable: false })

    expect(await settings('docs/internal/runbook')).toEqual({
      searchable: false,
      defaultType: 'md',
      syncSource: 'cli',
      title: 'Docs',
      defaultSchema: null,
    })
  })

  it('defaults to searchable and syncSource any when no _index exists', async () => {
    expect(await settings('orphan/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultSchema: null,
    })
  })

  it('applies a root _index to everything, however deep', async () => {
    await seed('', { syncSource: 'dashboard', order: 3 })

    expect(await settings('home')).toMatchObject({ syncSource: 'dashboard', order: 3 })
    expect(await settings('a/b/c/deep')).toMatchObject({ syncSource: 'dashboard', order: 3 })
  })

  it('lets a folder override the root rather than the root winning by being first', async () => {
    await seed('', { syncSource: 'dashboard' })
    await seed('blog/', { syncSource: 'cli' })

    expect(await settings('blog/post')).toMatchObject({ syncSource: 'cli' })
    expect(await settings('other/page')).toMatchObject({ syncSource: 'dashboard' })
  })

  it('reads _index in the project default locale so settings are not per-translation', async () => {
    await seed('blog/', { syncSource: 'dashboard' }, 'en-US')
    expect(await settings('blog/post')).toMatchObject({ syncSource: 'dashboard' })
  })

  it('ignores an _index written in a non-default locale', async () => {
    // A German editor must not be able to relax the folder's policy for German
    // pages only: folder policy belongs to the folder, not to a translation.
    await seed('blog/', { syncSource: 'cli' }, 'en-US')
    await seed('blog/', { syncSource: 'any', searchable: false }, 'de-DE')

    expect(await settings('blog/post')).toEqual({
      syncSource: 'cli',
      searchable: true,
      defaultSchema: null,
    })
  })

  it('does not let one folder inherit from a sibling', async () => {
    await seed('docs/', { defaultType: 'md' })
    expect(await settings('blog/post')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultSchema: null,
    })
  })

  it('inherits defaultSchema down the tree and lets a child _index override it', async () => {
    await seed('', { defaultSchema: 'page' })
    await seed('landing/', { defaultSchema: 'hero' })

    expect(await settings('about')).toMatchObject({ defaultSchema: 'page' })
    expect(await settings('landing/a')).toMatchObject({ defaultSchema: 'hero' })
    // Still the child's, however deep below it the document sits.
    expect(await settings('landing/promo/spring/a')).toMatchObject({ defaultSchema: 'hero' })
  })

  it('drops a defaultSchema that is not a schema name', async () => {
    await seed('landing/', { defaultSchema: 'Hero Banner', title: 'Landing' })
    // Unusable, so it inherits — and the valid `title` beside it still applies.
    expect(await settings('landing/a')).toMatchObject({ defaultSchema: null, title: 'Landing' })
  })

  it('drops a defaultSchema too long to be a schema key', async () => {
    await seed('landing/', { defaultSchema: 'a'.repeat(600) })
    expect(await settings('landing/a')).toMatchObject({ defaultSchema: null })
  })

  it("never hands a defaultSchema to a folder's own _index", async () => {
    // An `_index` holds the folder's settings, not a body a schema could
    // describe — and a folder that inherited its own default would report it
    // as a binding on the settings document itself.
    await seed('', { defaultSchema: 'page' })

    expect(await settings('landing/_index')).toMatchObject({ defaultSchema: null })
    expect(await settings('_index')).toMatchObject({ defaultSchema: null })
    // The documents beside it still inherit, which is the point of the setting.
    expect(await settings('landing/a')).toMatchObject({ defaultSchema: 'page' })
  })

  it('never hands a defaultSchema to a schema document', async () => {
    // `_schemas/_index` configures the folder like any other, but a schema is
    // not content: binding one to a schema is not a thing.
    await seed('', { defaultSchema: 'page' })
    await seed('_schemas/', { defaultSchema: 'hero', title: 'Schemas' })

    expect(await settings('_schemas/hero')).toMatchObject({
      defaultSchema: null,
      title: 'Schemas',
    })
  })

  it('applies a folder _index to the folder itself, not only to its children', async () => {
    await seed('docs/', { defaultType: 'md' })
    // `docs/_index` describes `docs/`, so `docs/overview` — a direct child —
    // is inside it.
    expect(await settings('docs/overview')).toMatchObject({ defaultType: 'md' })
  })

  it.each([
    ['a string body', 'not an object'],
    ['an array body', ['md']],
    ['a number body', 42],
  ])('skips %s rather than throwing', async (_label, content) => {
    await seed('docs/', { defaultType: 'md' })
    await seed('docs/broken/', content)

    expect(await settings('docs/broken/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultType: 'md',
      defaultSchema: null,
    })
  })

  it('drops a field whose value is the wrong type and keeps the rest', async () => {
    await seed('docs/', { defaultType: 'md', syncSource: 'cli' })
    await seed('docs/odd/', { defaultType: 42, searchable: 'yes', syncSource: 'dashboard' })

    // `defaultType` and `searchable` are unusable, so they inherit; the valid
    // `syncSource` next to them still applies.
    expect(await settings('docs/odd/page')).toEqual({
      defaultType: 'md',
      searchable: true,
      syncSource: 'dashboard',
      defaultSchema: null,
    })
  })

  it('ignores an unknown field rather than letting it through', async () => {
    await seed('docs/', { defaultType: 'md', somethingTheDashboardInvented: 'x' })
    expect(await settings('docs/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultType: 'md',
      defaultSchema: null,
    })
  })

  it('ignores an _index whose value is not one of the allowed choices', async () => {
    await seed('docs/', { syncSource: 'ftp', defaultType: 'yaml' })
    expect(await settings('docs/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultSchema: null,
    })
  })

  it('ignores a soft-deleted _index', async () => {
    const { documentId } = await seed('docs/', { syncSource: 'cli' })
    const { documents } = models()
    await documents.updateOne({ _id: documentId }, { $set: { deletedAt: new Date() } })

    expect(await settings('docs/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultSchema: null,
    })
  })

  it('ignores an _index with no current version', async () => {
    const { documentId } = await seed('docs/', { syncSource: 'cli' })
    const { documents } = models()
    await documents.updateOne({ _id: documentId }, { $set: { currentVersionId: null } })

    expect(await settings('docs/page')).toEqual({
      searchable: true,
      syncSource: 'any',
      defaultSchema: null,
    })
  })

  it('reads the current version, not the published one', async () => {
    // A policy takes effect when it is saved: an editor who has just forbidden
    // CLI writes should not have to publish the folder metadata first.
    const { documentId } = await seed('docs/', { syncSource: 'any' })
    const { documents, versions } = models()
    const draft = await versions.create({
      documentId,
      projectId,
      envId,
      number: 2,
      content: { syncSource: 'dashboard' },
      contentHash: 'unused-in-this-test',
      createdBy: 'user:000000000000000000000000',
    })
    // The published pointer stays on version 1 on purpose.
    await documents.updateOne({ _id: documentId }, { $set: { currentVersionId: draft._id } })

    expect(await settings('docs/page')).toMatchObject({ syncSource: 'dashboard' })
  })

  it('does not leak settings across environments', async () => {
    await seed('docs/', { syncSource: 'cli' })
    const other = await app.get(EnvironmentsService).create(projectId, 'staging', 'Staging')

    const inOther = await folders.effectiveSettings(
      projectId,
      other._id.toString(),
      'docs/page',
      'en-US',
    )
    expect(inOther).toEqual({ searchable: true, syncSource: 'any', defaultSchema: null })
  })

  it('rejects an invalid key rather than resolving settings for it', async () => {
    await expect(settings('docs/../etc')).rejects.toThrow()
  })

  /** The two models, for the tests that have to bend a seeded row. */
  function models() {
    return {
      documents: app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name)),
      versions: app.get<Model<DocumentVersionDocument>>(
        getModelToken(DocumentVersionSchemaClass.name),
      ),
    }
  }
})
