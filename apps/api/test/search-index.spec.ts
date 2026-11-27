import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  Project as ProjectSchemaClass,
  type ProjectDocument,
} from '../src/projects/schemas/project.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import {
  SearchEntry as SearchEntrySchemaClass,
  type SearchEntryDocument,
} from '../src/search/schemas/search-entry.schema'
import { SearchIndexService } from '../src/search/search-index.service'
import { createProject, registerAndLogin, seedDocument, seedIndex } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('SearchIndexService', () => {
  let harness: TestApp
  let app: INestApplication
  let index: SearchIndexService
  let documents: Model<DocumentDocument>
  let entries: Model<SearchEntryDocument>
  let projects: Model<ProjectDocument>
  let projectId: string
  let envId: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    index = app.get(SearchIndexService)
    documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    entries = app.get<Model<SearchEntryDocument>>(getModelToken(SearchEntrySchemaClass.name))
    projects = app.get<Model<ProjectDocument>>(getModelToken(ProjectSchemaClass.name))
  })

  afterAll(async () => {
    await harness.close()
  })

  beforeEach(async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
  })

  /** Seeds a document and marks its first version published, as a publish would. */
  const publish = async (
    key: string,
    content: unknown,
    options: {
      type?: string
      locale?: string
      title?: string | null
      tags?: string[]
      searchable?: boolean | null
    } = {},
  ) => {
    const { documentId, versionId } = await seedDocument(app, {
      projectId,
      envId,
      key,
      content,
      type: options.type ?? 'md',
      locale: options.locale ?? 'en-US',
    })
    await documents.updateOne(
      { _id: documentId },
      {
        $set: {
          publishedVersionId: versionId,
          title: options.title ?? null,
          tags: options.tags ?? [],
          searchable: options.searchable ?? null,
        },
      },
    )
    return { documentId, versionId }
  }

  /**
   * The entries of one key in *this test's* project. Scoped by `projectId`
   * because the harness keeps one database for the whole suite and every test
   * writes its own project into it — an unscoped read would find the
   * `docs/intro` the test before it published.
   */
  const rows = (key: string, locale = 'en-US') =>
    entries
      .find({ projectId, key, locale })
      .sort({ sectionId: 1 })
      .lean<
        {
          key: string
          sectionId: string
          heading: string
          title: string
          text: string
          language: string
          folders: string[]
          tags: string[]
        }[]
      >()
      .exec()

  it('writes one entry per section plus the document’s own, with the folders it sits under', async () => {
    await publish('docs/guides/intro', '# Intro\n\nOpening.\n\n## Getting started\n\nInstall it.', {
      title: 'Intro',
      tags: ['guide'],
    })
    await index.indexDocument(projectId, envId, 'docs/guides/intro', 'en-US')

    const written = await rows('docs/guides/intro')
    expect(written.map((row) => row.sectionId)).toEqual(['', 'getting-started'])
    expect(written[0]).toMatchObject({
      title: 'Intro',
      heading: '',
      language: 'english',
      tags: ['guide'],
      folders: ['', 'docs/', 'docs/guides/'],
    })
    expect(written[1]).toMatchObject({ heading: 'Getting started', title: 'Intro' })
    expect(written[1].text).toContain('Install it.')
  })

  it('titles a document with no title by its last key segment', async () => {
    await publish('docs/guides/intro', 'Body.', { title: null })
    await index.indexDocument(projectId, envId, 'docs/guides/intro', 'en-US')
    expect((await rows('docs/guides/intro'))[0].title).toBe('intro')
  })

  it('takes the language from the locale of the row the text came from', async () => {
    await publish('docs/intro', 'Der Text.', { locale: 'de-DE' })
    await index.indexDocument(projectId, envId, 'docs/intro', 'de-DE')
    expect((await rows('docs/intro', 'de-DE'))[0].language).toBe('german')
  })

  it('is idempotent, and retires a heading that was removed', async () => {
    const { documentId } = await publish('docs/intro', '## One\n\nA.\n\n## Two\n\nB.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect((await rows('docs/intro')).map((row) => row.sectionId)).toEqual(['', 'one', 'two'])

    // Republish with one section gone.
    const { versionId } = await seedDocument(app, {
      projectId,
      envId,
      key: 'docs/intro-second',
      content: '## One\n\nA.',
      type: 'md',
    })
    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: versionId } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect((await rows('docs/intro')).map((row) => row.sectionId)).toEqual(['', 'one'])
  })

  it('writes nothing for an _index or a schema key', async () => {
    await publish('docs/_index', { title: 'Docs' }, { type: 'json' })
    await publish('_schemas/post', { type: 'object' }, { type: 'json' })
    await publish('_lakes/buttons', { ok: { $ref: 'common/done' } }, { type: 'json' })
    await index.indexDocument(projectId, envId, 'docs/_index', 'en-US')
    await index.indexDocument(projectId, envId, '_schemas/post', 'en-US')
    await index.indexDocument(projectId, envId, '_lakes/buttons', 'en-US')
    expect(await entries.countDocuments({ projectId })).toBe(0)
  })

  it('drops the entries of a document that is unpublished, deleted or gone', async () => {
    const { documentId } = await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(1)

    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: null } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)

    await documents.updateOne(
      { _id: documentId },
      { $set: { publishedVersionId: null, deletedAt: new Date() } },
    )
    await index.indexDocument(projectId, envId, 'docs/nothing', 'en-US')
    expect(await rows('docs/nothing')).toHaveLength(0)
  })

  it('honours the document’s own searchable before the folder’s', async () => {
    await publish('docs/secret', 'Body.', { searchable: false })
    await index.indexDocument(projectId, envId, 'docs/secret', 'en-US')
    expect(await rows('docs/secret')).toHaveLength(0)
  })

  it('reads the folder’s searchable from the published _index, not the current one', async () => {
    const { documentId, versionId } = await seedIndex(app, {
      projectId,
      envId,
      folder: 'docs/',
      settings: { searchable: false },
    })
    await publish('docs/intro', 'Body.')

    // Saved and not published: the draft says `false`, and nothing live does.
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(1)

    // Published: now it is what a reader is served by, and the subtree goes.
    await documents.updateOne({ _id: documentId }, { $set: { publishedVersionId: versionId } })
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)
  })

  it('writes nothing at all while the project has search off', async () => {
    await projects.updateOne(
      { _id: projectId },
      { $set: { settings: { search: { enabled: false } } } },
    )
    await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await rows('docs/intro')).toHaveLength(0)
  })

  it('drops an environment’s entries and a project’s entries', async () => {
    await publish('docs/intro', 'Body.')
    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    expect(await index.countEntries(projectId, envId)).toBe(1)

    await index.dropEnvironment(projectId, envId)
    expect(await index.countEntries(projectId, envId)).toBe(0)

    await index.indexDocument(projectId, envId, 'docs/intro', 'en-US')
    await index.dropProject(projectId)
    expect(await entries.countDocuments({ projectId })).toBe(0)
  })

  it('builds the text index and the identity index, and no others', async () => {
    // Two indexes and no more (§3.2). `{ projectId, envId, key }` would be a
    // strict prefix of the identity index, and nothing queries `folders`
    // except beside a `$text`, which the text index serves.
    const built = await entries.collection.indexes()
    const names = built.map((index) => index.name).sort()
    expect(names).toEqual(['_id_', 'projectId_1_envId_1_key_1_locale_1_sectionId_1', 'search_text'])

    const identity = built.find(
      (index) => index.name === 'projectId_1_envId_1_key_1_locale_1_sectionId_1',
    )
    expect(identity?.unique).toBe(true)

    const text = built.find((index) => index.name === 'search_text')
    expect(text?.weights).toEqual({ title: 10, heading: 5, text: 1 })
    expect(text?.default_language).toBe('none')
  })
})
