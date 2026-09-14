import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'
import { AssetSigner } from './asset-signer'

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
