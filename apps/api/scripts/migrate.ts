import { NestFactory } from '@nestjs/core'
import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection, Types } from 'mongoose'
import { AppModule } from '../src/app.module'
import { RESERVED_ENVIRONMENT_KEYS } from '../src/environments/environments.controller'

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
 * Environments whose key the delivery API now reserves, and the one route each
 * of them loses.
 *
 * The collision is narrower than it looks: the bytes route's `@Get(':id')`
 * matches exactly one segment, so all it takes from `DeliveryController` is
 * `/d/v1/{project}/assets/list`. `/d/v1/{project}/assets/content/{key}` — and
 * any deeper key — still reaches the environment, so its *content* is not
 * unreachable and the job must not say it is.
 *
 * Nor is it renamed here. That is a decision for the project's owner, and the
 * API has no rename either: an operator who wants the key back can only delete
 * the environment (losing its documents) and recreate it under another name,
 * which is why the job reports rather than acts. The route is named so the
 * operator can see exactly what a caller would have to move.
 *
 * Read straight off the connection's models rather than through a service:
 * this runs in an application context with no HTTP surface, and a migration
 * that booted a controller to ask it a question would be a migration that
 * fails for a reason having nothing to do with the database.
 */
export async function warnReservedEnvironments(
  connection: Connection,
): Promise<{ project: string; key: string; shadows: string }[]> {
  const environments = await connection.models.Environment.find({
    key: { $in: RESERVED_ENVIRONMENT_KEYS },
  })
    .select({ projectId: 1, key: 1 })
    .lean<{ projectId: Types.ObjectId; key: string }[]>()
    .exec()
  if (environments.length === 0) return []
  const projects = await connection.models.Project.find({
    _id: { $in: environments.map((environment) => environment.projectId) },
  })
    .select({ slug: 1 })
    .lean<{ _id: Types.ObjectId; slug: string }[]>()
    .exec()
  const slugOf = new Map(projects.map((project) => [String(project._id), project.slug]))
  // The id where a project has gone missing: an orphaned environment is still
  // worth reporting, and an operator can find it by that.
  return environments.map((environment) => {
    const project = slugOf.get(String(environment.projectId)) ?? String(environment.projectId)
    return { project, key: environment.key, shadows: `/d/v1/${project}/assets/list` }
  })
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
    // On stdout with everything else, and not a failure: the deployment is
    // correct, and one environment in it has lost a single delivery route to
    // the bytes route. A job that exited non-zero here would stop a rollout
    // over data it is not allowed to change — and cannot change, since the API
    // has no rename.
    for (const shadowed of await warnReservedEnvironments(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'environment.reserved', ...shadowed })}\n`)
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
