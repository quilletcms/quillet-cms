import { HttpException, HttpStatus } from '@nestjs/common'

/** The RFC 6749 §5.2 codes the token and revocation endpoints answer with. */
export const OAUTH_ERROR_CODES = [
  'invalid_request',
  'invalid_grant',
  'invalid_client',
  'unsupported_grant_type',
] as const

export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number]

/**
 * A refusal from the token or revocation endpoint, shaped as RFC 6749 §5.2
 * has it: `400` with `error` and `error_description`.
 *
 * An OAuth client reads exactly those two fields, so they are the contract.
 * `message` repeats the description because every other envelope this API
 * serves carries one, and a generic client — or a person reading a log —
 * should find the sentence where it always is. `FieldErrorFilter` passes a
 * body its thrower built through untouched, so this reaches the wire as is.
 *
 * Always 400, `invalid_client` included: RFC 6749 asks for 401 only when the
 * client authenticated through the `Authorization` header, and a public
 * client has no credentials to put there.
 */
export class OAuthError extends HttpException {
  constructor(code: OAuthErrorCode, description: string) {
    super(
      { error: code, error_description: description, message: description },
      HttpStatus.BAD_REQUEST,
    )
  }
}
