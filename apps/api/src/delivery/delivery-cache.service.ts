import { Inject, Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { REDIS, type RedisWithScripts } from '../db/redis.module'
import { lakeKeyOf } from '../documents/lake-key'
import { MAX_REF_DEPTH, REFERRER_HOPS } from '../documents/resolved'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'

/**
 * How long an entry lives if nothing invalidates it.
 *
 * An hour rather than a day because the TTL is the backstop, not the plan:
 * every real change arrives as a `publish.changed` event and is invalidated at
 * once. What the TTL covers is the event that never arrived — a listener that
 * threw, a process that crashed between the commit and the emit — and an hour
 * is how long a site would show yesterday's copy in that case.
 */
const TTL_SECONDS = 60 * 60

/** `accessFingerprint` of nothing denied: the key of an answer every delivery key may share. */
const NO_ACCESS_LIMIT = '-'

/** How many keys one `SCAN` step asks for. */
const SCAN_COUNT = 100

/**
 * How many keys one `UNLINK` carries.
 *
 * A referrer set is purged by naming every key it could possibly own — locales
 * times depths — rather than by scanning for them: a `SCAN` walks the whole
 * keyspace, which holds every session of every user, and doing that once per
 * referrer inside the publish the caller is waiting on is a cost that grows
 * with a database this cache is only a tenant of. Chunked because the argument
 * list of one command should not grow with an environment's locale set.
 */
const UNLINK_CHUNK = 500

/**
 * The delivery API's Redis cache: what is cached, and how it is retired.
 *
 * Two shapes of entry, invalidated two different ways. A *content* entry is one
 * resolved document, addressed by the key it belongs to, so a publish can
 * delete exactly the entries that changed — a `SCAN` bounded to one key's
 * locales and depths, which is a handful of entries however large the
 * environment is. What a publish cannot address that way is the *other*
 * documents holding a copy of the one that changed, because it was inlined
 * into them; `invalidateReferrers` is the query that finds those.
 *
 * A *listing* cannot be addressed that way: publishing one document changes the
 * listing of every folder above it, in every locale, at every depth and under
 * every tag filter. So listings carry the environment's *generation* in their
 * key, and retiring all of them is one `INCR` — the old entries are addressed
 * by nothing and expire on their own. Scanning for them instead would be a scan
 * over the whole environment on every single publish.
 */
@Injectable()
export class DeliveryCacheService {
  constructor(
    @Inject(REDIS) private readonly redis: RedisWithScripts,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
  ) {}

  /**
   * Where one resolved document lives.
   *
   * The *requested* locale, not the resolved one: fallback has already happened
   * by the time there is anything to cache, and two requests that differ only
   * in the locale they asked for get different answers — `de` falling back to
   * `en` carries `_meta.fallbacks`, which the `en` answer does not.
   *
   * `depth` is the inline depth the read asked for, and is in the key for the
   * same reason: at 0 the body still carries its `{ $ref }` objects and at 3 it
   * carries the documents they name.
   *
   * The trailing flag is not decoration. A signed URL is baked into the payload,
   * so two delivery keys of one environment — one holding `assets:private`, one
   * not — would otherwise share an entry, and whichever missed first would
   * populate it for both: an unscoped key served signed URLs. It is *appended*
   * rather than inserted, so `c:{projectId}:*`, `c:{projectId}:{envId}:*`
   * and `c:{projectId}:{envId}:{key}:*` all still match by prefix and
   * invalidation is untouched.
   */
  contentKey(
    projectId: string,
    envId: string,
    key: string,
    locale: string,
    depth: number,
    signPrivateAssets: boolean,
  ): string {
    return `c:${projectId}:${envId}:${key}:${locale}:${depth}:${signPrivateAssets ? 1 : 0}`
  }

  /**
   * Where one resolved data lake lives: exactly the entry `content/_lakes/<name>`
   * would have at `refs=0`, which that route never serves.
   *
   * The equality is the invalidation. A lake's published body names each copy
   * it holds, so the lake is in every copy's `publishedRefs` referrer set, and
   * `invalidateReferrers` — which names its victims by `contentKey` at every
   * depth — retires this entry when a copy is published, with no lake-specific
   * code; publishing the lake itself is `invalidate` of its own key. A key of
   * any other shape would be addressable by neither, and would serve a stale
   * lake for the whole TTL. The private-asset flag is in it as on any content
   * entry, so a scoped and an unscoped key never share an answer.
   */
  lakeKey(
    projectId: string,
    envId: string,
    name: string,
    locale: string,
    signPrivateAssets: boolean,
  ): string {
    return this.contentKey(projectId, envId, lakeKeyOf(name), locale, 0, signPrivateAssets)
  }

  /**
   * The environment's generation. `0` until something is published.
   *
   * Deliberately the one key here with no expiry. If it ever went missing the
   * count would start again at zero, and every listing cached under generation
   * zero that had not yet reached its own TTL would become addressable again —
   * an invalidation undone by a key quietly expiring.
   */
  async generation(envId: string): Promise<number> {
    return Number((await this.redis.get(`gen:${envId}`)) ?? 0)
  }

  /**
   * Where one listing lives. Every parameter that changes the answer is in it —
   * including the tag filter, or two different filters would share one entry.
   *
   * `l2` rather than `l`: the listing shape gained `folder`, and an entry
   * written by the previous release is a valid JSON document missing a field
   * the contract now promises. Bumping the segment retires all of them at once
   * — the old keys are addressable by nothing and expire on their own — which
   * is what a rolling deploy needs and what the generation counter, bumped by
   * publishes rather than by releases, cannot do.
   *
   * `access` is the `accessFingerprint` of the folders the asking key may not
   * read, because a listing leaves those out: two keys denied the same folders
   * share an entry, and keys denied different ones never do. It is appended
   * only when something is denied, so a project with no limits keeps the
   * entries it had. No segment before it can hold a colon — a prefix is a
   * folder path, a locale is a tag such as `en-US`, the tags are slugs and the
   * rest are ids and numbers — so a plain key always has eight segments and a
   * fingerprinted one nine, and the two never meet, whatever a tag or a prefix
   * is spelled like.
   */
  async listKey(
    projectId: string,
    envId: string,
    prefix: string,
    depth: number,
    locale: string,
    tags: string[] = [],
    access = NO_ACCESS_LIMIT,
  ): Promise<string> {
    const generation = await this.generation(envId)
    const key = `l2:${projectId}:${envId}:${generation}:${prefix}:${depth}:${locale}:${tags.join(',')}`
    return access === NO_ACCESS_LIMIT ? key : `${key}:${access}`
  }

  /**
   * Where one search answer lives.
   *
   * Every parameter that changes the answer is in it, and the environment's
   * generation is the third segment — so a publish retires every cached search
   * of the environment with the one `INCR` it already performs, and
   * `remember`'s `setIfGeneration` closes the same lost-update race for a
   * search that it closes for a listing.
   *
   * `q` goes in **exactly as it was parsed** — trimmed, and nothing else. It
   * is tempting to collapse whitespace and lower-case it so two spellings of
   * one question share an entry, and it is wrong twice over. Inside a quoted
   * phrase the spacing is part of the question: `"revalidate webhook"` and
   * `"revalidate  webhook"` are different questions to Mongo, and one entry
   * would answer both with whichever was asked first. And the cached payload
   * echoes the caller's own `q` back in `_meta`, so an entry shared across
   * spellings hands one caller another caller's spelling of their question.
   * Case is left alone for the second reason alone — Mongo's text search is
   * case-insensitive, so two casings do cost two entries for one answer, and
   * that is the price of `_meta.q` meaning what it says.
   *
   * It is the last segment because it is the only one that may contain a colon.
   *
   * `access` is the denied folders' fingerprint, as on `listKey`, appended
   * after `q` only when something is denied. Because `q` may itself end in a
   * colon and sixteen hex characters, such an entry also starts `s1a` where a
   * plain one starts `s1`: otherwise the question `x:<fingerprint>` asked by a
   * key denied nothing would share an entry with `x` asked by a key denied
   * those folders, and hand one of them the other's hits.
   */
  async searchKey(
    projectId: string,
    envId: string,
    locale: string,
    prefix: string,
    tags: string[],
    limit: number,
    offset: number,
    q: string,
    access = NO_ACCESS_LIMIT,
  ): Promise<string> {
    const generation = await this.generation(envId)
    const rest = `${projectId}:${envId}:${generation}:${locale}:${prefix}:${tags.join(
      ',',
    )}:${limit}:${offset}:${q}`
    return access === NO_ACCESS_LIMIT ? `s1:${rest}` : `s1a:${rest}:${access}`
  }

  /** Retires every listing of the environment at once. */
  async bumpGeneration(envId: string): Promise<void> {
    await this.redis.incr(`gen:${envId}`)
  }

  /**
   * Forgets one key in every locale, and every listing of the environment.
   *
   * Every locale, because a locale that has nothing of its own is served the
   * default's content — so publishing the English page changes the German
   * answer too, and an invalidation that only took `en` would leave the German
   * reader on the old copy until the TTL expired.
   */
  async invalidate(projectId: string, envId: string, key: string): Promise<void> {
    await this.purge(contentPattern(projectId, envId, key))
    await this.bumpGeneration(envId)
  }

  /**
   * Forgets every document that inlines `key`, and every document that inlines
   * one of those.
   *
   * A page that references a component is a different answer from the
   * component itself, cached under its own key and holding a copy of the
   * component's body — so publishing the component changes a page that nobody
   * touched and that names it nowhere in its own cache key. `refs[]` is the
   * index that makes "who points at this" a query rather than a scan.
   *
   * The entries are *named* rather than scanned for. A referrer owns one entry
   * per locale per inline depth, all of which this can spell out from the
   * project's locale set, so the whole purge is a couple of `UNLINK`s however
   * many keys are in range — and no `SCAN` over a keyspace this cache shares
   * with every live session.
   *
   * The generation is deliberately left alone. A listing carries no bodies, so
   * nothing a reference inlines can change one, and the publish that reached
   * here has already retired them anyway.
   */
  async invalidateReferrers(projectId: string, envId: string, key: string): Promise<void> {
    const referrers = await this.referrerClosure(projectId, envId, [key])
    if (referrers.length === 0) return

    await this.purgeKeys(projectId, envId, referrers)
  }

  /**
   * Forgets every document in the project that names the asset — in every
   * environment — and every document that inlines one of those (§6.4).
   *
   * Wider than a publish's purge, and deliberately: an asset belongs to a
   * *project* while a document belongs to an environment (§2), so a rename
   * reaches `staging` and `main` alike and the query is keyed by the project
   * alone. It is not wider than that: another project's page naming the same
   * id is a different asset, and nothing here can address it.
   *
   * Grouped by environment because a cache key names one, and each group is
   * then followed through the same `referrerClosure` a publish climbs — the
   * same `REFERRER_HOPS`, from every holder at once — and by naming the keys
   * rather than scanning for them. One hop was not "exactly as
   * `invalidateReferrers` climbs": a page holding a component holding a
   * component holding the image kept serving the old `name` and `alt` for the
   * whole hour, and a stale answer is a wrong one rather than a slow one.
   *
   * No generation bump: a listing carries no bodies and so carries no assets,
   * and renaming a file changes no listing anywhere.
   */
  async invalidateAssetReferrers(projectId: string, assetId: string): Promise<void> {
    const rows = await this.documents
      .find({ projectId: new Types.ObjectId(projectId), assets: assetId, deletedAt: null })
      .select({ envId: 1, key: 1 })
      .lean<{ envId: Types.ObjectId; key: string }[]>()
      .exec()
    if (rows.length === 0) return

    const byEnv = new Map<string, Set<string>>()
    for (const row of rows) {
      const env = String(row.envId)
      byEnv.set(env, (byEnv.get(env) ?? new Set()).add(row.key))
    }
    for (const [envId, keys] of byEnv) {
      const direct = [...keys]
      // Deduplicated against the holders by the closure itself, so a page that
      // both names the asset and references one of its holders is purged once.
      const climbed = await this.referrerClosure(projectId, envId, direct)
      await this.purgeKeys(projectId, envId, [...direct, ...climbed])
    }
  }

  /**
   * Every content entry of `keys` — locales times depths times whether the
   * entry carries private urls — in chunked `UNLINK`s.
   *
   * Shared by both referrer purges, and the reason neither of them scans: a key
   * owns one entry per locale per inline depth per caller kind, all of which
   * this can spell out from the project's locale set, so the whole purge is a
   * couple of commands however many keys are in range.
   *
   * Both spellings, because a referrer is cached once per caller kind: naming
   * only one would leave the other stale until the TTL, serving a document
   * that no longer exists as published.
   */
  private async purgeKeys(projectId: string, envId: string, referrers: string[]): Promise<void> {
    if (referrers.length === 0) return

    // One read for the locale set, after the closure rather than before it:
    // most publishes are of a document nothing references, and those pay for
    // the `distinct` alone.
    const locales = await this.localesOf(projectId)
    const keys: string[] = []
    for (const referrer of referrers) {
      for (const locale of locales) {
        for (let depth = 0; depth <= MAX_REF_DEPTH; depth++) {
          keys.push(this.contentKey(projectId, envId, referrer, locale, depth, false))
          keys.push(this.contentKey(projectId, envId, referrer, locale, depth, true))
        }
      }
    }

    for (let from = 0; from < keys.length; from += UNLINK_CHUNK) {
      // `UNLINK` rather than `DEL`: the reclaim happens on a background thread,
      // so a publish that retires a few thousand keys does not hold the server
      // for the length of it.
      await this.redis.unlink(...keys.slice(from, from + UNLINK_CHUNK))
    }
  }

  /**
   * Every key that inlines one of `from`, and every key that inlines one of
   * those.
   *
   * Collected across both hops before anything is deleted, so the purge is one
   * command rather than one per key — and deduplicated, so a reference loop
   * cannot make it go round twice.
   *
   * A *set* of seeds rather than one key, because both callers climb the same
   * ladder from a different rung: a publish starts at the key that changed, an
   * asset change at every document in the environment that names the asset. One
   * function so the two cannot climb different distances, which is exactly the
   * defect this shape was written to remove.
   */
  private async referrerClosure(
    projectId: string,
    envId: string,
    from: readonly string[],
  ): Promise<string[]> {
    const seen = new Set(from)
    const found: string[] = []
    let frontier = [...from]
    for (let hop = 0; hop < REFERRER_HOPS && frontier.length > 0; hop++) {
      const referrers = (await this.referrersOf(projectId, envId, frontier)).filter(
        (referrer) => !seen.has(referrer),
      )
      for (const referrer of referrers) {
        seen.add(referrer)
        found.push(referrer)
      }
      frontier = referrers
    }
    return found
  }

  /**
   * The distinct keys of every live document whose *published* version points
   * at one of `keys`.
   *
   * `publishedRefs[]` rather than `refs[]`, because what is cached is a
   * published body: the cache follows published references, and a draft that
   * has dropped one no longer hides the page that is still serving it.
   *
   * `publishedRefs[]` is wider than what delivery *inlines*: a link's target is
   * in it too (§8.4), and a link is served as written rather than resolved. So
   * a document that only links to `key` has its cached answer invalidated when
   * `key` changes, which is a little wasteful and never wrong — the answer is
   * rebuilt identically.
   */
  private async referrersOf(projectId: string, envId: string, keys: string[]): Promise<string[]> {
    return this.documents.distinct('key', {
      projectId: new Types.ObjectId(projectId),
      envId: new Types.ObjectId(envId),
      publishedRefs: { $in: keys },
      deletedAt: null,
    })
  }

  /**
   * Every locale the project can answer in, which is every locale a content
   * entry can exist under.
   *
   * An empty list for a project that is not there any more, which purges
   * nothing — correctly: a project nobody can read has no cached answer worth
   * retiring, and the TTL covers the row that vanished mid-publish.
   */
  private async localesOf(projectId: string): Promise<string[]> {
    const project = await this.projects
      .findById(projectId)
      .select({ locales: 1 })
      .lean<{ locales: string[] } | null>()
      .exec()
    return project?.locales ?? []
  }

  /**
   * Forgets everything cached for a project, in every one of its environments.
   *
   * The blunt one, for the change no per-key invalidation can express: the
   * project's locale set. Locale fallback is resolved against the *project*, so
   * moving the default locale changes the answer to every content read in every
   * environment — including reads of keys nobody touched, whose German copy
   * stops falling back to English the moment German becomes the default.
   * Working out which entries actually inherited a field would be a read of
   * every one of them, so the whole project's content is dropped and every
   * listing retired.
   */
  async invalidateProject(projectId: string, envIds: string[]): Promise<void> {
    await this.purge(`c:${projectId}:*`)
    for (const envId of envIds) await this.bumpGeneration(envId)
  }

  /**
   * Forgets everything cached for one environment, because the environment is
   * gone.
   *
   * The content is purged by pattern and the listings retired by generation,
   * exactly as `invalidateProject` does for one environment of many. The
   * generation key itself is kept: it has no expiry on purpose (see
   * `generation`), and a counter for an id nobody will address again costs a
   * few bytes, whereas deleting it would let a re-created environment with a
   * recycled id start at zero under listings that never expired.
   */
  async invalidateEnvironment(projectId: string, envId: string): Promise<void> {
    await this.purge(`c:${projectId}:${envId}:*`)
    await this.bumpGeneration(envId)
  }

  /**
   * Deletes every key matching `pattern`, in `SCAN` steps.
   *
   * `SCAN` rather than `KEYS`: this runs on the same Redis that holds every
   * session, and `KEYS` blocks the server for the length of the keyspace.
   *
   * The one method that has to know the namespace exists. Everywhere else the
   * client's `keyPrefix` puts it on and takes it off again, but `MATCH` is a
   * pattern rather than a key, so ioredis leaves it alone — an unprefixed
   * pattern would match nothing, and the keys `SCAN` answers with come back
   * *with* the prefix, which `del` would then add a second time. So it goes on
   * by hand here and comes off again before the delete.
   */
  private async purge(pattern: string): Promise<void> {
    const prefix = this.redis.options.keyPrefix ?? ''
    const keys: string[] = []
    let cursor = '0'
    do {
      const [next, batch] = await this.redis.scan(
        cursor,
        'MATCH',
        `${prefix}${pattern}`,
        'COUNT',
        SCAN_COUNT,
      )
      cursor = next
      keys.push(...batch)
    } while (cursor !== '0')
    if (keys.length > 0) await this.redis.del(...keys.map((key) => key.slice(prefix.length)))
  }

  /**
   * The cached value at `cacheKey`, or what `produce` answers, stored.
   *
   * A `null` is deliberately not cached. `null` is "no such document", and the
   * document that does not exist yet is precisely the one somebody is about to
   * publish — caching the miss would hold a 404 over a page that had just gone
   * live, for as long as the TTL. Publishing invalidates, but there is nothing
   * to invalidate for a key that was never in the cache under any locale.
   *
   * The generation is read before `produce` and compared *inside* the write, so
   * a publish anywhere in between costs the entry rather than being stored over.
   * That is cache-aside's losing race: a read that misses, goes to Mongo, and is
   * overtaken by a publish would otherwise have its invalidation arrive before
   * its own write, and then store content it had already read — stale,
   * addressable by anyone, and there for the whole TTL.
   *
   * Comparing in Lua rather than in two commands here is what leaves no window
   * at all. Redis runs a script to completion with nothing interleaved, so
   * there is no instant between the comparison and the `SET` for a publish to
   * land in; doing it as `GET` then `SET` left one round trip where exactly
   * that happened, and no amount of ordering on this side could close it.
   */
  async remember<T>(envId: string, cacheKey: string, produce: () => Promise<T>): Promise<T> {
    const hit = await this.redis.get(cacheKey)
    if (hit !== null) return JSON.parse(hit) as T

    const before = await this.generation(envId)
    const value = await produce()
    if (value !== null) {
      await this.redis.setIfGeneration(
        `gen:${envId}`,
        cacheKey,
        String(before),
        JSON.stringify(value),
        String(TTL_SECONDS),
      )
    }
    return value
  }
}

/**
 * Every cached answer for one key: every locale, and every depth each was
 * asked for at.
 *
 * The trailing `:` is what keeps it to *this* key — without it the pattern for
 * `landing/hero` would also take `landing/heroine`.
 */
function contentPattern(projectId: string, envId: string, key: string): string {
  return `c:${projectId}:${envId}:${key}:*`
}
