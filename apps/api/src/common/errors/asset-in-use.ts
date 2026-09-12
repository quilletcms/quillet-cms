import { HttpException, HttpStatus } from '@nestjs/common'

/** One live document, in one environment, that names the asset. */
export type AssetReferrer = { env: string; key: string; locale: string }

export const ASSET_IN_USE = 'This file is used by documents; remove it from them first.'

/**
 * The document `in_use` with one more field: an asset's referrers live in more
 * than one environment, and the refusal has to say which (§5.4).
 */
export class AssetInUseException extends HttpException {
  constructor(usedBy: AssetReferrer[]) {
    super({ error: 'in_use', message: ASSET_IN_USE, usedBy }, HttpStatus.CONFLICT)
  }
}
