import { Injectable } from '@nestjs/common'
import { ConfigService } from '../config/config.module'

/** `${ASSET_PUBLIC_URL || BASE_URL}/d/v1/{project}/assets/{id}` — the one place the shape is written. */
@Injectable()
export class AssetUrls {
  constructor(private readonly config: ConfigService) {}

  urlOf(projectSlug: string, id: string): string {
    const { baseUrl, assets } = this.config.get()
    return `${assets.publicUrl ?? baseUrl.replace(/\/$/, '')}/d/v1/${projectSlug}/assets/${id}`
  }
}
