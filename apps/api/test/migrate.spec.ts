import { NestFactory } from '@nestjs/core'
import { getConnectionToken, getModelToken } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncEveryIndex, warnReservedEnvironments } from '../scripts/migrate'
import { AppModule } from '../src/app.module'
import {
  Environment,
  type EnvironmentDocument,
} from '../src/environments/schemas/environment.schema'
import { apiDirectory } from '../src/openapi/workspace'
import { createProject, registerAndLogin } from './helpers/factory'
import { testMongoUri, testRedisUrl, withTestApp, type TestApp } from './setup'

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
  ],
}

/** The unique ones among them, by the key they are built on. */
const UNIQUE = [
  { projectId: 1, envId: 1, key: 1, locale: 1 },
  { documentId: 1, number: -1 },
  // The dedup rule: one row per set of bytes per project.
  { projectId: 1, sha256: 1 },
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
    // And exactly these on `assets`, for the same reason: it declares its three
    // and nothing else, so a fourth would be one nobody meant — every write of
    // an asset row would then have to maintain it.
    expect(sortedKeys(await indexesOf('assets'))).toEqual(sortedKeys(EXPECTED.assets))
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
describe('the migration job boot', () => {
  /** What the harness owns and this suite sets for itself. */
  const ENV = ['MONGO_URI', 'REDIS_URL', 'SESSION_SECRET', 'BASE_URL', 'DASHBOARD_DIST']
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
   * the application is the last thing a production layer should carry.
   */
  it('compiles the migrate script and neither developer tool', () => {
    const config = JSON.parse(
      readFileSync(join(apiDirectory(), 'tsconfig.migrate.json'), 'utf8'),
    ) as { include: string[] }
    const scripts = config.include.filter((entry) => entry.startsWith('scripts/'))
    expect(scripts).toEqual(['scripts/migrate.ts'])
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
