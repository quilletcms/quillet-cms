import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Actor } from '../../auth/actor'
import { KeysService } from '../keys.service'

/**
 * One message for every way key authentication can fail: unknown key id, wrong
 * secret, revoked, expired, or a header that was never Basic at all.
 *
 * Saying "that key was revoked" would confirm the key id is real, and "wrong
 * secret" would confirm it is real *and* live — turning a leaked key id into a
 * progress bar for whoever found it.
 */
export const INVALID_KEY = 'Invalid API key.'

/** The two halves of a Basic header, once they have been split apart. */
export type Credentials = { keyId: string; secret: string }

/** Whether the caller presented Basic credentials at all, however malformed. */
export function hasBasicCredentials(req: Request): boolean {
  const header = req.headers.authorization
  return typeof header === 'string' && header.toLowerCase().startsWith('basic ')
}

/**
 * `keyId:secret` out of a Basic header, or `null` if it is not one.
 *
 * Split at the *first* colon: a key id can never contain one, and a secret
 * theoretically could, so anything after the first colon is the secret.
 *
 * Exported because the delivery API authenticates the same credential against
 * a different set of rules, and two parsers for one header would eventually
 * disagree about what a header even is — which is the kind of disagreement an
 * attacker gets to choose between.
 */
export function basicCredentials(header: string | undefined): Credentials | null {
  if (typeof header !== 'string' || !header.toLowerCase().startsWith('basic ')) return null
  const decoded = Buffer.from(header.slice('basic '.length).trim(), 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  if (separator < 1) return null
  return { keyId: decoded.slice(0, separator), secret: decoded.slice(separator + 1) }
}

/**
 * Turns `Authorization: Basic base64(keyId:secret)` into `req.actor`.
 *
 * Basic rather than a bearer token because every HTTP client, `curl` included,
 * already knows how to send it, and the two halves stay separable — the key id
 * can be logged and shown in the dashboard while the secret never leaves the
 * caller.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly keys: KeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const credentials = basicCredentials(req.headers.authorization)
    if (!credentials) throw new UnauthorizedException(INVALID_KEY)

    const key = await this.keys.verify(credentials.keyId, credentials.secret)
    if (!key) throw new UnauthorizedException(INVALID_KEY)

    const actor: Actor = {
      kind: 'key',
      keyId: key.keyId,
      projectId: key.projectId.toString(),
      envId: key.envId ? key.envId.toString() : null,
      keyKind: key.kind,
      scopes: key.scopes,
    }
    req.actor = actor
    return true
  }
}
