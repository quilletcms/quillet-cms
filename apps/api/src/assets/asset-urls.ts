import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'
import { AssetSigner } from './asset-signer'
import { assetUrlMatcher } from './markdown-asset-references'

/** The two URL shapes an asset has, written in one place so they cannot drift. */
@Injectable()
export class AssetUrls {
  constructor(
    private readonly config: ConfigService,
    private readonly signer: AssetSigner,
  ) {}

  /** `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}`. */
  urlOf(projectSlug: string, id: string): string {
    const { baseUrl, assets } = this.config.get()
    return `${assets.publicUrl ?? baseUrl.replace(/\/$/, '')}/d/v1/${projectSlug}/assets/${id}`
  }

  /**
   * The last pattern compiled, kept because a caller in a loop asks for the
   * same one every time: a `sync/bulk` of two hundred documents is one
   * project, and so is a delivery request. One entry rather than a map keyed
   * by slug — the cache is about the loop, and an unbounded map on a
   * multi-tenant deployment would be a leak to save a microsecond.
   */
  private compiled: { slug: string; matcher: RegExp } | null = null

  /**
   * The pattern that recognises this project's asset URLs in a text body.
   *
   * Derived from `urlOf` with a sentinel id rather than reassembled from the
   * configuration: there is one place that decides what an asset URL looks
   * like, and this is a reader of it.
   *
   * What is cached is the *compile*, and what is handed out is a copy of it.
   * A `/g` regular expression carries a `lastIndex`, and while `matchAll`
   * clones before it walks, `exec` and `test` do not — so a caller that
   * reached for either would leave a cursor in the middle of a pattern the
   * next caller is about to use, and a body would be walked from wherever the
   * one before it stopped. Cloning costs a compile of a source string that is
   * already in hand and removes the only way this cache could be wrong.
   */
  matcherFor(projectSlug: string): RegExp {
    if (this.compiled?.slug !== projectSlug) {
      const sentinel = 'a'.repeat(26)
      const matcher = assetUrlMatcher(this.urlOf(projectSlug, sentinel).slice(0, -sentinel.length))
      this.compiled = { slug: projectSlug, matcher }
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
