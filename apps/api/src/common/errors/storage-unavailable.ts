import { HttpException, HttpStatus } from '@nestjs/common'

/** A store that was there at boot and is not now: the asset routes say so, `/readyz` does not (§4.5). */
export class StorageUnavailableException extends HttpException {
  constructor() {
    super(
      { error: 'unavailable', message: 'Storage is unavailable; try again shortly.' },
      HttpStatus.SERVICE_UNAVAILABLE,
    )
  }
}
