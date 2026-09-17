import { HttpException, HttpStatus } from '@nestjs/common'
import type { AssetView } from '../../assets/views'
import type { AssetVisibility } from '../../assets/visibility'

export const VISIBILITY_MISMATCH_CODE = 'visibility_mismatch'

/** How the dashboard spells each visibility, so the sentence reads as the UI does. */
const LABEL: Record<AssetVisibility, string> = { public: 'Public', private: 'Private' }

export function visibilityMismatchMessage(
  existing: AssetVisibility,
  requested: AssetVisibility,
): string {
  return `This file already exists as ${LABEL[existing]}. You requested ${LABEL[requested]}.`
}

/** The body an upload that asked for the other visibility sees. */
export type VisibilityMismatchBody = {
  error: typeof VISIBILITY_MISMATCH_CODE
  message: string
  requestedVisibility: AssetVisibility
  asset: AssetView
}

/**
 * The same bytes are already in the project with the other visibility.
 *
 * A 409 rather than a 200 with the existing asset: an upload that asked for
 * Private and got a Public file back would have been told the truth in the
 * body and believed by nobody who did not read it. The existing view is on
 * the body so a client can offer "use the existing file" without a second
 * request; nothing about that asset has changed, and nothing about the
 * upload was stored.
 */
export class VisibilityMismatchException extends HttpException {
  constructor(requested: AssetVisibility, asset: AssetView) {
    const body: VisibilityMismatchBody = {
      error: VISIBILITY_MISMATCH_CODE,
      message: visibilityMismatchMessage(asset.visibility, requested),
      requestedVisibility: requested,
      asset,
    }
    super(body, HttpStatus.CONFLICT)
  }
}
