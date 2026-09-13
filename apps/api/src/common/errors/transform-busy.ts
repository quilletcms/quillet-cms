import { HttpException, HttpStatus } from '@nestjs/common'

/**
 * The per-process transform queue is full (§7.2).
 *
 * A 503 rather than a pod that has run out of memory: the bytes route is public
 * and unauthenticated, and a scale-and-re-encode is the most expensive thing
 * this process does, so the queue is a denial-of-service control and this is
 * what hitting its ceiling looks like from outside. It shares the `unavailable`
 * code with `StorageUnavailableException` because a caller's move is the same
 * either way — wait the `Retry-After` and ask again — and neither answer says
 * anything about what is going on inside.
 */
export class TransformBusyException extends HttpException {
  constructor() {
    super(
      {
        error: 'unavailable',
        message: 'Too many images are being processed; try again shortly.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    )
  }
}
