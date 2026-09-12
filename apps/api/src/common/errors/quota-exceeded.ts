import { HttpException, HttpStatus } from '@nestjs/common'
import { formatBytes } from '../bytes'

/**
 * A project that has filled `ASSET_PROJECT_QUOTA_BYTES` (§5.2 step 6).
 *
 * 409 rather than 413: nothing about the request is too large, and the caller
 * fixes it by deleting something else. The two numbers are on the body as well
 * as in the sentence so a dashboard can draw the bar without parsing prose.
 */
export class QuotaExceededException extends HttpException {
  constructor(usedBytes: number, quotaBytes: number) {
    super(
      {
        error: 'quota_exceeded',
        message: `This project has used ${formatBytes(usedBytes)} of its ${formatBytes(quotaBytes)}; delete something first.`,
        usedBytes,
        quotaBytes,
      },
      HttpStatus.CONFLICT,
    )
  }
}
