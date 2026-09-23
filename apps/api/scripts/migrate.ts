import { NestFactory } from '@nestjs/core'
import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection, Types } from 'mongoose'
import { AppModule } from '../src/app.module'
import { parseFolderSettings } from '../src/documents/folder-settings'
import { folderDefaultsApplyTo } from '../src/documents/folders.service'
import { ancestorFolders, INDEX_KEY, INDEX_SEGMENT } from '../src/documents/key.util'
import { effectiveSchemaOf, NO_KEY_BINDING, type KeyBinding } from '../src/documents/views'
import { RESERVED_ENVIRONMENT_KEYS } from '../src/environments/environment-key'
import { collectReferences, refKeysOf } from '../src/schemas/references'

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

/** Content found under an `envId` no environment has, as one line of output. */
export type OrphanReport = {
  project: string
  /** The id the rows were written under. There is no key: nothing names it. */
  envId: string
  documents: number
  versions: number
}

/**
 * Rows written under an `envId` no environment has.
 *
 * What a crashed clone can leave behind between a chunk and its clean-up (§6.2,
 * R10). A **warning**, never a delete: the job reports so an operator can
 * decide, and there is no sweep anywhere that would remove them — the clone's
 * own compensating `deleteMany` is the cleanup, and this is what says when it
 * did not run.
 *
 * It covers the orphaned *versions* too, and by construction rather than by a
 * second query: a clone writes its `promotions` record in the same transaction
 * as the environment row, so a version whose `origin.promotionId` names no
 * record is a version under an environment that was never inserted — one of
 * these very rows.
 *
 * One `distinct` per project rather than one over the collection, so the scan
 * is a prefix of `{ projectId, envId, key, locale }` rather than a walk of all
 * the content there is.
 */
export async function warnOrphanEnvironments(connection: Connection): Promise<OrphanReport[]> {
  const reports: OrphanReport[] = []
  const projects = await connection.models.Project.find()
    .select({ slug: 1 })
    .lean<{ _id: Types.ObjectId; slug: string }[]>()
    .exec()
  for (const project of projects) {
    const used = (await connection.models.Document.distinct('envId', {
      projectId: project._id,
    })) as Types.ObjectId[]
    if (used.length === 0) continue
    const known = await connection.models.Environment.find({ _id: { $in: used } })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec()
    const exists = new Set(known.map((environment) => String(environment._id)))
    for (const envId of used) {
      if (exists.has(String(envId))) continue
      reports.push({
        project: project.slug,
        envId: String(envId),
        documents: await connection.models.Document.countDocuments({ envId }),
        versions: await connection.models.DocumentVersion.countDocuments({ envId }),
      })
    }
  }
  return reports
}

/** What one environment's back-fill did, as one line of the job's output. */
export type BoundSchemaReport = {
  project: string
  env: string
  /** Rows that had a binding and no stamp, and now carry one. */
  stamped: number
}

/**
 * Gives every row stored before `Document.boundSchema` existed the component
 * its body was written under.
 *
 * **Why a migration and not just the write path.** The stamp is the second
 * layer under the refusals that keep a bound document bound: it answers where
 * all four inheritance routes say nothing, so a binding that moves by a route
 * nobody has found yet cannot leave a body unbound — and an unbound body is
 * stored and served exactly as it was sent, which is how a `<script>` reaches
 * the public delivery API. Stamped only on save, it would protect nothing that
 * already exists: every document in every project would stay uncovered until
 * somebody happened to edit it. So it is back-filled here, on the deploy that
 * introduces it.
 *
 * **Idempotent, like everything else in this job.** Only rows whose
 * `boundSchema` is unset are touched, and only where inheritance resolves to a
 * component — so a second run writes nothing, and a row that is genuinely bound
 * to nothing stays that way rather than being given a binding it never had.
 *
 * The binding is resolved exactly as the API resolves it, through the very same
 * `effectiveSchemaOf`, from the three sources that live outside the row: the
 * key's default-locale row, the deepest ancestor `_index` naming a
 * `defaultSchema`, and the reserved singleton key. Re-deriving it here with a
 * second copy of that rule is how the stamp would come to disagree with the
 * reader on the day it matters.
 *
 * Per environment rather than in one pass, because a binding is an
 * environment's fact: the same key in `main` and in `staging` is two documents
 * with two bindings, and one query over the project would have to carry the
 * environment through every map anyway.
 */
export async function backfillBoundSchemas(connection: Connection): Promise<BoundSchemaReport[]> {
  const reports: BoundSchemaReport[] = []
  const projects = await connection.models.Project.find()
    .select({ slug: 1, defaultLocale: 1 })
    .lean<{ _id: Types.ObjectId; slug: string; defaultLocale: string }[]>()
    .exec()

  for (const project of projects) {
    const environments = await connection.models.Environment.find({ projectId: project._id })
      .select({ key: 1 })
      .lean<{ _id: Types.ObjectId; key: string }[]>()
      .exec()

    for (const environment of environments) {
      const stamped = await backfillEnvironment(
        connection,
        project._id,
        environment._id,
        project.defaultLocale,
      )
      if (stamped > 0) reports.push({ project: project.slug, env: environment.key, stamped })
    }
  }
  return reports
}

/** One environment's worth of it, grouped so each component costs one write. */
async function backfillEnvironment(
  connection: Connection,
  projectId: Types.ObjectId,
  envId: Types.ObjectId,
  defaultLocale: string,
): Promise<number> {
  const scope = { projectId, envId, type: 'json' }
  // Every json row of the environment, including the soft-deleted ones at the
  // default locale: such a row goes on binding its key (`defaultLocaleBindings`),
  // so leaving it out would under-stamp its translations.
  const rows = await connection.models.Document.find(scope)
    .select({ key: 1, locale: 1, schemaName: 1, boundSchema: 1, currentVersionId: 1, deletedAt: 1 })
    .lean<
      {
        _id: Types.ObjectId
        key: string
        locale: string
        schemaName?: string | null
        boundSchema?: string | null
        currentVersionId?: Types.ObjectId | null
        deletedAt?: Date | null
      }[]
    >()
    .exec()
  if (rows.length === 0) return 0

  // The folder tree's defaults, read from the `_index` bodies at the default
  // locale — the only rows folder settings are ever read from.
  const indexRows = rows.filter(
    (row) =>
      INDEX_KEY.test(row.key) && row.locale === defaultLocale && (row.deletedAt ?? null) === null,
  )
  const indexVersionIds = indexRows
    .map((row) => row.currentVersionId)
    .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
  const bodies = indexVersionIds.length
    ? await connection.models.DocumentVersion.find({ _id: { $in: indexVersionIds } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
    : []
  const contentOf = new Map(bodies.map((body) => [String(body._id), body.content]))
  const defaultOf = new Map<string, string>()
  for (const row of indexRows) {
    const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
    const name = parseFolderSettings(content).defaultSchema
    if (name !== undefined) defaultOf.set(row.key.slice(0, -INDEX_SEGMENT.length), name)
  }

  // The key's own binding: the default locale's row, deleted or not, and both
  // halves of it — what binds a key is that row's *effective* schema, so a row
  // that arrives already stamped binds its translations by that stamp
  // (`KeyBinding`). The stamps this pass is about to write are not in it, which
  // costs nothing: a translation resolving through a row this pass stamps
  // reaches the same answer down the same route the row itself did.
  const boundByKey = new Map<string, KeyBinding>(
    rows
      .filter((row) => row.locale === defaultLocale)
      .map((row) => [
        row.key,
        { schemaName: row.schemaName ?? null, boundSchema: row.boundSchema ?? null },
      ]),
  )

  /** The deepest ancestor `_index` naming a default, as the reader resolves it. */
  const folderDefaultFor = (key: string): string | null => {
    if (!folderDefaultsApplyTo(key) || INDEX_KEY.test(key)) return null
    // A key the grammar would refuse today cannot be parsed for its ancestors,
    // and a migration is not the place to fail over one: it inherits nothing
    // rather than stopping the deploy.
    let folders: string[]
    try {
      folders = ancestorFolders(key)
    } catch {
      return null
    }
    for (let at = folders.length - 1; at >= 0; at--) {
      const name = defaultOf.get(folders[at])
      if (name !== undefined) return name
    }
    return null
  }

  const byName = new Map<string, Types.ObjectId[]>()
  for (const row of rows) {
    if ((row.deletedAt ?? null) !== null) continue
    if ((row.boundSchema ?? null) !== null) continue
    const { effectiveSchema } = effectiveSchemaOf(
      { key: row.key, type: 'json', schemaName: row.schemaName ?? null, boundSchema: null },
      folderDefaultFor(row.key),
      boundByKey.get(row.key) ?? NO_KEY_BINDING,
    )
    if (effectiveSchema === null) continue
    byName.set(effectiveSchema, [...(byName.get(effectiveSchema) ?? []), row._id])
  }

  let stamped = 0
  for (const [name, ids] of byName) {
    const result = await connection.models.Document.updateMany(
      { _id: { $in: ids } },
      { $set: { boundSchema: name } },
    ).exec()
    stamped += result.modifiedCount ?? ids.length
  }
  return stamped
}

/** What one environment's `publishedRefs` back-fill did, as one line of the job's output. */
export type PublishedRefsReport = {
  project: string
  env: string
  /** Live rows that held no published references, and now hold theirs. */
  stamped: number
}

/**
 * Gives every row that was already live before `Document.publishedRefs` existed
 * the keys its published body points at.
 *
 * Rows live before the field existed hold `[]`, which would hide every one of
 * them from the publish-impact summary and from the cache purge — the two
 * readers that were moved onto it. So it is filled here, on the deploy that
 * introduces it, exactly as `boundSchema` was: a field stamped only on the next
 * publish would protect nothing that already exists.
 *
 * `refs` is derived with the schema in hand and also holds link targets; this
 * reads only `{ "$ref" }` pointers, so a back-filled row can miss a link target
 * until its next publish, which corrects it. The report names the count so an
 * operator knows how many rows were touched.
 *
 * Idempotent, like everything else in this job: only live rows whose
 * `publishedRefs` is empty are read, and a row whose published body points at
 * nothing is left alone rather than written with the `[]` it already holds.
 *
 * Per environment rather than in one pass, because what is live is an
 * environment's fact: the same key in `main` and in `staging` are two rows with
 * two published versions.
 */
export async function backfillPublishedRefs(
  connection: Connection,
): Promise<PublishedRefsReport[]> {
  const reports: PublishedRefsReport[] = []
  const projects = await connection.models.Project.find()
    .select({ slug: 1 })
    .lean<{ _id: Types.ObjectId; slug: string }[]>()
    .exec()

  for (const project of projects) {
    const environments = await connection.models.Environment.find({ projectId: project._id })
      .select({ key: 1 })
      .lean<{ _id: Types.ObjectId; key: string }[]>()
      .exec()

    for (const environment of environments) {
      const stamped = await backfillPublishedRefsIn(connection, project._id, environment._id)
      if (stamped > 0) reports.push({ project: project.slug, env: environment.key, stamped })
    }
  }
  return reports
}

/** One environment's worth of it: one read of the bodies, one write per row. */
async function backfillPublishedRefsIn(
  connection: Connection,
  projectId: Types.ObjectId,
  envId: Types.ObjectId,
): Promise<number> {
  const rows = await connection.models.Document.find({
    projectId,
    envId,
    // A deleted row keeps its pointer — a delete is a statement about now, not
    // a claim the content was never served — but neither reader can see one, so
    // stamping it would only inflate the count an operator reads.
    deletedAt: null,
    publishedVersionId: { $ne: null },
    // Absent as well as empty: a row stored before the field existed does not
    // carry it at all, and `$size: 0` alone would walk straight past the very
    // rows this exists for.
    $or: [{ publishedRefs: { $size: 0 } }, { publishedRefs: { $exists: false } }],
  })
    .select({ publishedVersionId: 1, currentVersionId: 1, refs: 1 })
    .lean<
      {
        _id: Types.ObjectId
        publishedVersionId: Types.ObjectId
        currentVersionId?: Types.ObjectId | null
        refs?: string[]
      }[]
    >()
    .exec()
  if (rows.length === 0) return 0

  // A row whose live version *is* its draft has the answer already: `refs` was
  // derived from that very body, with the schema in hand, so it carries the
  // link targets this pass cannot see.
  const isDraft = (row: {
    publishedVersionId: Types.ObjectId
    currentVersionId?: Types.ObjectId | null
  }) => String(row.publishedVersionId) === String(row.currentVersionId ?? '')
  const needBodies = rows.filter((row) => !isDraft(row))
  const versions = needBodies.length
    ? await connection.models.DocumentVersion.find({
        _id: { $in: needBodies.map((row) => row.publishedVersionId) },
      })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
    : []
  const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

  let stamped = 0
  for (const row of rows) {
    const keys = isDraft(row)
      ? (row.refs ?? [])
      : refKeysOf(collectReferences(contentOf.get(String(row.publishedVersionId))))
    // Nothing to stamp, and writing `[]` over `[]` would make a second run
    // report work it did not do.
    if (keys.length === 0) continue
    await connection.models.Document.updateOne(
      { _id: row._id },
      { $set: { publishedRefs: keys } },
    ).exec()
    stamped++
  }
  return stamped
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
    // Beside the reserved-key warning and for the same reason: a report, not a
    // failure and not a delete. A deploy must not be stopped over rows the job
    // is not allowed to remove, and nothing else removes them either (R10).
    for (const orphan of await warnOrphanEnvironments(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'environment.orphaned', ...orphan })}\n`)
    }
    // After the indexes, because it writes: a back-fill that ran before the
    // unique index was built would be a back-fill over rows the index has not
    // vetted. Silent when there is nothing to do, which is every run after the
    // first.
    for (const report of await backfillBoundSchemas(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'binding.stamped', ...report })}\n`)
    }
    // After the indexes for the same reason, and silent on every run after the
    // first: a row already carrying its published references is not read twice.
    for (const report of await backfillPublishedRefs(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'published.refs.stamped', ...report })}\n`)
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
