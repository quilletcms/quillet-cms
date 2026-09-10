import { NestFactory } from '@nestjs/core'
import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection } from 'mongoose'
import { AppModule } from '../src/app.module'

/** What one model's reconciliation did, as one line of the job's output. */
export type IndexSyncReport = {
  model: string
  collection: string
  /** Indexes the collection held that the schema no longer declares. */
  dropped: string[]
}

/**
 * Brings every collection's indexes in line with the schema that describes it.
 *
 * `syncIndexes()` per model rather than a hand-written list of `createIndex`
 * calls: the schemas already declare the indexes, and a migration that
 * restated them would be a second list to keep in step with the first — the
 * kind that is right on the day it is written and wrong a release later. It
 * creates what is missing, drops what the schema has stopped declaring, and
 * does nothing at all when the two already agree, which is what makes running
 * this on every deploy safe.
 *
 * Every model the connection knows, taken from the connection rather than
 * enumerated here, so a collection added in a later slice is migrated without
 * anybody remembering to come back to this file.
 *
 * Sequential rather than `Promise.all`: an index build is work for the server,
 * and a deploy hook that asked one mongod to build eleven at once would be a
 * deploy hook that occasionally times out.
 */
export async function syncEveryIndex(connection: Connection): Promise<IndexSyncReport[]> {
  const reports: IndexSyncReport[] = []
  for (const name of Object.keys(connection.models)) {
    const model = connection.models[name]
    const dropped = await model.syncIndexes()
    reports.push({ model: name, collection: model.collection.name, dropped })
  }
  return reports
}

/**
 * The deploy-time step spec §12.3 asks for: index creation as an idempotent
 * migration, never implicit on first write.
 *
 * `autoIndex` is off in production (see `MongoModule`), because an index built
 * lazily by whichever pod happened to serve the first write is an index that
 * is *not there* for the writes before it — and a unique constraint that
 * arrives late accepts the duplicate it existed to refuse, which no later
 * build can remove. So the indexes are built here, before any pod of the new
 * release takes traffic, by a job that can be run again as often as it likes.
 *
 * The whole `AppModule` is booted rather than a bare `mongoose.connect`: the
 * models and their indexes are declared by the modules, and a migration
 * reaching around them would be migrating a schema nobody validated. It is an
 * application *context* — no HTTP server, no port — so nothing here serves a
 * request.
 *
 * One JSON object per line on stdout, matching the application's own logs, so
 * a deploy pipeline reads the job's output the same way it reads everything
 * else. A failure is a non-zero exit: the pods must not roll if the indexes
 * they depend on were not built.
 */
async function migrate(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true })
  try {
    const connection = app.get<Connection>(getConnectionToken())
    for (const report of await syncEveryIndex(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'index.synced', ...report })}\n`)
    }
    process.stdout.write(`${JSON.stringify({ event: 'migrate.complete' })}\n`)
  } finally {
    await app.close()
  }
}

// Only when run as the job, so importing `syncEveryIndex` from a test does not
// dial a database of its own.
if (require.main === module) {
  migrate().then(
    () => process.exit(0),
    (err: unknown) => {
      const reason = err instanceof Error ? (err.stack ?? err.message) : String(err)
      process.stderr.write(`${JSON.stringify({ event: 'migrate.failed', reason })}\n`)
      process.exit(1)
    },
  )
}
