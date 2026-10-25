import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'
import { AssetSigner } from './asset-signer'
import { assetUrlMatcher } from './markdown-asset-references'

/** The URL shapes an asset has, written in one place so they cannot drift. */
@Injectable()
export class AssetUrls {
  constructor(
    private readonly config: ConfigService,
    private readonly signer: AssetSigner,
  ) {}

  /**
   * `/d/v1/{project}/assets/{id}` — the half of an asset URL that is this
   * deployment's route rather than this deployment's address.
   *
   * It is what a Markdown body writes (design §3.2): a body that names its
   * images by path renders them wherever the CMS is reached from, so moving
   * host or restoring a backup elsewhere does not break a page. `urlOf` is
   * this with an origin in front, so the two can never describe different
   * routes, and `matcherFor` reads both from here.
   */
  pathOf(projectSlug: string, id: string): string {
    return `/d/v1/${projectSlug}/assets/${id}`
  }

  /** `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}`. */
  urlOf(projectSlug: string, id: string): string {
    const { baseUrl, assets } = this.config.get()
    return `${assets.publicUrl ?? baseUrl.replace(/\/$/, '')}${this.pathOf(projectSlug, id)}`
  }

  /**
   * The last pattern compiled, kept because a caller in a loop asks for the
   * same one every time: a `sync/bulk` of two hundred documents is one
   * project, and so is a delivery request. One entry rather than a map keyed
   * by slug — the cache is about the loop, and an unbounded map on a
   * multi-tenant deployment would be a leak to save a microsecond.
   */
  private compiled: { slugs: string; matcher: RegExp } | null = null

  /**
   * The pattern that recognises this project's asset references in a text body.
   *
   * Under its current slug and every old one it still answers to: a body
   * written before a rename names its pictures by the slug it had then, and
   * those links still serve, so they are still references — to "Used by", to
   * the delete guard and to delivery. An old slug that has been removed is no
   * longer this project's, and a link written with it is a link like any other.
   *
   * Derived from `urlOf` and `pathOf` with a sentinel id rather than
   * reassembled from the configuration: there is one place that decides what an
   * asset URL looks like, and this is a reader of it.
   *
   * Both halves, because a body may name a picture either way — the absolute
   * URL every body written before design §3.2 holds, and the origin-less path
   * the editor writes now.
   *
   * What is cached is the *compile*, and what is handed out is a copy of it.
   * A `/g` regular expression carries a `lastIndex`, and while `matchAll`
   * clones before it walks, `exec` and `test` do not — so a caller that
   * reached for either would leave a cursor in the middle of a pattern the
   * next caller is about to use, and a body would be walked from wherever the
   * one before it stopped. Cloning costs a compile of a source string that is
   * already in hand and removes the only way this cache could be wrong.
   */
  matcherFor(projectSlug: string, previousSlugs: readonly string[] = []): RegExp {
    const all = [projectSlug, ...previousSlugs]
    const slugs = all.join(' ')
    if (this.compiled?.slugs !== slugs) {
      const sentinel = 'a'.repeat(26)
      const withoutId = (spelling: string) => spelling.slice(0, -sentinel.length)
      const matcher = assetUrlMatcher(
        all.map((slug) => withoutId(this.urlOf(slug, sentinel))),
        all.map((slug) => withoutId(this.pathOf(slug, sentinel))),
      )
      this.compiled = { slugs, matcher }
    }
    const { matcher } = this.compiled
    return new RegExp(matcher.source, matcher.flags)
  }

  /**
   * The same URL with the token that opens a private asset.
   *
   * `projectId` as well as the slug because the signature covers the id, not
   * the slug: a slug is editable and a signature over one would die on a
   * rename.
   */
  signedUrlOf(projectSlug: string, projectId: string, id: string): string {
    const { exp, sig } = this.signer.sign(projectId, id)
    return `${this.urlOf(projectSlug, id)}?exp=${exp}&sig=${sig}`
  }
}
