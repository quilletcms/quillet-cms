import { NestFactory } from '@nestjs/core'
import { getConnectionToken, getModelToken } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  backfillBoundSchemas,
  backfillPublishedRefs,
  syncEveryIndex,
  warnOrphanEnvironments,
  warnReservedEnvironments,
} from '../scripts/migrate'
import { AppModule } from '../src/app.module'
import {
  Environment,
  type EnvironmentDocument,
} from '../src/environments/schemas/environment.schema'
import { apiDirectory } from '../src/openapi/workspace'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { createProject, docs, registerAndLogin } from './helpers/factory'
import {
  TEST_WEBHOOK_SECRET_KEY,
  testMongoUri,
  testRedisUrl,
  withTestApp,
  type TestApp,
} from './setup'

/**
 * The indexes the two content collections must hold once the migration has
 * run.
 *
 * Written out rather than read back off the schemas, for the reason the
 * OpenAPI route list is: a list derived from the models would agree with them
 * whatever they said. These are correctness, not speed — without the first one
 * a key could exist twice in a locale, and without the third two writers could
 * both append version 4 and fork a document's history.
 */
const EXPECTED: Record<string, Record<string, number>[]> = {
  documents: [
    { projectId: 1, envId: 1, key: 1, locale: 1 },
    { projectId: 1, envId: 1, key: 1 },
    { projectId: 1, envId: 1, tags: 1 },
    // Without `envId` on purpose: "may this asset be deleted" is asked across
    // every environment of the project at once.
    { projectId: 1, assets: 1 },
  ],
  document_versions: [
    { documentId: 1, number: -1 },
    { documentId: 1, publishedAt: -1 },
  ],
  assets: [
    { projectId: 1, sha256: 1 },
    { projectId: 1, createdAt: 1, _id: 1 },
    { projectId: 1, mime: 1, createdAt: 1, _id: 1 },
    { projectId: 1, visibility: 1, createdAt: 1, _id: 1 },
    { projectId: 1, folderId: 1, createdAt: 1, _id: 1 },
  ],
  asset_folders: [{ projectId: 1, parentId: 1, name: 1 }],
  users: [{ email: 1 }, { 'github.id': 1 }, { 'google.id': 1 }],
}

/** The unique ones among them, by the key they are built on. */
const UNIQUE = [
  { projectId: 1, envId: 1, key: 1, locale: 1 },
  { documentId: 1, number: -1 },
  // The dedup rule: one row per set of bytes per project.
  { projectId: 1, sha256: 1 },
  // Two folders may not share a name in one place.
  { projectId: 1, parentId: 1, name: 1 },
  // One account per address.
  { email: 1 },
  // One account per provider identity; sparse, because most rows have none.
  { 'github.id': 1 },
  { 'google.id': 1 },
]

function isUnique(key: Record<string, number>): boolean {
  return UNIQUE.some((unique) => JSON.stringify(unique) === JSON.stringify(key))
}

/** Index keys in a stable order, so a set can be compared without one. */
function sortedKeys(keys: Record<string, number>[]): string[] {
  return keys.map((key) => JSON.stringify(key)).sort()
}

describe('the index migration', () => {
  let harness: TestApp
  let connection: Connection

  beforeAll(async () => {
    harness = await withTestApp()
    connection = harness.app.get<Connection>(getConnectionToken())
  })

  afterAll(async () => {
    await harness?.close()
  })

  /** Every index on a collection except the `_id` one Mongo builds itself. */
  async function indexesOf(collection: string): Promise<Record<string, number>[]> {
    const found = (await connection.collection(collection).indexes()) as {
      key: Record<string, number>
      unique?: boolean
    }[]
    return found.filter((index) => index.name !== '_id_').map((index) => index.key)
  }

  /** Whether the collection holds an index on exactly `key`, unique or not. */
  async function holds(collection: string, key: Record<string, number>): Promise<boolean> {
    const found = (await connection.collection(collection).indexes()) as {
      key: Record<string, number>
      unique?: boolean
    }[]
    return found.some(
      (index) =>
        JSON.stringify(index.key) === JSON.stringify(key) &&
        Boolean(index.unique) === isUnique(key),
    )
  }

  it('builds every index the content collections need, from nothing', async () => {
    // Dropped first, so the assertion below is about what the migration did
    // rather than about what booting the application happened to leave behind.
    // This is the state a fresh deployment is in, and the one `autoIndex` is
    // switched off for in production.
    for (const collection of Object.keys(EXPECTED)) {
      await connection.collection(collection).dropIndexes()
      expect(await indexesOf(collection)).toEqual([])
    }

    const report = await syncEveryIndex(connection)

    for (const [collection, keys] of Object.entries(EXPECTED)) {
      for (const key of keys) {
        expect(`${collection} ${JSON.stringify(key)} ${await holds(collection, key)}`).toBe(
          `${collection} ${JSON.stringify(key)} true`,
        )
      }
    }
    // Exactly these on `document_versions`, not merely these: `holds` is a
    // containment check, so it would stay green if the collection grew an index
    // nobody meant — a single-field `documentId`, say, which the compound one
    // already covers and which every append would then have to write. Asserted
    // for this collection alone because `EXPECTED` is the correctness subset
    // for `documents`, which carries speed-only indexes besides.
    expect(sortedKeys(await indexesOf('document_versions'))).toEqual(
      sortedKeys(EXPECTED.document_versions),
    )
    // And exactly these on `assets`, for the same reason: it declares its five
    // and nothing else, so a sixth would be one nobody meant — every write of
    // an asset row would then have to maintain it.
    expect(sortedKeys(await indexesOf('assets'))).toEqual(sortedKeys(EXPECTED.assets))
    // And exactly this one on `asset_folders`, which is the assertion that
    // keeps it at one: every query this collection makes is either a lookup
    // by `_id`, which the implicit index filtered out above already serves, or
    // the whole unique key, a `{projectId, parentId}` prefix of it or a
    // `{projectId}` one. So a declared second index here would be the same
    // unpaid write the paragraph above refuses on `assets`.
    expect(sortedKeys(await indexesOf('asset_folders'))).toEqual(sortedKeys(EXPECTED.asset_folders))
    // And exactly these three on `users`: the address one account is found by,
    // and the two provider identities a sign-in is matched on. A fourth would
    // be an index every sign-in and every profile edit pays for.
    expect(sortedKeys(await indexesOf('users'))).toEqual(sortedKeys(EXPECTED.users))
    // Every model the connection knows, not only the two asserted on above:
    // the migration is the whole schema's, and a model added later must be
    // covered by it without anybody remembering to add it here.
    expect(report.map((entry) => entry.model).sort()).toEqual(Object.keys(connection.models).sort())
  })

  /**
   * An environment the delivery API now shadows — and *only* the one route it
   * really shadows.
   *
   * `@Get(':id')` on the bytes route matches exactly one segment, so what it
   * takes from `DeliveryController` is `/d/v1/{project}/assets/list` and
   * nothing else: `/d/v1/{project}/assets/content/{key}`, at any depth, still
   * reaches the environment. The job names that route rather than claiming the
   * environment's content is unreachable, which it is not. A row written
   * before the key was reserved is the only way one can exist: the API refuses
   * it now, and offers no rename.
   */
  it('warns about an environment named assets, naming the route it shadows', async () => {
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    const environments = harness.app.get<Model<EnvironmentDocument>>(
      getModelToken(Environment.name),
    )
    await environments.create({
      projectId: new Types.ObjectId(project.id),
      key: 'assets',
      name: 'Old',
      isDefault: false,
    })

    expect(await warnReservedEnvironments(connection)).toEqual([
      { project: project.slug, key: 'assets', shadows: `/d/v1/${project.slug}/assets/list` },
    ])

    await environments.deleteMany({ key: 'assets' }).exec()
    expect(await warnReservedEnvironments(connection)).toEqual([])
  })

  /**
   * What a crashed clone leaves behind: rows under an `envId` no environment
   * has (§6.2, R10).
   *
   * A warning and never a delete — asserted by reading the rows back after the
   * report, because the whole point of R10 is that the job reports and an
   * operator decides. Nothing else removes them either: the clone's own
   * compensating `deleteMany` is the cleanup, and this is what says when it did
   * not run.
   */
  it('warns about content under an environment that does not exist, and removes nothing', async () => {
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    const documents = harness.app.get<Model<DocumentDocument>>(
      getModelToken(DocumentSchemaClass.name),
    )
    const versions = harness.app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersionSchemaClass.name),
    )
    const projectId = new Types.ObjectId(project.id)
    const envId = new Types.ObjectId()
    const documentId = new Types.ObjectId()

    await documents.insertMany([
      {
        _id: documentId,
        projectId,
        envId,
        key: 'landing/hero',
        locale: 'en-US',
        type: 'json',
        createdBy: 'user:crashed',
      },
      {
        projectId,
        envId,
        key: 'landing/footer',
        locale: 'en-US',
        type: 'json',
        createdBy: 'user:crashed',
      },
    ])
    await versions.create({
      documentId,
      projectId,
      envId,
      number: 1,
      content: { headline: 'Half a clone' },
      contentHash: 'a'.repeat(64),
      createdBy: 'user:crashed',
    })

    expect(await warnOrphanEnvironments(connection)).toContainEqual({
      project: project.slug,
      envId: envId.toString(),
      documents: 2,
      versions: 1,
    })
    // Still there: a warning, never a delete.
    expect(await documents.countDocuments({ envId }).exec()).toBe(2)
    expect(await versions.countDocuments({ envId }).exec()).toBe(1)

    await documents.deleteMany({ envId }).exec()
    await versions.deleteMany({ envId }).exec()
    expect(
      (await warnOrphanEnvironments(connection)).filter(
        (report) => report.envId === envId.toString(),
      ),
    ).toEqual([])
  })

  it('is idempotent: running it again changes nothing and still succeeds', async () => {
    const first = await syncEveryIndex(connection)
    const after = await indexesOf('documents')

    const second = await syncEveryIndex(connection)
    expect(await indexesOf('documents')).toEqual(after)
    expect(second.map((entry) => entry.model).sort()).toEqual(
      first.map((entry) => entry.model).sort(),
    )
    // Nothing left to drop the second time round: the first run is what
    // reconciled the collections with the schemas.
    expect(second.every((entry) => entry.dropped.length === 0)).toBe(true)
  })

  /**
   * The one index with a clock in it. `syncIndexes` builds it like any other,
   * and the number is asserted because a TTL that drifted — to a day, to a
   * year — would be a retention policy nobody decided.
   */
  it('expires webhook deliveries after thirty days, and holds the worker and listing keysets', async () => {
    await syncEveryIndex(connection)
    const found = (await connection.collection('webhook_deliveries').indexes()) as {
      key: Record<string, number>
      expireAfterSeconds?: number
    }[]
    const ttl = found.find(
      (index) => JSON.stringify(index.key) === JSON.stringify({ createdAt: 1 }),
    )
    expect(ttl?.expireAfterSeconds).toBe(2_592_000)
    expect(
      sortedKeys(
        found
          .filter((index) => index.key._id !== 1 || Object.keys(index.key).length > 1)
          .map((index) => index.key),
      ),
    ).toEqual(
      sortedKeys([
        { createdAt: 1 },
        { status: 1, nextAttemptAt: 1 },
        { subscriptionId: 1, _id: 1 },
        { subscriptionId: 1, status: 1, _id: 1 },
      ]),
    )
    const subscriptions = await indexesOf('webhook_subscriptions')
    expect(sortedKeys(subscriptions)).toEqual(sortedKeys([{ projectId: 1, createdAt: 1 }]))
  })
})

/**
 * The boot the job actually performs.
 *
 * The suites above reach `syncEveryIndex` through `withTestApp`, which builds
 * a testing module *with an HTTP adapter*. `scripts/migrate.ts` does not: it
 * starts an application **context**, where `HttpAdapterHost.httpAdapter` is
 * null. Any module whose init hook reaches for that adapter therefore passes
 * every test in this repository and crashes in the deploy hook — which is the
 * one place a failure stops the rollout. So the job's own boot is exercised
 * here, with a dashboard build present, because that is what the image ships.
 */
/**
 * The stamp is the second layer under every refusal that keeps a bound document
 * bound, and a second layer that covers only new content protects nothing that
 * is already there — so the deploy that introduces `Document.boundSchema`
 * back-fills it. Seeded through the API and then stripped, which is the state
 * every row in every project is in on the day this ships.
 */
describe('the boundSchema back-fill', () => {
  let harness: TestApp
  let documents: Model<DocumentDocument>
  let connection: Connection

  beforeAll(async () => {
    harness = await withTestApp()
    documents = harness.app.get(getModelToken(DocumentSchemaClass.name))
    connection = harness.app.get<Connection>(getConnectionToken())
  })
  afterAll(() => harness?.close())

  /** Every way a binding is inherited, in one environment, then unstamped. */
  async function seeded(): Promise<{ envId: Types.ObjectId }> {
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie, { locales: ['en-US', 'de-DE'] })
    const api = docs(harness.app, cookie, project.slug, 'prod')
    const NOTE = {
      type: 'object',
      properties: { body: { type: 'string' } },
      additionalProperties: false,
    }
    await api.put('_schemas/note', 'en-US', { type: 'json', content: NOTE }).expect(200)
    // By its own `schema`.
    await api
      .put('blog/p', 'en-US', { type: 'json', schema: 'note', content: { body: 'a' } })
      .expect(200)
    // By its key: a translation that names nothing of its own.
    await api.put('blog/p', 'de-DE', { type: 'json', content: { body: 'b' } }).expect(200)
    // By its folder.
    await api
      .put('pages/_index', 'en-US', { type: 'json', content: { defaultSchema: 'note' } })
      .expect(200)
    await api.put('pages/a', 'en-US', { type: 'json', content: { body: 'c' } }).expect(200)
    // Bound to nothing at all, which must stay that way.
    await api.put('loose/x', 'en-US', { type: 'json', content: { anything: 1 } }).expect(200)

    const envId = (await harness.app.get(EnvironmentsService).byKey(project.id, 'prod'))
      ._id as Types.ObjectId

    // The state of every row stored before the field existed.
    await documents.updateMany({ envId }, { $unset: { boundSchema: '' } }).exec()
    return { envId }
  }

  const stampOf = async (envId: Types.ObjectId, key: string, locale: string) =>
    (
      await documents.findOne({ envId, key, locale }).select({ boundSchema: 1 }).lean<{
        boundSchema?: string | null
      }>()
    )?.boundSchema ?? null

  it('gives every inherited binding a stamp, and invents none', async () => {
    const { envId } = await seeded()
    expect(await stampOf(envId, 'blog/p', 'en-US')).toBeNull()

    const reports = await backfillBoundSchemas(connection)
    expect(reports.some((report) => report.stamped > 0)).toBe(true)

    expect(await stampOf(envId, 'blog/p', 'en-US')).toBe('note')
    // The key's binding, read from the default locale's row exactly as the
    // API reads it.
    expect(await stampOf(envId, 'blog/p', 'de-DE')).toBe('note')
    // The folder's.
    expect(await stampOf(envId, 'pages/a', 'en-US')).toBe('note')
    // And the two kinds of row that never carry a binding of their own, plus
    // one that genuinely has none.
    expect(await stampOf(envId, 'pages/_index', 'en-US')).toBeNull()
    expect(await stampOf(envId, '_schemas/note', 'en-US')).toBeNull()
    expect(await stampOf(envId, 'loose/x', 'en-US')).toBeNull()
  })

  it('is idempotent: a second run stamps nothing and changes nothing', async () => {
    const { envId } = await seeded()
    await backfillBoundSchemas(connection)
    const before = await documents.find({ envId }).select({ key: 1, boundSchema: 1 }).lean().exec()

    const again = await backfillBoundSchemas(connection)
    expect(again.every((report) => report.stamped === 0)).toBe(true)

    const after = await documents.find({ envId }).select({ key: 1, boundSchema: 1 }).lean().exec()
    expect(after).toEqual(before)
  })

  it('leaves a stamp that is already there alone', async () => {
    const { envId } = await seeded()
    await documents
      .updateOne({ envId, key: 'pages/a', locale: 'en-US' }, { $set: { boundSchema: 'other' } })
      .exec()

    await backfillBoundSchemas(connection)

    expect(await stampOf(envId, 'pages/a', 'en-US')).toBe('other')
  })
})

describe('the publishedRefs back-fill', () => {
  let harness: TestApp
  let documents: Model<DocumentDocument>
  let connection: Connection

  beforeAll(async () => {
    harness = await withTestApp()
    documents = harness.app.get(getModelToken(DocumentSchemaClass.name))
    connection = harness.app.get<Connection>(getConnectionToken())
  })
  afterAll(() => harness?.close())

  /**
   * Three live rows and a draft, then every `publishedRefs` cleared: the state
   * of an environment published before the field existed.
   */
  async function seeded(): Promise<{ envId: Types.ObjectId }> {
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie, { locales: ['en-US'] })
    const api = docs(harness.app, cookie, project.slug, 'prod')
    await api.put('components/hero', 'en-US', { type: 'json', content: { title: 'A' } }).expect(200)
    // Live and unedited since: its draft is its published version.
    await api
      .put('pages/steady', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
      })
      .expect(200)
    // Live over a body the draft has since dropped the reference from.
    await api
      .put('pages/moved', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
      })
      .expect(200)
    // Live, then deleted: the pointer survives a delete, and neither reader
    // can see the row any more.
    await api
      .put('pages/gone', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
      })
      .expect(200)
    await api
      .publish([{ key: 'pages/steady' }, { key: 'pages/moved' }, { key: 'pages/gone' }])
      .expect(200)
    await api.del('pages/gone', 'en-US').expect(204)
    await api
      .put('pages/moved', 'en-US', { type: 'json', content: { title: 'no hero' } })
      .expect(200)
    // Never published at all.
    await api
      .put('pages/draft', 'en-US', {
        type: 'json',
        content: { hero: { $ref: 'components/hero' } },
      })
      .expect(200)

    const envId = (await harness.app.get(EnvironmentsService).byKey(project.id, 'prod'))
      ._id as Types.ObjectId
    // Unset rather than emptied: a row stored before the field existed does not
    // carry it at all, which is what the back-fill has to find.
    await documents.updateMany({ envId }, { $unset: { publishedRefs: '' } }).exec()
    return { envId }
  }

  const refsOf = async (envId: Types.ObjectId, key: string) =>
    (
      await documents.findOne({ envId, key, locale: 'en-US' }).select({ publishedRefs: 1 }).lean<{
        publishedRefs?: string[]
      }>()
    )?.publishedRefs ?? []

  it('fills what the live body points at, from the draft when the two are the same version', async () => {
    const { envId } = await seeded()

    const reports = await backfillPublishedRefs(connection)
    expect(reports.some((report) => report.stamped > 0)).toBe(true)

    expect(await refsOf(envId, 'pages/steady')).toEqual(['components/hero'])
    // The draft dropped it; the published body is what is read.
    expect(await refsOf(envId, 'pages/moved')).toEqual(['components/hero'])
    // Nothing is live, so there is nothing published to point with.
    expect(await refsOf(envId, 'pages/draft')).toEqual([])
    // Deleted: its pointer is still there and its published body still points
    // at the hero, but no summary and no purge can reach it, so stamping it
    // would only inflate the count the report hands an operator.
    expect(await refsOf(envId, 'pages/gone')).toEqual([])
  })

  it('is idempotent: a second run stamps nothing and changes nothing', async () => {
    const { envId } = await seeded()
    await backfillPublishedRefs(connection)
    const before = await documents
      .find({ envId })
      .select({ key: 1, publishedRefs: 1 })
      .lean()
      .exec()

    const again = await backfillPublishedRefs(connection)
    expect(again.every((report) => report.stamped === 0)).toBe(true)

    const after = await documents.find({ envId }).select({ key: 1, publishedRefs: 1 }).lean().exec()
    expect(after).toEqual(before)
  })
})

describe('the migration job boot', () => {
  /** What the harness owns and this suite sets for itself. */
  const ENV = [
    'MONGO_URI',
    'REDIS_URL',
    'SESSION_SECRET',
    'BASE_URL',
    'DASHBOARD_DIST',
    'WEBHOOK_SECRET_KEY',
  ]
  const saved = new Map<string, string | undefined>()

  beforeAll(() => {
    for (const key of ENV) saved.set(key, process.env[key])
  })

  afterAll(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('starts an application context and syncs the indexes', async () => {
    // A dashboard build, so the static file serving is switched on: an image
    // built from this repository always has one, and the failure this test
    // exists for is in what that switches on.
    const dist = mkdtempSync(join(tmpdir(), 'quillet-dist-'))
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Quillet</title>')
    Object.assign(process.env, {
      MONGO_URI: testMongoUri(),
      REDIS_URL: testRedisUrl(),
      SESSION_SECRET: 'x'.repeat(32),
      BASE_URL: 'http://localhost:3000',
      DASHBOARD_DIST: dist,
      WEBHOOK_SECRET_KEY: TEST_WEBHOOK_SECRET_KEY,
    })

    const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
    try {
      const connection = app.get<Connection>(getConnectionToken())
      expect((await syncEveryIndex(connection)).length).toBeGreaterThan(0)
      await connection.dropDatabase()
    } finally {
      await app.close()
      rmSync(dist, { recursive: true, force: true })
    }
  })
})

describe('the compile the image ships', () => {
  /**
   * The runtime layer copies `apps/api/dist` whole, so whatever this config
   * emits is in the production image. The OpenAPI generator boots `AppModule`
   * to build a Swagger document; it is a developer tool, and a tool that boots
   * the application is the last thing a production layer should carry. The
   * account commands are the other script it ships: an operator runs them
   * inside the container, so they have to be in it.
   */
  it('compiles the migrate script and the account commands, and neither developer tool', () => {
    const config = JSON.parse(
      readFileSync(join(apiDirectory(), 'tsconfig.migrate.json'), 'utf8'),
    ) as { include: string[] }
    const scripts = config.include.filter((entry) => entry.startsWith('scripts/'))
    expect(scripts).toEqual(['scripts/migrate.ts', 'scripts/admin.ts'])
  })

  /**
   * The config above only matters if the image is built from it. Pointing the
   * build stage back at `tsconfig.scripts.json` is the regression this whole
   * change exists to prevent, and without this assertion nothing but
   * `scripts/image-smoke.sh` — which needs a built image — would catch it.
   */
  it('is the config the Dockerfile build stage names', () => {
    const dockerfile = readFileSync(join(apiDirectory(), '..', '..', 'Dockerfile'), 'utf8')
    expect(dockerfile).toContain('tsc -p tsconfig.migrate.json')
    expect(dockerfile).not.toContain('tsc -p tsconfig.scripts.json')
  })
})
