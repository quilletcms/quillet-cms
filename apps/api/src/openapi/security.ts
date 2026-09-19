import type { DocumentBuilder } from '@nestjs/swagger'
import { SESSION_COOKIE } from '../auth/session.cookie'

/** The dashboard's credential: a session cookie, set by `POST /auth/login`. */
export const SESSION_AUTH = 'session'

/**
 * A key's credential: HTTP basic, `keyId` as the user and the secret as the
 * password.
 *
 * Basic rather than a bearer token because a key is a pair, and basic is the
 * one scheme every HTTP client, proxy and `curl` invocation already knows how
 * to carry a pair in. The same scheme names a CLI key on the management API and
 * a delivery key on `/d/v1` — which one a key is, is a property of the key.
 */
export const KEY_AUTH = 'basic'

export type SecurityName = typeof SESSION_AUTH | typeof KEY_AUTH

/** Registers both schemes under the names the routes reference. */
export function addSecuritySchemes(builder: DocumentBuilder): DocumentBuilder {
  return builder
    .addCookieAuth(
      SESSION_COOKIE,
      {
        type: 'apiKey',
        in: 'cookie',
        name: SESSION_COOKIE,
        description:
          'The session cookie `POST /api/v1/auth/login` sets. Sent by the browser ' +
          'automatically; a non-browser client should use an API key instead.',
      },
      SESSION_AUTH,
    )
    .addBasicAuth(
      {
        type: 'http',
        scheme: 'basic',
        description:
          'An API key, as `keyId:secret`. A `cli` key authenticates against the ' +
          'management API, carries the scopes it was minted with, and may be bound ' +
          'to one environment or work across all of them; a `delivery` key ' +
          'authenticates against `/d/v1` and is always bound to one environment. ' +
          'A personal access token, as `tokenId:secret`, authenticates as the person ' +
          'who minted it, with every right they hold.',
      },
      KEY_AUTH,
    )
}
