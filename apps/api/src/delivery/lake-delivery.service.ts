import { Injectable } from '@nestjs/common'
import { contentHash } from '../documents/content-hash'
import { lakeKeyOf } from '../documents/lake-key'
import { readLakeFields } from '../documents/lake-rules'
import { lakeObject, lakeTree } from '../documents/lake-tree'
import { PublishingService } from '../documents/publishing.service'
import { ResolverService, type ResolveContext } from '../documents/resolver.service'
import type { LakeFieldMeta, ResolvedLake } from './views'

/**
 * A published data lake, resolved into one locale in one answer (§6).
 *
 * The lake is read at the default locale only, because that is the only locale
 * one exists in; every copy it holds is then resolved into the locale asked for
 * by one batch read — a bounded number of queries however many fields there
 * are — rather than one resolution per field. Each field is what
 * `content/<key>?refs=0` would serve for that copy: a copy's own `{ "$ref" }`s
 * are left as written, which keeps the answer bounded by the field count.
 *
 * `fields` is the nested object the paths make — `errors.card-declined` is
 * `fields.errors['card-declined']` — built after resolution, so nesting moves
 * neither the query bound nor the cache; `_meta.fields` is keyed by the full
 * path. A lake of one-segment paths answers exactly as it did before paths
 * nested.
 *
 * Published only, end to end: the lake's published version and each copy's,
 * never a draft and never an instant.
 */
@Injectable()
export class LakeDeliveryService {
  constructor(
    private readonly publishing: PublishingService,
    private readonly resolver: ResolverService,
  ) {}

  /** The lake called `name` as published, or `null` when it has no published version. */
  async read(ctx: ResolveContext, name: string, locale: string): Promise<ResolvedLake | null> {
    const version = await this.publishing.versionAtByKey(
      ctx.projectId,
      ctx.envId,
      lakeKeyOf(name),
      ctx.defaultLocale,
      null,
    )
    if (!version) return null

    // Tolerant of a stored body no write would accept: a bad entry is dropped,
    // and a reference to a key a lake cannot hold answers `null` rather than
    // being looked up — so a lake written past the rules is served, not a 500.
    const entries = readLakeFields(version.content)
    const resolved = await this.resolver.resolvePublishedMany(
      ctx,
      entries.filter((entry) => entry.usable).map((entry) => entry.key),
      locale,
    )

    // Assembled in body order, which is the order the answer serves; the hash
    // below sorts keys, so the order is never a change on its own. Each copy
    // is a `[path, value]` pair first and the tree is built from the list:
    // `fields` nests by the path's segments, while `_meta.fields` stays flat,
    // keyed by the full path — a path present there is a copy, which is how a
    // site tells a json copy from a group. The reader's paths are
    // conflict-free, so no copy lands inside another.
    const leaves: [path: string, value: unknown][] = []
    const meta: Record<string, LakeFieldMeta> = {}
    for (const { path, key, usable } of entries) {
      const document = usable ? (resolved.get(key) ?? null) : null
      if (document === null) {
        leaves.push([path, null])
        meta[path] = { key, missing: true }
        continue
      }
      leaves.push([path, document.content])
      meta[path] = {
        key,
        locale: document._meta.resolvedLocale,
        version: document._meta.version,
        fallbacks: document._meta.fallbacks,
      }
    }
    const fields = lakeObject(lakeTree(leaves))

    // One pass over the whole tree at once, so one asset `find` for the whole
    // lake, and paths come out relative to `fields`, through its groups
    // (`page.home.hero.image`). Only json pointers are inlined: a Markdown copy
    // is a string here, served as its bytes, and its asset URLs are not
    // reported through a lake (§16.5).
    const inlined = await this.resolver.inlineAssetPointers(ctx, fields)
    const served = inlined.content as Record<string, unknown>

    return {
      name,
      locale,
      fields: served,
      _meta: {
        version: version.number,
        // A published pointer always has an instant; `createdAt` only keeps
        // the type honest for a row written past the publish path.
        publishedAt: (version.publishedAt ?? version.createdAt).toISOString(),
        contentHash: contentHash({ name, locale, fields: served }),
        fields: meta,
        assets: inlined.assets,
        ...(inlined.truncated ? { assetsTruncated: true as const } : {}),
      },
    }
  }
}
