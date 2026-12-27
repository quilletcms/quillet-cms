import { Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { InjectModel } from '@nestjs/mongoose'
import type { ValidateFunction } from 'ajv'
import { Types, type ClientSession, type Model } from 'mongoose'
import { assetPropertiesIn, type AssetProperty } from '../assets/asset-references'
import type { FieldErrors } from '../common/errors/field-error'
import {
  documentFilterIn,
  scopeOf,
  type ContentContext,
  type ContentScope,
} from '../documents/context'
import { ABOVE_EVERY_KEY } from '../documents/key.util'
import {
  NO_SHARED_PATHS,
  NO_WHOLE_PATHS,
  type SharedPaths,
  type WholePaths,
} from '../documents/merge'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { createAjv } from './ajv'
import {
  cycleFrom,
  deepestEmbedder,
  depthOf,
  embedGraphOf,
  MAX_EMBED_DEPTH,
  withComponent,
  wouldCycle,
  withNamedBlocks,
  wouldNest,
} from './composition'
import { previewFieldOf } from './preview'
import { referencePropertiesIn, type ReferenceProperty } from './references'
import {
  descendSchema,
  pathsWithWidget,
  sharedPathsOf,
  wholePathsOf,
  type QualifiedPattern,
  type SchemaDescent,
} from './schema-paths'
import { SCHEMAS_PREFIX, schemaNameOf } from './schema-key'
import { isSingletonSchema } from './singletons'
import { bareRefsIn, forEachSchemaNode } from './schema-walk'
import { SCHEMA_CHANGED, type SchemaChangedEvent } from './schemas.events'
import { validateBody } from './validate'
import { validatePlurals, validateTemplates } from './widget-rules'

/**
 * Which version of a schema a check reads.
 *
 * `current` is the draft head, so a schema and the content it describes can
 * change together in one push; `published` is what is live, which is the only
 * thing publishing may measure against — see §3.1.
 */
export type SchemaMode = 'current' | 'published'

/** A schema ready to check a body with, or the reason it is not. */
export type CompiledSchema =
  | { ok: true; validate: ValidateFunction }
  /** ajv's own words, for the schema author — never shown to a content editor. */
  | { ok: false; reason: string }

/**
 * What checking one body against one named schema came to.
 *
 * Four answers rather than a field map and a null, because the three failures
 * are reported in three different places: `invalid` is about the body and lands
 * on `content.*`, while `missing` and `broken` are about the *binding* and land
 * on `schema` — and each caller words them differently (a save says the schema
 * does not exist, a publish says to publish it first).
 */
export type SchemaCheck =
  | { outcome: 'ok' }
  | { outcome: 'missing' }
  | { outcome: 'broken' }
  | { outcome: 'invalid'; fields: FieldErrors }

/**
 * What one batch has already worked out about its environment's schemas.
 *
 * A push of five hundred documents in one folder asks the same two questions
 * five hundred times — which names exist, and what does `hero` compile to — and
 * both answers are reads inside the transaction. Threaded through the write the
 * way `checked` folder settings are, for the same reason.
 *
 * `forget` is what keeps it honest: a batch may *write* a schema, and every
 * answer taken before that is about the environment as it was. It is the same
 * reaction `SCHEMA_CHANGED` causes in the process-wide cache.
 *
 * Every key here is `${mode}:${name}` with no project or environment in it,
 * which is sound only because one of these never crosses either: a cache is
 * created per push, per publish, per references request and per single write,
 * and each of those is one `ContentContext`. Anything that threaded one
 * through two scopes would serve another environment's `hero`.
 */
export type SchemaBatchCache = {
  names?: Set<string>
  /**
   * Which of those names are singleton components (§6.6).
   *
   * Memoised beside `names` and for the same reason: every json write asks it —
   * the key's implicit binding and the "one instance" refusals are read from
   * it — and the answer is one read of the environment's schema bodies, which a
   * push of five hundred documents must not make five hundred times.
   */
  singletons?: Set<string>
  /** The bodies themselves, so two questions about one schema are one read. */
  stored: Map<string, StoredSchema | null>
  compiled: Map<string, CompiledSchema | null>
  /** One descent per schema: see `describe` for what it answers. */
  paths: Map<string, SchemaDescent>
}

export function newSchemaBatchCache(): SchemaBatchCache {
  return { stored: new Map(), compiled: new Map(), paths: new Map() }
}

export function forgetSchemaBatchCache(cache: SchemaBatchCache | undefined): void {
  if (!cache) return
  cache.names = undefined
  cache.singletons = undefined
  cache.stored.clear()
  cache.compiled.clear()
  cache.paths.clear()
}

/** How a caller says which session to read in, and what it already knows. */
export type SchemaReadOptions = {
  session?: ClientSession | null
  cache?: SchemaBatchCache
  /**
   * Schema names this very call is making live.
   *
   * A publish is one decision: a batch that publishes `hero` and the pages
   * under it must measure those pages against the `hero` it is about to serve,
   * not the one it is replacing. For those names — and only inside that call —
   * `published` reads the current version, because that is the version the
   * transaction is committing.
   */
  alsoPublishing?: ReadonlySet<string>
}

/**
 * How long a compiled validator may be answered with before it is rebuilt.
 *
 * `SCHEMA_CHANGED` is an in-process event and the API runs on more than one
 * replica, so the pod that did not serve a save never hears about it: without
 * an age, a validator with another schema `$ref`d into it stays stale until its
 * own schema is written or the process restarts. Five minutes is long enough
 * that a push of five hundred documents compiles each schema once and short
 * enough that "it saves on retry" is not a bug anybody has to reproduce.
 */
export const COMPILED_TTL_MS = 5 * 60_000

/** A schema document's body, as stored. */
type StoredSchema = { versionId: string; content: Record<string, unknown> }

/** One cached validator, with the two things that decide whether it still counts. */
type CompiledEntry = {
  compiled: CompiledSchema
  /** When it was built, for the TTL. */
  at: number
  /** The environment's invalidation counter at the moment the read began. */
  generation: number
}

/**
 * A copy of a schema with every `$id` taken out of it.
 *
 * The second lock on the rule `meta-validation` states: a schema is addressed
 * by its key and by nothing else, and ajv registers one under its `$id` as well
 * as under the name it is given. A body carrying `$id: "cta"` therefore takes
 * `cta`'s place in this instance's registry — and because the registry is built
 * per compile, the collision surfaces on whichever *other* schema happens to
 * name both. The gate refuses such a body on save; this is what keeps a body
 * stored before that rule existed from bricking its neighbours, and it is the
 * same defence `types.generator.prepare` already applies for the same reason.
 *
 * A copy rather than a delete in place, because the caller is holding a body
 * read from the database and, on `compileDraft`, the very object about to be
 * written.
 */
function withoutIds(content: unknown): object {
  const copy = structuredClone(content)
  forEachSchemaNode(copy, (node) => {
    delete node.$id
  })
  return copy as object
}

/** Everything the rest of the API asks about the schemas of an environment. */
@Injectable()
export class SchemasService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
  ) {}

  /**
   * Compiled validators, by environment and then by
   * `${mode}:${name}:${versionId}`.
   *
   * Compiling is ajv generating and evaluating JavaScript, which is far and
   * away the most expensive thing on the write path; the version id in the key
   * is what makes the *direct* entry safe to keep — a schema that changed has a
   * new version, so its own stale entry can never be answered with.
   *
   * The transitive entry is the hard one, and is why this is invalidated an
   * environment at a time rather than an entry at a time: a validator is
   * compiled with every schema it `$ref`s baked into it, so saving `cta`
   * changes what `page` means while `page`'s own version stands still.
   *
   * Process-local, and deliberately so — but that is also its weakness, and the
   * reason for the two guards below. `SCHEMA_CHANGED` is an in-process event
   * (unlike the Redis-backed delivery invalidation), so with more than one
   * replica the pod that did not serve the save never hears about it. `at` is
   * what heals that: an entry older than `COMPILED_TTL_MS` is a miss wherever
   * it is, which also stops this map from being a slow leak of compiled
   * validators for every environment the pod has ever touched.
   */
  private readonly compiledByEnv = new Map<string, Map<string, CompiledEntry>>()

  /**
   * How many times each environment's schemas have been announced as changed.
   *
   * The second guard, and the one the TTL cannot give: a compile that *started*
   * before the invalidation would otherwise store its result after it, and the
   * entry would be answered with for the rest of the TTL. Captured before the
   * read the compile is built from and compared on the way out, so an entry
   * built from a picture the environment has since left is never stored as a
   * current one.
   */
  private readonly generationByEnv = new Map<string, number>()

  /**
   * A schema in this environment changed, so nothing compiled from it is
   * trustworthy any more.
   *
   * Both halves matter. Dropping the map frees the validators now; bumping the
   * generation is what catches the compile that is already in flight and about
   * to store an entry the drop cannot reach.
   *
   * The listener holds no state of its own and cannot fail: `@nestjs/event-emitter`
   * wraps every listener in a try/catch, so this must be the kind of work that
   * has nothing to report — forgetting is exactly that.
   */
  @OnEvent(SCHEMA_CHANGED)
  onSchemaChanged(event: SchemaChangedEvent): void {
    this.compiledByEnv.delete(event.envId)
    this.generationByEnv.set(event.envId, this.generationOf(event.envId) + 1)
  }

  /** This environment's invalidation counter, zero until it first changes. */
  private generationOf(envId: string): number {
    return this.generationByEnv.get(envId) ?? 0
  }

  /**
   * A cached validator that is still worth answering with, or `undefined`.
   *
   * Three ways to be a miss: nothing stored, an entry built before the last
   * invalidation this process saw, and an entry older than the TTL — which is
   * the only one that can catch an invalidation raised on another replica.
   * A rejected entry is dropped rather than left to be rejected again.
   */
  private cachedEntry(envId: string, key: string): CompiledSchema | undefined {
    const forEnv = this.compiledByEnv.get(envId)
    const entry = forEnv?.get(key)
    if (!entry) return undefined
    if (entry.generation === this.generationOf(envId) && Date.now() - entry.at < COMPILED_TTL_MS) {
      return entry.compiled
    }
    forEnv?.delete(key)
    return undefined
  }

  /** Stores a freshly built validator, unless the environment moved under it. */
  private remember(envId: string, key: string, compiled: CompiledSchema, generation: number): void {
    if (generation !== this.generationOf(envId)) return
    const forEnv = this.compiledByEnv.get(envId) ?? new Map<string, CompiledEntry>()
    forEnv.set(key, { compiled, at: Date.now(), generation })
    this.compiledByEnv.set(envId, forEnv)
  }

  /**
   * The names of the schemas that exist in this environment.
   *
   * A range scan over the reserved folder rather than a regular expression, so
   * it uses the same key index every other listing does. Deleted documents are
   * left out: a name freed by a delete is a name the next schema may take.
   *
   * Takes the session because its caller is deciding, mid-transaction, whether
   * the name about to be written is free — read outside it, a schema written
   * moments earlier in the same push would be invisible.
   */
  async namesIn(
    ctx: ContentContext,
    session?: ClientSession | null,
    cache?: SchemaBatchCache,
  ): Promise<Set<string>> {
    if (cache?.names) return cache.names

    const scope = scopeOf(ctx)
    const rows = await this.documents
      .find({
        projectId: scope.projectId,
        envId: scope.envId,
        deletedAt: null,
        key: { $gte: SCHEMAS_PREFIX, $lt: SCHEMAS_PREFIX + ABOVE_EVERY_KEY },
      })
      .select({ key: 1 })
      .session(session ?? null)
      .lean<{ key: string }[]>()
      .exec()

    const names = new Set<string>()
    for (const row of rows) {
      // A schema exists in the default locale only, so the same key can arrive
      // once per row and still name one schema; the set collapses that.
      const name = schemaNameOf(row.key)
      if (name !== null) names.add(name)
    }
    if (cache) cache.names = names
    return names
  }

  /**
   * One schema's body in the mode asked for, or `null` when it has none there.
   *
   * `null` covers three things that are one thing to every caller: no such
   * schema, a deleted one, and — in `published` mode — one that exists as a
   * draft and has never been made live.
   */
  async schemaOf(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    session?: ClientSession | null,
  ): Promise<StoredSchema | null> {
    return this.schemaIn(scopeOf(ctx), name, mode, session)
  }

  /**
   * `schemaOf`, for a caller that holds a scope rather than a context.
   *
   * The whole read chain below this point is scoped: a schema is looked up by
   * project, environment and default locale, and nothing about it depends on
   * who is asking — which is what lets delivery (a `ResolveContext` and no
   * membership) ask the same questions the management surfaces do.
   *
   * The one read every other read funnels through, `schemaOf` included, which
   * is why it is public rather than private: "how many times did this batch go
   * to the database for `hero`" is a question about *this* method, and a test
   * that asked it of the context-holding wrapper would stop seeing the reads
   * the moment one caller converted its own scope.
   */
  async schemaIn(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    session?: ClientSession | null,
  ): Promise<StoredSchema | null> {
    // A schema lives in the default locale and nowhere else (§2.1), so this is
    // the whole document rather than one translation of it.
    const document = await this.documents
      .findOne(documentFilterIn(scope, SCHEMAS_PREFIX + name, scope.defaultLocale))
      .select({ currentVersionId: 1, publishedVersionId: 1 })
      .session(session ?? null)
      .lean<{
        currentVersionId?: Types.ObjectId | null
        publishedVersionId?: Types.ObjectId | null
      }>()
      .exec()
    if (!document) return null

    const versionId = mode === 'published' ? document.publishedVersionId : document.currentVersionId
    if (!versionId) return null

    const version = await this.versions
      .findById(versionId)
      .select({ content: 1 })
      .session(session ?? null)
      .lean<{ content?: unknown }>()
      .exec()
    const content = version?.content
    if (content === null || typeof content !== 'object' || Array.isArray(content)) return null
    return { versionId: String(versionId), content: content as Record<string, unknown> }
  }

  /**
   * The compiled validator for a schema, or `null` when there is no such schema
   * in this mode.
   *
   * Cached per version, because compiling is the expensive half and a schema
   * changes far less often than the documents under it.
   */
  async compiled(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<CompiledSchema | null> {
    const batchKey = `${mode}:${name}`
    const known = options.cache?.compiled.get(batchKey)
    if (known !== undefined) return known

    const compiled = await this.compileNamed(scopeOf(ctx), name, mode, options)
    options.cache?.compiled.set(batchKey, compiled)
    return compiled
  }

  /**
   * A body checked against the schema `name` names, in the mode given.
   *
   * The one entry point the write path and the publish path share, so a draft
   * and the release of it are refused by the same code with the same messages —
   * only the mode, and so the version of the schema, differs.
   */
  async check(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    content: unknown,
    options: SchemaReadOptions = {},
  ): Promise<SchemaCheck> {
    const compiled = await this.compiled(ctx, name, mode, options)
    if (!compiled) return { outcome: 'missing' }
    if (!compiled.ok) return { outcome: 'broken' }

    const fields = validateBody(compiled.validate, content)
    return fields ? { outcome: 'invalid', fields } : { outcome: 'ok' }
  }

  /**
   * The one descent of a schema, remembered for the batch that asked.
   *
   * Five questions are asked of the same nodes on the same write — where a
   * reference belongs, where a rich text field is, where a link is, which
   * paths are shared across locales, and which objects are groups — so there
   * is one walk and five projections of it. Five walks would eventually
   * disagree about whether a path inside an embedded component counts.
   *
   * Read in the same mode as the validator that is about to run, through the
   * same `$ref` resolution: the paths of a draft schema describe a draft body,
   * and measuring one against the other is the whole reason both are read in
   * the caller's session.
   *
   * Keyed by the version actually being read, as `readSchema` is: a publish
   * making `hero` live reads its draft, and an entry stored under
   * `published:hero` would be handed to the next call that meant the old one.
   *
   * Cached per batch rather than per process: it is two cheap reads and a walk
   * of a body-less object, where compiling is code generation — and a push of
   * five hundred pages in one folder is the only place the repetition is worth
   * anything.
   */
  async describe(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<SchemaDescent> {
    const key = `${this.modeFor(name, mode, options)}:${name}`
    const known = options.cache?.paths.get(key)
    if (known) return known

    const stored = await this.readSchema(scope, name, mode, options)
    const descent = stored
      ? await descendSchema(stored.content, async (other) => {
          const resolved = await this.readSchema(scope, other, mode, options)
          return resolved?.content ?? null
        })
      : { paths: [], groups: [] }
    options.cache?.paths.set(key, descent)
    return descent
  }

  /**
   * Every `widget: richtext` path of a schema, as patterns.
   *
   * What the sanitiser rewrites before a body is validated or hashed (§8.2).
   */
  async richtextPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<QualifiedPattern[]> {
    return pathsWithWidget((await this.describe(scope, name, mode, options)).paths, 'richtext')
  }

  /** The same for `widget: link` (§8.4). */
  async linkPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<QualifiedPattern[]> {
    return pathsWithWidget((await this.describe(scope, name, mode, options)).paths, 'link')
  }

  /**
   * The rules a widget states about a body that ajv cannot, as field errors.
   *
   * Two of them today. A template's text holds exactly the placeholders the
   * field declares, checked on `merged` — the body a reader is served, a
   * translation over its default locale — because that is the text a client
   * fills in. A plural holds exactly its locale's forms, checked on `stored`
   * (the row as written) in `locale` (the row's): which forms there are is a
   * fact about one language, and a row that leaves the field out inherits the
   * default locale's plural whole.
   *
   * Off the same descent as every other question about the schema, in the
   * same mode and through the same batch cache, so a save and a publish ask it
   * of the version they are already measuring against. Empty when the body
   * breaks none of them, which keeps the callers' merge a spread.
   */
  async checkWidgets(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    input: { merged: unknown; stored: unknown; locale: string },
    options: SchemaReadOptions = {},
  ): Promise<FieldErrors> {
    const { paths } = await this.describe(scopeOf(ctx), name, mode, options)
    // One map for every widget rule, so `MAX_FIELDS` bounds them together.
    const fields: FieldErrors = {}
    validateTemplates(input.merged, paths, fields)
    validatePlurals(input.stored, paths, input.locale, fields)
    return fields
  }

  /**
   * The paths the schema in force marks shared, as a set (§5).
   *
   * A scope rather than a `ContentContext`, because delivery is one of the four
   * surfaces that has to agree about this and holds no context at all. Read
   * from the same descent the reference properties and the widget paths come
   * from, in the mode the caller is resolving in: a save merges over the
   * default locale's draft and delivery merges over what is live, and the
   * schema version follows the surface exactly as it does everywhere else.
   */
  async sharedPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<SharedPaths> {
    const paths = sharedPathsOf((await this.describe(scope, name, mode, options)).paths)
    return paths.length === 0 ? NO_SHARED_PATHS : new Set(paths)
  }

  /**
   * The paths the schema in force falls back whole at: every plural field
   * outside an array (`wholePathsOf`).
   *
   * Asked beside `sharedPaths` by every surface that merges a translation,
   * off the same descent and in the same mode, so a save, a publish, the
   * validate report, the translations view and delivery all serve the same
   * merge.
   */
  async wholePaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<WholePaths> {
    const paths = wholePathsOf((await this.describe(scope, name, mode, options)).paths)
    return paths.size === 0 ? NO_WHOLE_PATHS : paths
  }

  /** Every inline object of a schema, which is where `_component` is nobody's. */
  async groupPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<QualifiedPattern[]> {
    return (await this.describe(scope, name, mode, options)).groups
  }

  /**
   * The schema's preview field, read through the batch's own schema cache.
   *
   * A read rather than a projection of the descent: the setting is on the root
   * body and the descent walks the fields under it, so this is the one question
   * about a schema that the walk has no answer to.
   */
  async previewFieldFor(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<string | null> {
    const stored = await this.readSchema(scope, name, mode, options)
    return stored ? previewFieldOf(stored.content) : null
  }

  /** Where a schema says a body carries references, and what each must point at. */
  async referenceProperties(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<ReferenceProperty[]> {
    return referencePropertiesIn((await this.describe(scopeOf(ctx), name, mode, options)).paths)
  }

  /**
   * Where a schema says a body carries an asset, and what each may hold.
   *
   * The twin of `referenceProperties`, off the same descent: "is this property
   * a reference" and "is this property an image" are asked of the same nodes on
   * the same save, and the two must agree about which paths a body can be
   * addressed by (file storage §8.3).
   */
  async assetProperties(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<AssetProperty[]> {
    return assetPropertiesIn((await this.describe(scopeOf(ctx), name, mode, options)).paths)
  }

  /**
   * A schema document's *own* body, compiled the way it will be used.
   *
   * Called on the save of a schema rather than on the save of whatever
   * references it, which is the whole point: §7 says an untrusted schema that
   * will not compile is a 422 on the schema, never a 500 on the referrer, and
   * the only moment the person who can fix it is holding it is this one.
   *
   * The content is the one being written, not the one stored — there is nothing
   * stored yet — while its references are resolved from the session, so a push
   * that writes a schema and the schema it points at is compiled against itself.
   */
  async compileDraft(
    ctx: ContentContext,
    name: string,
    content: unknown,
    session: ClientSession,
  ): Promise<CompiledSchema> {
    return this.compile(scopeOf(ctx), content, 'current', { session }, name)
  }

  /**
   * Every schema body of the environment in one mode, by name.
   *
   * Two queries for the whole set: the rows over the reserved folder's key
   * range, and their versions in one `$in`. Three callers need it and all
   * three need *all* of them — the composition rules measure a subtree and
   * every component above it (§4.3), the delete guard asks which schemas name
   * this one (§8.5), and the listing reports each one's title and field count
   * (§8.3) — so a read per name would be a fan-out on the write path.
   *
   * Bounded by what an environment holds: a handful of schemas, the same set
   * `namesIn` scans. In the caller's session where there is one, so a push that
   * writes `page` and `section` together measures them against each other.
   */
  async bodiesIn(
    scope: ContentScope,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.documents
      .find({
        // Cast for the reason `documentFilterIn` gives: a scope carries either
        // form, and the filter says which one it compares.
        projectId: new Types.ObjectId(scope.projectId),
        envId: new Types.ObjectId(scope.envId),
        deletedAt: null,
        locale: scope.defaultLocale,
        key: { $gte: SCHEMAS_PREFIX, $lt: SCHEMAS_PREFIX + ABOVE_EVERY_KEY },
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .session(options.session ?? null)
      .lean<
        {
          key: string
          currentVersionId?: Types.ObjectId | null
          publishedVersionId?: Types.ObjectId | null
        }[]
      >()
      .exec()

    const wanted = new Map<string, Types.ObjectId>()
    for (const row of rows) {
      const name = schemaNameOf(row.key)
      if (name === null) continue
      const id =
        this.modeFor(name, mode, options) === 'published'
          ? row.publishedVersionId
          : row.currentVersionId
      if (id) wanted.set(name, id)
    }
    if (wanted.size === 0) return new Map()

    const versions = await this.versions
      .find({ _id: { $in: [...wanted.values()] } })
      .select({ content: 1 })
      .session(options.session ?? null)
      .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
      .exec()
    const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

    const bodies = new Map<string, Record<string, unknown>>()
    for (const [name, id] of wanted) {
      const content = contentById.get(String(id))
      if (content === null || typeof content !== 'object' || Array.isArray(content)) continue
      bodies.set(name, content as Record<string, unknown>)
    }
    return bodies
  }

  /**
   * The names of the components that carry `x-quillet.singleton: true`.
   *
   * One read of the environment's schema bodies, memoised on the batch cache
   * where the caller has one. It is the current draft's flag on every surface,
   * delivery included, for the reason the binding is (api R11): it is what the
   * last save was measured against.
   */
  async singletonsIn(scope: ContentScope, options: SchemaReadOptions = {}): Promise<Set<string>> {
    if (options.cache?.singletons) return options.cache.singletons
    const bodies = await this.bodiesIn(scope, 'current', options)
    const names = new Set<string>()
    for (const [name, body] of bodies) if (isSingletonSchema(body)) names.add(name)
    if (options.cache) options.cache.singletons = names
    return names
  }

  /**
   * Refuses a schema whose embeddings would nest too deep or close a cycle.
   *
   * Read from the environment with the body being written substituted in, so
   * both directions of §4.3 are one measurement: saving `page` measures its own
   * subtree, and saving `card` measures every component that embeds it. The
   * batch's own entries come first because `bodiesIn` reads in the session —
   * a push carrying `page` and `section` together measures them against each
   * other rather than against what the environment held before it.
   *
   * The cycle first: a name on a cycle has no depth, so measuring one would
   * report a number instead of the shape that produced it.
   */
  async assertComposable(
    ctx: ContentContext,
    name: string,
    content: unknown,
    session: ClientSession,
    cache?: SchemaBatchCache,
  ): Promise<FieldErrors | null> {
    const bodies = await this.bodiesIn(scopeOf(ctx), 'current', { session, cache })
    if (content !== null && typeof content === 'object' && !Array.isArray(content)) {
      bodies.set(name, content as Record<string, unknown>)
    } else {
      bodies.delete(name)
    }
    const graph = embedGraphOf(bodies)

    const cycle = cycleFrom(name, graph)
    if (cycle) {
      return { [`content.${cycle.path.join('.')}`]: wouldCycle(name, cycle.through) }
    }

    const above = deepestEmbedder(name, graph)
    for (const edge of graph.get(name) ?? []) {
      const below = depthOf(edge.name, graph)
      // A component with no depth is one on a cycle of its own, which this save
      // is not part of — `cycleFrom` above only finds cycles through `name`, so
      // the only way to be here is a body stored before these rules were, which
      // is the migration case. The author gets the shape that is actually wrong
      // rather than "Infinity levels deep", on their own edge, because deleting
      // it is the one fix available to them.
      if (!Number.isFinite(below)) {
        const beneath = cycleFrom(edge.name, graph)
        if (beneath) {
          return {
            [`content.${edge.path.join('.')}`]: wouldCycle(edge.name, beneath.through),
          }
        }
      }
      const depth = above + 1 + below
      if (depth <= MAX_EMBED_DEPTH) continue
      return { [`content.${edge.path.join('.')}`]: wouldNest(edge.name, depth) }
    }
    return null
  }

  /**
   * `compiled`, without the batch cache: the read, then the build.
   *
   * The process-wide cache is skipped entirely while a publish is redirecting
   * some names to their drafts. Its key is `(mode, name, versionId)`, which says
   * nothing about *which other* schemas were read as drafts to build it — so an
   * entry stored during such a call would be handed to the next ordinary one.
   * Publishes are rare and compiling is the cheap half of them.
   */
  private async compileNamed(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions,
  ): Promise<CompiledSchema | null> {
    const envId = String(scope.envId)
    // Read before the schema is, so an invalidation that arrives while this
    // call is compiling is one this entry loses to rather than outlives.
    const generation = this.generationOf(envId)
    const reading = this.modeFor(name, mode, options)
    const stored = await this.readSchema(scope, name, mode, options)
    if (!stored) return null

    const cacheable = !options.alsoPublishing?.size
    const key = `${reading}:${name}:${stored.versionId}`
    const cached = cacheable ? this.cachedEntry(envId, key) : undefined
    if (cached) return cached

    const compiled = await this.compile(scope, stored.content, mode, options, name)
    if (cacheable) this.remember(envId, key, compiled, generation)
    return compiled
  }

  /**
   * `schemaOf`, remembered for the batch that asked.
   *
   * Two different questions are asked of the same body — what it compiles to,
   * and where it says references go — and a push asks both of every document it
   * writes. Caching the *read* rather than only its answers is what keeps that
   * one round trip instead of two, and the entry is keyed by the version being
   * read, so a schema written mid-batch drops it the way it drops everything
   * else (`forgetSchemaBatchCache`).
   */
  private async readSchema(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions,
  ): Promise<StoredSchema | null> {
    const reading = this.modeFor(name, mode, options)
    const key = `${reading}:${name}`
    const known = options.cache?.stored.get(key)
    if (known !== undefined) return known

    const stored = await this.schemaIn(scope, name, reading, options.session)
    options.cache?.stored.set(key, stored)
    return stored
  }

  /** Which version of `name` this call should read — see `alsoPublishing`. */
  private modeFor(name: string, mode: SchemaMode, options: SchemaReadOptions): SchemaMode {
    return mode === 'published' && options.alsoPublishing?.has(name) ? 'current' : mode
  }

  /**
   * One ajv instance, the schemas this one names loaded into it, and a compile.
   *
   * An instance per schema rather than one per environment: schemas are
   * addressed by *name*, and `hero`'s draft and `hero`'s published version would
   * be two different bodies under one key in a shared registry. Building a fresh
   * `Ajv` is cheap next to compiling, and the result is what gets cached.
   *
   * A bare `$ref` to a schema that does not exist yet is registered as `{}` —
   * "anything" — rather than left to fail. §2.1 accepts such a schema on save
   * because the two halves often arrive in the same push, and a validator that
   * refused to build would make the order of the files in that push matter.
   * Publishing is where the missing half is refused.
   *
   * `self` is the name the schema being compiled is known by, registered
   * alongside the rest so a recursive schema can name itself — and registered
   * from the body in hand rather than from the database, which on a save is a
   * version behind. It is also the name this schema's own `_component` is a
   * `const` of; a compile with no `self` — which no current caller makes, since
   * both `compileDraft` and `compileNamed` pass a name — gets none, because a
   * body with no name has nothing to be the `const` of.
   */
  private async compile(
    scope: ContentScope,
    content: unknown,
    mode: SchemaMode,
    options: SchemaReadOptions,
    self?: string,
  ): Promise<CompiledSchema> {
    const referenced = await this.resolveRefs(scope, content, mode, options, self)
    // `verbose` here and nowhere else: this instance's errors become the
    // sentences a *content editor* reads, and the block-list one is read off
    // the failing schema node (`AjvOptions.verbose`).
    const ajv = createAjv({ verbose: true })
    try {
      // `_component` on every schema in the registry, not only on the one being
      // compiled: the property is what makes a `oneOf` of components decidable,
      // and the schemas it decides between are the *referenced* ones (§4.2).
      for (const [name, body] of referenced) {
        ajv.addSchema(withComponent(withNamedBlocks(withoutIds(body)), name) as object, name)
      }
      // One stripped copy, registered and compiled: two calls with two copies
      // would put the same schema in the registry twice.
      const own = self
        ? (withComponent(withNamedBlocks(withoutIds(content)), self) as object)
        : (withNamedBlocks(withoutIds(content)) as object)
      if (self) ajv.addSchema(own, self)
      return { ok: true, validate: ajv.compile(own) }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Every schema reachable from this one by bare `$ref`, by name.
   *
   * Transitive and cycle-safe: `page` may point at `cta`, `cta` at `icon`, and
   * `icon` back at `page`, which ajv resolves perfectly well once all three are
   * registered. Read in the same mode throughout — a draft is checked against
   * draft references, and what is live against what is live.
   */
  private async resolveRefs(
    scope: ContentScope,
    content: unknown,
    mode: SchemaMode,
    options: SchemaReadOptions,
    self?: string,
  ): Promise<Map<string, Record<string, unknown>>> {
    const resolved = new Map<string, Record<string, unknown>>()
    const seen = new Set<string>(self ? [self] : [])
    let frontier = bareRefsIn(content).map((ref) => ref.name)

    while (frontier.length > 0) {
      const next: string[] = []
      for (const name of frontier) {
        if (seen.has(name)) continue
        seen.add(name)
        const stored = await this.readSchema(scope, name, mode, options)
        // Missing: registered as "anything" so the compile still succeeds.
        resolved.set(name, stored?.content ?? {})
        if (stored) next.push(...bareRefsIn(stored.content).map((ref) => ref.name))
      }
      frontier = next
    }
    return resolved
  }
}
