import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { AssetUrls } from '../assets/asset-urls'
import { collectAssetReferences } from '../assets/asset-references'
import { AssetsService } from '../assets/assets.service'
import { collectMarkdownAssetReferences, MARKDOWN_TYPES } from '../assets/markdown-asset-references'
import { toInlinedAsset, type AssetRow } from '../assets/views'
import { ConfigService } from '../config/config.module'
import { collectReferences, refusedReference } from '../schemas/references'
import {
  newSchemaBatchCache,
  SchemasService,
  type SchemaBatchCache,
} from '../schemas/schemas.service'
import { contentHash } from './content-hash'
import type { ContentScope } from './context'
import type { DocumentType } from './folder-settings'
import { folderDefaultsApplyTo, FoldersService } from './folders.service'
import { parseKey, type ParsedKey } from './key.util'
import { deepMergeWithFallbacks, NO_MERGE_PATHS, type MergePaths } from './merge'
import { PublishingService } from './publishing.service'
import {
  MAX_INLINED_ASSETS,
  MAX_INLINED_REFS,
  type ResolvedAssetReference,
  type ResolvedDocument,
  type ResolvedReference,
} from './resolved'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { effectiveSchemaOf, type KeyBinding } from './views'

/**
 * The project and environment a resolution happens in, the locale that backs
 * every other one, and the slug an asset URL is built from.
 *
 * The three facts `ContentScope` names, under the name delivery has always
 * called them — this surface holds no `ContentContext`, because there is no
 * actor and no role on it, a public request carries a key and a locale and
 * nothing else, and the schema reads take the scope for exactly that reason —
 * plus the one thing only this surface needs. An `InlinedAsset` carries the
 * public URL of its bytes, that URL names the project by *slug* (§4.3), and a
 * scope carries ids: resolving the slug per answer would be a project read on
 * every delivery request for a value the guard has already loaded.
 *
 * `signPrivateAssets` is a capability rather than the caller's scope list: the
 * resolver has no business knowing the scope vocabulary, only whether this
 * answer may carry a private asset's URL.
 */
export type ResolveContext = ContentScope & {
  projectSlug: string
  /** The old slugs the project still answers to: a body may name its assets by one. */
  previousSlugs: readonly string[]
  signPrivateAssets: boolean
}

/**
 * Which version of a document a resolution reads.
 *
 * `published` is the public API's answer and the only one a reader can reach.
 * `draft` is the preview token's, and it changes exactly one thing — which
 * version each locale contributes. The merge, the reference inlining, the
 * asset inlining and the schema binding are the same code, which is the whole
 * point: a preview that resolved differently would be a preview of a page
 * nobody is going to get.
 */
export type ReadSource = 'published' | 'draft'

/** Whole-document fallback: every field came from the other locale. */
const WHOLE_DOCUMENT = '*'

/** The one type whose locales are merged field by field rather than whole. */
const MERGEABLE_TYPE = 'json'

/** One locale's published body, with what the row it came from declares. */
type Candidate = {
  version: DocumentVersionDocument
  type: DocumentType
  /** The schema this row names, or `null` where it inherits one. */
  schemaName: string | null
  /** The component the stored body was written under — the floor under the four. */
  boundSchema: string | null
  content: unknown
}

/** The three fields of a document row this surface reads off it. */
type RowFacts = { type: DocumentType; schemaName: string | null; boundSchema: string | null }

/**
 * What one request's worth of resolution shares.
 *
 * The locale and the instant are constant for a whole read — every document a
 * page inlines is resolved into the same locale at the same instant — so they
 * are carried here rather than threaded through every call. The memo and the
 * budget are the two things that only make sense per request: a component
 * resolved for one slot is the answer for every other slot in the same
 * response, and a page that would read a thousand documents has to stop
 * somewhere.
 */
type InlineSession = {
  ctx: ResolveContext
  locale: string
  at: Date | null
  source: ReadSource
  memo: Map<string, Promise<ResolvedDocument | null>>
  budget: { left: number; truncated: boolean }
  /**
   * One schema descent per `(mode, name)` for the whole request.
   *
   * The third thing that only makes sense per request, and for the same reason
   * the memo does: a page and the twenty components it inlines are usually two
   * or three schemas between them, and every one of those reads is a document
   * and a version out of Mongo plus a walk. Without it a cold
   * `content?locale=de&refs=2` pays that per *document*, up to the inline
   * budget — the shape the write path's own cache exists to stop.
   *
   * Sound because a cache's keys carry no project or environment and one of
   * these never leaves one request, which is one environment.
   */
  cache: SchemaBatchCache
  /** The shared and whole paths already worked out for a key, by key. */
  mergePaths: Map<string, Promise<MergePaths>>
  /**
   * The component a folder binds its documents to, by folder.
   *
   * The last of the per-request memos, and the one the others left behind: the
   * schema descent is shared by `(mode, name)` and the resolution by key, but
   * the *binding* of a folder-bound document was still a question asked once
   * per document — two queries each, for an answer that is a property of the
   * folder. A cold `refs=2` over twenty components of one folder paid twenty
   * of them.
   *
   * Keyed by the folder rather than by the key, because that is what the
   * answer depends on: `effectiveSettingsFor` resolves a key's ancestors and
   * the deepest one that names a `defaultSchema` wins, so two documents in one
   * folder cannot differ. Bounded by the inline budget, like every other memo
   * here, and thrown away with the request.
   */
  folders: Map<string, Promise<string | null>>
}

/** What resolution decided, before it is dressed as a `ResolvedDocument`. */
type Resolution = {
  /** Whichever locale actually supplied the body. */
  source: Candidate
  resolvedLocale: string
  content: unknown
  fallbacks: string[]
}

/**
 * One document, in one locale, as a reader should see it.
 *
 * Locale fallback is the reason delivery is not just a database read: a page
 * asked for in `de` is the German translation where there is one and the
 * default locale behind it where there is not, and neither document on its own
 * is the answer. Everything here is derived from *published* versions — an
 * unpublished German draft does not hide the English page a reader can
 * actually have.
 *
 * Both locales are resolved at the same instant, which is why `at` is threaded
 * through rather than the fallback being read at "now": a historical read that
 * mixed last year's translation with this morning's English would describe a
 * page that never existed.
 */
@Injectable()
export class ResolverService {
  private readonly logger = new Logger(ResolverService.name)

  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly publishing: PublishingService,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
    private readonly assets: AssetsService,
    private readonly urls: AssetUrls,
    private readonly config: ConfigService,
  ) {}

  /**
   * The document at `key` in `locale`, or `null` when neither that locale nor
   * the project's default has anything published for it.
   *
   * `at` is `null` for what is live now and a `Date` for what was live then.
   *
   * `depth` is how many levels of references to inline below this document,
   * and is required rather than defaulted: every caller of this is answering a
   * request that said what it wanted, and a default here would let one of them
   * quietly stop agreeing with its cache key. Zero leaves every `{ $ref }`
   * object exactly as the body holds it, which is also what stops the
   * recursion: a reference that points back at its own referrer is cut by the
   * depth running out and by nothing else.
   *
   * `source` is which version each locale contributes — the published one, or
   * the draft a preview token opened (§6) — and is required for the reason
   * `depth` is: every caller of this is answering a request that said which it
   * wanted, and a default here would let one of them quietly serve a draft.
   */
  async resolve(
    ctx: ResolveContext,
    key: string,
    locale: string,
    at: Date | null,
    depth: number,
    source: ReadSource,
  ): Promise<ResolvedDocument | null> {
    const session: InlineSession = {
      ctx,
      locale,
      at,
      source,
      memo: new Map(),
      budget: { left: MAX_INLINED_REFS, truncated: false },
      cache: newSchemaBatchCache(),
      mergePaths: new Map(),
      folders: new Map(),
    }
    const resolved = await this.resolveIn(session, key, depth)
    if (resolved === null) return null
    // After the references and on the root only, which is what makes one pass
    // over one body answer for every depth at once.
    const withAssets = await this.inlineAssets(ctx, resolved)
    // On the root only, for the reason `refsTruncated` is: an inlined
    // document's `_meta` is thrown away, and a reader holding this body needs
    // one flag saying the whole answer is a draft.
    const flagged =
      source === 'draft'
        ? { ...withAssets, _meta: { ...withAssets._meta, preview: true as const } }
        : withAssets
    if (!session.budget.truncated) return flagged
    // On the root only: a nested document is served as a body inside this one
    // and its `_meta` is thrown away, so the caller would never see the flag
    // if it were set where the budget actually ran out.
    return { ...flagged, _meta: { ...flagged._meta, refsTruncated: true } }
  }

  /**
   * Many published documents in one locale, live now, by key — `null` for a key
   * with nothing to serve — from a fixed number of queries however many keys
   * there are (design §6.3).
   *
   * Each answer is what `resolve(ctx, key, locale, null, 0, 'published')` gives
   * for a body with no `{ "$asset" }` in it, and is built from the same pieces:
   * `candidateOf` and `decide` pick the locale and merge it, `effectiveSchemaOf`
   * and the published `sharedPaths` and `wholePaths` decide what of the default shows through
   * regardless, and `documentOf` dresses it. What differs is only how the rows
   * are fetched — a key at a time costs two lookups per locale plus a row read,
   * which a data lake of ten thousand fields cannot pay:
   *
   * 1. one `documents.find` for every key in both locales;
   * 2. one `versions.find` for the versions those rows point at;
   * 3. at most one folder read, for the json keys merged across two locales
   *    whose rows name no schema — the case `readMergePaths` asks the folder about;
   * 4. one `sharedPaths` and `wholePaths` per distinct component those merges are bound by,
   *    through one schema cache.
   *
   * Assets are left for the caller: a body that holds pointers keeps them as
   * written, `_meta.assets` is the empty list `read` sets, and the hash is the
   * one over the body as it stands. A caller that serves these bodies inlines
   * their pointers itself, through `inlineAssetPointers`, once for all of them.
   *
   * No references are inlined — this is `refs=0` — and a draft is never read:
   * the version is the row's `publishedVersionId` and nothing else, which is
   * also why a soft-deleted row is excluded by the query.
   *
   * A key asked for twice is read and answered once; the map holds every
   * distinct key in the order first asked.
   */
  async resolvePublishedMany(
    ctx: ResolveContext,
    keys: readonly string[],
    locale: string,
  ): Promise<Map<string, ResolvedDocument | null>> {
    const distinct = [...new Set(keys)]
    const answers = new Map<string, ResolvedDocument | null>(distinct.map((key) => [key, null]))
    if (distinct.length === 0) return answers

    // As `read` does it: the default locale asked for has nothing behind it.
    const wantsDefault = locale === ctx.defaultLocale
    const rows = await this.documents
      .find({
        projectId: new Types.ObjectId(ctx.projectId),
        envId: new Types.ObjectId(ctx.envId),
        key: { $in: distinct },
        locale: { $in: wantsDefault ? [locale] : [locale, ctx.defaultLocale] },
        deletedAt: null,
      })
      .select({ key: 1, locale: 1, type: 1, schemaName: 1, boundSchema: 1, publishedVersionId: 1 })
      .exec()

    const versionIds = rows.flatMap((row) =>
      row.publishedVersionId ? [row.publishedVersionId] : [],
    )
    const versions =
      versionIds.length === 0 ? [] : await this.versions.find({ _id: { $in: versionIds } }).exec()
    const versionById = new Map(versions.map((version) => [String(version._id), version]))
    // The facts `rowsOf` would have read, taken off the row already in hand.
    const rowOf = new Map(rows.map((row) => [String(row._id), factsOf(row)]))
    const versionAt = new Map<string, DocumentVersionDocument>()
    for (const row of rows) {
      const version = row.publishedVersionId && versionById.get(String(row.publishedVersionId))
      if (version) versionAt.set(localeKey(row.key, row.locale), version)
    }

    const pairs = distinct.map((key) => {
      const requested = candidateOf(versionAt.get(localeKey(key, locale)) ?? null, rowOf)
      const fallback = wantsDefault
        ? null
        : candidateOf(versionAt.get(localeKey(key, ctx.defaultLocale)) ?? null, rowOf)
      return { key, requested, fallback }
    })

    // The keys `read` would ask `mergePathsFor` about, under the same condition.
    const merging = pairs.flatMap(({ key, requested, fallback }) =>
      requested !== null && fallback !== null && requested.type === MERGEABLE_TYPE
        ? [{ key, row: requested, keyBinding: keyBindingOf(fallback) }]
        : [],
    )
    const askingFolder = merging.filter(
      ({ key, row, keyBinding }) => namesNoSchema(row, keyBinding) && bindingFolderOf(key) !== null,
    )
    const folderSettings =
      askingFolder.length === 0
        ? new Map<string, { defaultSchema: string | null }>()
        : await this.folders.effectiveSettingsFor(
            ctx.projectId,
            ctx.envId,
            askingFolder.map(({ key }) => key),
            ctx.defaultLocale,
          )
    // The component each merged key is bound by, as `readMergePaths` works it out
    // — the folder's answer standing in for `folderDefaultFor`'s.
    const componentOf = new Map<string, string>()
    for (const { key, row, keyBinding } of merging) {
      const folderDefault = namesNoSchema(row, keyBinding)
        ? (folderSettings.get(key)?.defaultSchema ?? null)
        : null
      const { effectiveSchema } = effectiveSchemaOf({ ...row, key }, folderDefault, keyBinding)
      if (effectiveSchema !== null) componentOf.set(key, effectiveSchema)
    }
    // One at a time rather than all at once: the cache is a set of values, not
    // of reads in flight, so two components sharing a sub-schema would read it
    // twice if they were asked together.
    const cache = newSchemaBatchCache()
    const pathsOf = new Map<string, MergePaths>()
    for (const component of new Set(componentOf.values())) {
      pathsOf.set(component, {
        shared: await this.schemas.sharedPaths(ctx, component, 'published', { cache }),
        whole: await this.schemas.wholePaths(ctx, component, 'published', { cache }),
      })
    }

    for (const { key, requested, fallback } of pairs) {
      const component = componentOf.get(key)
      const paths = (component === undefined ? undefined : pathsOf.get(component)) ?? NO_MERGE_PATHS
      const resolution = this.decide(ctx, key, locale, requested, fallback, paths)
      if (!resolution) continue
      answers.set(
        key,
        this.documentOf(ctx, key, locale, resolution, resolution.content, [], 'published'),
      )
    }
    return answers
  }

  /**
   * The fully inlined root body with every `{ "$asset" }` in it resolved (§6.2).
   *
   * One pass, over the root and after the references, which is what makes every
   * depth and `refs=0` alike cost one walk and one query: an asset is a leaf,
   * so there is no depth to bound it by, and a nested document's pointers are
   * already sitting in this body by the time this runs. Nothing nested is ever
   * asked about assets for that reason — `read` sets an empty list and the
   * `_meta` of an inlined document is thrown away anyway.
   *
   * A json body's pointers are replaced by `inlineAssetPointers`, and past its
   * cap `assetsTruncated` is set. The hash is recomputed over the result, which
   * is what moves the page's weak `ETag` when an alt text changes (§6.5) — the
   * same rule that makes a republished component move it.
   */
  private async inlineAssets(
    ctx: ResolveContext,
    resolved: ResolvedDocument,
  ): Promise<ResolvedDocument> {
    // A Markdown or text body is reported, never rewritten: `md` delivery
    // serves the exact bytes the CLI pushed (§5), and `_meta.assets` is a list
    // beside it so an SDK can preload the images a page uses without the API
    // touching the text. The hash is not recomputed for the same reason —
    // nothing in the payload moved.
    //
    // On the *type*, not on `typeof content`: a `json` body may itself be a
    // bare string — `content` is unknown and a save accepts one — and that
    // document took the JSON walk on the way in, so its `assets[]` is empty
    // and its published answer must stay the empty list it has always been.
    if (MARKDOWN_TYPES.has(resolved.type)) {
      const named = collectMarkdownAssetReferences(
        resolved.content,
        this.urls.matcherFor(ctx.projectSlug, ctx.previousSlugs),
      )
      // The same cap the JSON walk applies, for the same reason: this is a
      // public route and the body was written by somebody else, so the number
      // of ids one read may look up is the body's business only up to a point.
      // `named` is already distinct, so the slice is the distinct slice.
      const shown = named.slice(0, MAX_INLINED_ASSETS)
      const rows = await this.assets.byIds(
        ctx.projectId,
        shown.map((reference) => reference.id),
      )
      const present = new Set(rows.map((row) => row._id))
      return {
        ...resolved,
        _meta: {
          ...resolved._meta,
          assets: shown.map(({ path, id }) =>
            present.has(id) ? { path, id } : { path, id, missing: true as const },
          ),
          ...(named.length > MAX_INLINED_ASSETS ? { assetsTruncated: true as const } : {}),
        },
      }
    }

    const inlined = await this.inlineAssetPointers(ctx, resolved.content)
    // Nothing reported is nothing found: the first pointer's id is always
    // within the cap, so a body with any pointer reports at least one. The hash
    // is left alone, as it always was for a body with none.
    if (inlined.assets.length === 0) {
      return { ...resolved, _meta: { ...resolved._meta, assets: [] } }
    }

    const payload = {
      key: resolved.key,
      locale: resolved.locale,
      type: resolved.type,
      content: inlined.content,
    }
    return {
      ...payload,
      _meta: {
        ...resolved._meta,
        contentHash: contentHash(payload),
        assets: inlined.assets,
        ...(inlined.truncated ? { assetsTruncated: true as const } : {}),
      },
    }
  }

  /**
   * A json body with every `{ "$asset" }` in it replaced by the asset it names,
   * the pointers it reported, and whether it stopped at the cap.
   *
   * The json half of `inlineAssets`, apart so a caller holding many bodies —
   * the data lake route, whose fields are many documents served as one — can
   * inline them all in one pass over one combined body, and so one `find`.
   * The hash is the caller's business: what it hashes is the payload it serves.
   *
   * The ids are read in one `find`, and at most `MAX_INLINED_ASSETS` distinct
   * ones: past that the pointers are left as written, go unreported, and
   * `truncated` is set.
   *
   * `projectId` and nothing else, because an asset belongs to a project while a
   * document belongs to an environment (§2): a page in `staging` and a page in
   * `main` name the same file, and there is only one row to find.
   *
   * Cloned before anything is written: a body with no references was never
   * cloned by `inline`, and for a single-locale document it *is* the `content`
   * of the hydrated version row this read loaded. A body with no pointer is
   * handed back as it came, with no query.
   */
  async inlineAssetPointers(
    ctx: ResolveContext,
    content: unknown,
  ): Promise<{ content: unknown; assets: ResolvedAssetReference[]; truncated: boolean }> {
    const references = collectAssetReferences(content)
    if (references.length === 0) return { content, assets: [], truncated: false }

    // Distinct in walk order, through a set rather than a scan of what is
    // already there: the list is as long as the body says, and this runs on a
    // public route where the body was written by somebody else.
    const seen = new Set<string>()
    const distinct: string[] = []
    for (const { id } of references) {
      if (seen.has(id)) continue
      seen.add(id)
      distinct.push(id)
    }
    const resolvedIds = new Set(distinct.slice(0, MAX_INLINED_ASSETS))
    const rows = await this.assets.byIds(ctx.projectId, [...resolvedIds])
    const widths = this.config.get().assets.imageWidths
    // The row and its URL, not the inlined payload: what delivery writes into
    // the body depends on the *pointer* as well as on the file — two uses of
    // one photo carry two descriptions — so the payload is built per reference
    // while the signing, which is the expensive half, is done once per file.
    const byId = new Map(rows.map((row) => [row._id, { row, url: this.urlFor(ctx, row) }]))

    let inlined = structuredClone(content)
    const assets: ResolvedAssetReference[] = []
    for (const { path, segments, id, use } of references) {
      // Past the cap: the pointer stays exactly as the author wrote it, goes
      // unreported, and the root says so.
      if (!resolvedIds.has(id)) continue
      const held = byId.get(id)
      const asset = held ? toInlinedAsset(held.row, held.url, widths, use) : null
      assets.push(asset ? { path, id } : { path, id, missing: true })
      inlined = replaceAt(inlined, segments, asset)
    }

    return { content: inlined, assets, truncated: distinct.length > MAX_INLINED_ASSETS }
  }

  /**
   * The URL an inlined asset carries, or `null`.
   *
   * A private asset the caller may not read keeps every other field — the id,
   * the dimensions, the alt text, the variants and the visibility — so a page
   * can draw a deliberate placeholder. Dropping it from the payload instead was
   * rejected: `missing` on this route already means a pointer to an asset that
   * is not there at all, which is a different thing.
   */
  private urlFor(ctx: ResolveContext, row: AssetRow): string | null {
    if (row.visibility === 'public') return this.urls.urlOf(ctx.projectSlug, row._id)
    if (!ctx.signPrivateAssets) return null
    return this.urls.signedUrlOf(ctx.projectSlug, String(ctx.projectId), row._id)
  }

  /**
   * The same resolution, shared across one request.
   *
   * A page usually holds the same component in several slots, and every level
   * below it multiplies that: without this, a body two levels deep with ten
   * references at each is a hundred reads of a handful of documents. The key
   * carries the locale as well as the depth even though a session never
   * changes locale, because the memo is about *which answer* this is and the
   * locale is half of that.
   *
   * The promise is memoised rather than the value, so slots resolved
   * concurrently in future share the read rather than racing to repeat it.
   */
  private resolveIn(
    session: InlineSession,
    key: string,
    depth: number,
  ): Promise<ResolvedDocument | null> {
    const memoKey = `${key}|${session.locale}|${depth}`
    const memoised = session.memo.get(memoKey)
    if (memoised) return memoised

    const pending = this.read(session, key, depth)
    session.memo.set(memoKey, pending)
    return pending
  }

  /** One document, resolved and inlined, with nothing memoised in front. */
  private async read(
    session: InlineSession,
    key: string,
    depth: number,
  ): Promise<ResolvedDocument | null> {
    const { ctx, locale, at } = session
    // Skipped entirely when the request is already for the default locale:
    // there is nothing behind it to fall back to, and the lookup would be the
    // same one twice.
    const wantsDefault = locale === ctx.defaultLocale
    // Both locales through the same lookup, so a preview is one consistent
    // moment: a German draft falls back to the English *draft* rather than to
    // what happens to be published behind it.
    const lookup = (wanted: string) =>
      session.source === 'draft'
        ? this.publishing.currentVersionByKey(ctx.projectId, ctx.envId, key, wanted)
        : this.publishing.versionAtByKey(ctx.projectId, ctx.envId, key, wanted, at)
    const [requestedVersion, fallbackVersion] = await Promise.all([
      lookup(locale),
      wantsDefault ? null : lookup(ctx.defaultLocale),
    ])
    if (!requestedVersion && !fallbackVersion) return null

    const rowOf = await this.rowsOf([requestedVersion, fallbackVersion])
    const requested = candidateOf(requestedVersion, rowOf)
    const fallback = candidateOf(fallbackVersion, rowOf)
    // Only a merge can be affected, so only a merge pays for the question —
    // which is every document in the default locale, and so most of them.
    const paths =
      requested !== null && fallback !== null && requested.type === MERGEABLE_TYPE
        ? await this.mergePathsFor(session, key, requested, keyBindingOf(fallback))
        : NO_MERGE_PATHS
    const resolution = this.decide(ctx, key, locale, requested, fallback, paths)
    if (!resolution) return null

    const { content, refs } = await this.inline(session, key, resolution.content, depth)
    return this.documentOf(ctx, key, locale, resolution, content, refs, session.source)
  }

  /**
   * One resolution dressed as the `ResolvedDocument` a reader is served, with
   * `content` the body after whatever inlining the caller did.
   *
   * Apart from `read` so the batch read dresses its answers by the same code:
   * the `_meta` is what a client revalidates against, and two copies of it
   * would be two answers to "has this changed".
   */
  private documentOf(
    ctx: ResolveContext,
    key: string,
    locale: string,
    resolution: Resolution,
    content: unknown,
    refs: ResolvedReference[],
    source: ReadSource,
  ): ResolvedDocument {
    const payload = {
      key,
      locale,
      type: resolution.source.type,
      content,
    }
    return {
      ...payload,
      _meta: {
        resolvedLocale: resolution.resolvedLocale,
        // Derived rather than decided per branch: the only locale anything ever
        // falls back to is the default, and naming it is meaningful exactly
        // when something did.
        fallbackLocale: resolution.fallbacks.length > 0 ? ctx.defaultLocale : null,
        fallbacks: resolution.fallbacks,
        // The version that supplied the body, not the one that was asked for:
        // these are what a client revalidates against, and reporting the German
        // version of a page being served in English would make a change to the
        // content actually on screen invisible.
        //
        // In a preview this is the current version's number, which is what the
        // editor is looking at.
        version: resolution.source.version.number,
        // Null where that version has not gone live (§6), which only a preview
        // can reach. On a published read `versionAtByKey` only ever answers
        // with a published version, so the fallback to `createdAt` is
        // unreachable there and kept only so the type is honest without an
        // assertion.
        publishedAt:
          source === 'draft'
            ? (resolution.source.version.publishedAt?.toISOString() ?? null)
            : (
                resolution.source.version.publishedAt ?? resolution.source.version.createdAt
              ).toISOString(),
        // The hash of the *resolved* payload, which is a third thing neither
        // locale stores: an ETag taken from the requested locale's version
        // would not move when the fallback content showing through it did.
        // Taken over the inlined body for the same reason: a page whose
        // component was republished has changed, and its ETag has to say so.
        contentHash: contentHash(payload),
        refs,
        // Filled by `inlineAssets` on the root, which is the only body ever
        // asked: a nested document is served as a value inside this one and its
        // `_meta` is discarded, so an entry here would address nothing.
        assets: [],
      },
    }
  }

  /**
   * The body with every reference in it replaced by the document it names.
   *
   * One `resolve` per reference, at one level less depth, which is what makes
   * an inlined component obey the *reader's* locale fallback rather than the
   * page's: a German page falling back to English still gets the German
   * component where there is one, and `refs` says so per document.
   *
   * A target that resolves to nothing becomes `null` rather than being left as
   * a `{ $ref }` object. A client that asked the API to resolve its references
   * is not coded to recognise one, and a hole it can check for is the only
   * honest answer — `refs` carries the `missing: true` that explains it.
   *
   * `own` is the key being resolved, so a body that somehow points at itself,
   * at a folder's `_index` or at a schema is reported missing instead. All
   * three are refused where they are written (§4.1); this is what keeps a
   * document saved before that rule existed from putting a schema on a page.
   */
  private async inline(
    session: InlineSession,
    own: string,
    content: unknown,
    depth: number,
  ): Promise<{ content: unknown; refs: ResolvedReference[] }> {
    if (depth <= 0) return { content, refs: [] }
    const references = collectReferences(content)
    if (references.length === 0) return { content, refs: [] }

    // Cloned before anything is written into it: for a document with one
    // locale the resolved body *is* the `content` of the hydrated version this
    // read loaded, and replacing a field in place would edit the row.
    let inlined = structuredClone(content)
    const refs: ResolvedReference[] = []

    for (const reference of references) {
      // Out of budget with references still in front of it: they keep the
      // `{ $ref }` the author wrote, go unreported, and the root says so.
      if (session.budget.left <= 0) {
        session.budget.truncated = true
        break
      }

      const target = refusedReference(reference.key, own)
        ? null
        : await this.resolveIn(session, reference.key, depth - 1)
      if (target === null) {
        session.budget.left -= 1
        refs.push({ path: reference.path, key: reference.key, missing: true })
        inlined = replaceAt(inlined, reference.segments, null)
        continue
      }

      // What this slot costs is every entry it puts in `refs`: its own, plus
      // the whole of the target's, re-based below. Charged per *slot* and not
      // per read, which is the difference that matters — the memo makes the
      // second slot pointing at a key free to resolve, and it still emits
      // another copy of that key's references. Counting reads instead lets five
      // documents of forty references each produce a hundred million entries
      // with the budget never exhausted and `refsTruncated` never set.
      const produced = 1 + target._meta.refs.length
      if (produced > session.budget.left) {
        session.budget.truncated = true
        break
      }
      session.budget.left -= produced

      refs.push({
        path: reference.path,
        key: reference.key,
        resolvedLocale: target._meta.resolvedLocale,
        version: target._meta.version,
      })
      // The target's own references were resolved by the call above, and their
      // paths are relative to *it*. Re-based here so every entry addresses the
      // body the caller is actually holding.
      for (const nested of target._meta.refs) {
        refs.push({ ...nested, path: joinPath(reference.path, nested.path) })
      }
      inlined = replaceAt(inlined, reference.segments, target.content)
    }

    return { content: inlined, refs }
  }

  /**
   * Which locale supplies the body, and what of the default shows through it.
   *
   * `md` and `text` fall back all or nothing. A paragraph of German prose and a
   * paragraph of English prose have no fields to line up, and every rule for
   * combining them produces a page in two languages at once — so a translation
   * that exists is served exactly as written, and one that does not is replaced
   * outright.
   */
  private decide(
    ctx: ResolveContext,
    key: string,
    locale: string,
    requested: Candidate | null,
    fallback: Candidate | null,
    paths: MergePaths,
  ): Resolution | null {
    if (!requested) {
      if (!fallback) return null
      // Nothing published in the locale asked for, so the default *is* the
      // document. `*` says every field fell back once, rather than enumerating
      // a body the caller already has in front of it.
      return {
        source: fallback,
        resolvedLocale: ctx.defaultLocale,
        content: fallback.content,
        fallbacks: [WHOLE_DOCUMENT],
      }
    }

    const alone: Resolution = {
      source: requested,
      resolvedLocale: locale,
      content: requested.content,
      fallbacks: [],
    }
    if (!fallback) return alone

    // The type lives on the `(key, locale)` row, so two locales of one key can
    // genuinely disagree — nothing stops an editor creating the German page as
    // markdown where the English one is json. The requested locale is
    // authoritative and the mismatched default is treated as absent: merging a
    // string into an object would corrupt the shape a client is coded against,
    // and serving the other type instead would be worse. It is a mistake
    // somebody has to fix, so it is said out loud.
    if (requested.type !== fallback.type) {
      this.logger.warn(
        `Locale ${locale} of ${key} is ${requested.type} where ${ctx.defaultLocale} is ` +
          `${fallback.type}; serving ${locale} with no fallback.`,
      )
      return alone
    }
    if (requested.type !== MERGEABLE_TYPE) return alone

    const { merged, fallbacks } = deepMergeWithFallbacks(
      fallback.content,
      requested.content,
      '',
      paths.shared,
      paths.whole,
    )
    return { source: requested, resolvedLocale: locale, content: merged, fallbacks }
  }

  /**
   * The shared and whole paths in force for one key, or neither — once per
   * key per request.
   *
   * The *binding* comes from the rows, as it does on every surface (design
   * §3.1, api R11) — it is what the last save was measured against, and a
   * translation that names no schema of its own is bound by the default
   * locale's row — while the schema *version* is the published one, because
   * that is the rule delivery is serving under. The folder tree is read only
   * where neither row names a schema, exactly as the delivery listing reads
   * it; a save of an `_index` retires the environment's listings, so the answer
   * does not sit in the cache behind the change.
   *
   * Empty sets where nothing binds the document: the merge is then v1's,
   * unchanged.
   *
   * The schema read goes through the session's cache, so a page and everything
   * it inlines cost one read per distinct `(mode, name)` rather than one per
   * document. The folder read is still per folder-bound key: it is a question
   * about a key's ancestors, and the resolver meets its keys one at a time.
   */
  private mergePathsFor(
    session: InlineSession,
    key: string,
    row: RowFacts,
    keyBinding: KeyBinding,
  ): Promise<MergePaths> {
    const memoised = session.mergePaths.get(key)
    if (memoised) return memoised

    const pending = this.readMergePaths(session, key, row, keyBinding)
    session.mergePaths.set(key, pending)
    return pending
  }

  /** The same answer, with nothing memoised in front. */
  private async readMergePaths(
    session: InlineSession,
    key: string,
    row: RowFacts,
    keyBinding: KeyBinding,
  ): Promise<MergePaths> {
    const { ctx } = session
    // The folder is still read wherever neither row *names* one: it outranks
    // both stamps, so a key bound only by a stamp has to ask it before either
    // of them can answer.
    const folderDefault = namesNoSchema(row, keyBinding)
      ? await this.folderDefaultFor(session, key)
      : null
    const { effectiveSchema } = effectiveSchemaOf({ ...row, key }, folderDefault, keyBinding)
    if (effectiveSchema === null) return NO_MERGE_PATHS
    const options = { cache: session.cache }
    return {
      shared: await this.schemas.sharedPaths(ctx, effectiveSchema, 'published', options),
      whole: await this.schemas.wholePaths(ctx, effectiveSchema, 'published', options),
    }
  }

  /**
   * The component `key`'s folder binds its documents to, once per folder.
   *
   * Asked only where neither the row nor the default locale's row names one,
   * so most keys never reach it. The two shapes that can never inherit a
   * binding are answered without a query at all — an `_index` *is* the
   * settings that carry the default, and a key inside `_schemas/` or
   * `_singletons/` is bound by its folder's own rule (`folderDefaultsApplyTo`)
   * — which is what `effectiveSettingsFor` would have answered after reading
   * the ancestors anyway.
   *
   * The promise is memoised rather than the value, as the resolution memo
   * does it, so slots resolved concurrently in future share the read.
   *
   * A key the grammar rejects inherits nothing, rather than throwing: the keys
   * here come straight out of the database, and `effectiveSettingsFor` — whose
   * answer this stands in for — skips them for exactly that reason. One
   * unusable row must not make a delivery request that merely *references* it
   * fail, and a 500 is what an unguarded parse would have made of it.
   */
  private folderDefaultFor(session: InlineSession, key: string): Promise<string | null> {
    const folder = bindingFolderOf(key)
    if (folder === null) return Promise.resolve(null)

    const memoised = session.folders.get(folder)
    if (memoised) return memoised

    const { ctx } = session
    const pending = this.folders
      .effectiveSettingsFor(ctx.projectId, ctx.envId, [key], ctx.defaultLocale)
      .then((settings) => settings.get(key)?.defaultSchema ?? null)
    session.folders.set(folder, pending)
    return pending
  }

  /**
   * The type and the schema of each version's document, by document id.
   *
   * A version holds a body and its history; what the body *is* belongs to the
   * row, so both take a lookup of its own. Both locales are fetched in one
   * query rather than one each, and only the locales that turned out to have
   * something published are asked about.
   */
  private async rowsOf(
    versions: (DocumentVersionDocument | null)[],
  ): Promise<Map<string, RowFacts>> {
    const ids = versions.filter((version) => version !== null).map((version) => version.documentId)
    if (ids.length === 0) return new Map()

    const rows = await this.documents
      .find({ _id: { $in: ids } })
      .select({ type: 1, schemaName: 1, boundSchema: 1 })
      .exec()
    return new Map(rows.map((row) => [String(row._id), factsOf(row)]))
  }
}

/**
 * The three facts of a document row this surface reads, off a loaded row.
 *
 * Narrowed here rather than on the schema, which stays `string` because a
 * write arrives as one. The `@Prop`'s `enum` and the `z.enum(DOCUMENT_TYPES)`
 * on the request body are what make this safe, and only because every write
 * to `type` goes through `create()`: a write that bypassed validation
 * (`bulkWrite`, an `updateOne` without `runValidators`) would make it a lie.
 */
function factsOf(row: Pick<DocumentDocument, 'type' | 'schemaName' | 'boundSchema'>): RowFacts {
  return {
    type: row.type as DocumentType,
    schemaName: row.schemaName ?? null,
    boundSchema: row.boundSchema ?? null,
  }
}

/** What the default locale's row binds its key to — the pair `effectiveSchemaOf` takes. */
function keyBindingOf(fallback: Candidate): KeyBinding {
  return { schemaName: fallback.schemaName, boundSchema: fallback.boundSchema }
}

/**
 * Whether neither the row nor the default locale's row *names* a schema — the
 * one case the folder is asked: it outranks both stamps, so a key bound only by
 * a stamp has to ask it before either of them can answer.
 */
function namesNoSchema(row: RowFacts, keyBinding: KeyBinding): boolean {
  return (row.schemaName ?? keyBinding.schemaName) === null
}

/**
 * The folder whose `defaultSchema` may bind `key`, or `null` where none can.
 *
 * `null` for an `_index`, which *is* the settings that carry the default, for a
 * key inside a folder bound by its own rule (`folderDefaultsApplyTo`), and for
 * a key the grammar rejects — the keys here come straight out of the database,
 * and `effectiveSettingsFor` skips such a key too.
 */
function bindingFolderOf(key: string): string | null {
  let parsed: ParsedKey
  try {
    parsed = parseKey(key)
  } catch {
    return null
  }
  if (parsed.isIndex || !folderDefaultsApplyTo(key)) return null
  return parsed.folder
}

/** One `(key, locale)` as one map key; a key never holds a NUL. */
function localeKey(key: string, locale: string): string {
  return `${key}\u0000${locale}`
}

/**
 * One version as a candidate, or `null` when there is nothing to serve.
 *
 * A version whose type is missing is unreachable — it was found through the
 * very row `typesOf` just loaded — and `null` rather than a throw because the
 * honest answer to "a version whose document has vanished" is that this locale
 * has nothing, which is a case the caller already handles.
 */
function candidateOf(
  version: DocumentVersionDocument | null,
  rowOf: Map<string, RowFacts>,
): Candidate | null {
  const row = version && rowOf.get(String(version.documentId))
  if (!version || !row) return null
  return {
    version,
    type: row.type,
    schemaName: row.schemaName,
    boundSchema: row.boundSchema,
    content: version.content,
  }
}

/**
 * `root` with `value` written at `path` — the segments the walk descended, never
 * a dotted string.
 *
 * A new root rather than a mutation only for the root itself, which is the
 * case a json body that is nothing but `{ "$ref": … }` produces: every other
 * path names a slot inside a container this already owns a copy of.
 *
 * **Segments, because a body key may hold a dot.** `{"a":{"b":…},"a.b":{"$asset":…}}`
 * is an ordinary author-written body, and splitting the dotted path back apart
 * made the pointer's own key indistinguishable from a two-level path: the asset
 * was written over `a.b`'s *neighbour*, the real pointer was left exactly as
 * written, and `_meta.assets` reported it resolved. `contentHash` is taken over
 * the result, so the wrong answer was cacheable under a stable ETag. Addressing
 * it by the same traversal that found it is the only form that cannot be
 * ambiguous.
 *
 * The walk cannot miss — the path came from a walk of this same body — so a
 * segment that leads nowhere leaves the body alone rather than inventing the
 * objects to hold it.
 */
function replaceAt(root: unknown, path: readonly string[], value: unknown): unknown {
  if (path.length === 0) return value
  const last = path[path.length - 1]

  let node: unknown = root
  for (const segment of path.slice(0, -1)) {
    if (node === null || typeof node !== 'object') return root
    node = (node as Record<string, unknown>)[segment]
  }
  if (node === null || typeof node !== 'object') return root
  ;(node as Record<string, unknown>)[last] = value
  return root
}

/** Two dotted paths, either of which may be the root's empty one. */
function joinPath(base: string, sub: string): string {
  if (base === '') return sub
  if (sub === '') return base
  return `${base}.${sub}`
}
