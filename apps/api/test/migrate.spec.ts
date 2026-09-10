import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection } from 'mongoose'
import { syncEveryIndex } from '../scripts/migrate'
import { withTestApp, type TestApp } from './setup'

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
  ],
  document_versions: [
    { documentId: 1, number: -1 },
    { documentId: 1, publishedAt: -1 },
  ],
}

/** The unique ones among them, by the key they are built on. */
const UNIQUE = [
  { projectId: 1, envId: 1, key: 1, locale: 1 },
  { documentId: 1, number: -1 },
]

function isUnique(key: Record<string, number>): boolean {
  return UNIQUE.some((unique) => JSON.stringify(unique) === JSON.stringify(key))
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
    // Every model the connection knows, not only the two asserted on above:
    // the migration is the whole schema's, and a model added later must be
    // covered by it without anybody remembering to add it here.
    expect(report.map((entry) => entry.model).sort()).toEqual(Object.keys(connection.models).sort())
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
