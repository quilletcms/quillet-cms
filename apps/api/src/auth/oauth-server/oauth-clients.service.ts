import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { OAuthClient, type OAuthClientDocument } from './oauth-client.schema'

/**
 * How finely `lastUsedAt` is kept: a minute, as a token's and a key's are.
 *
 * It only has to be good enough for a 90-day expiry, so a client approved a
 * hundred times in an hour is one write, not a hundred.
 */
const LAST_USED_RESOLUTION_MS = 60_000

/** A new client id: `qc_` and 128 random bits, base64url. */
function newClientId(): string {
  return `qc_${randomBytes(16).toString('base64url')}`
}

/**
 * The `oauth_clients` collection: registering a client, finding one by the id
 * it presents, and noting that it was used.
 *
 * Takes its input already validated — the controller's schema strips the name
 * and checks every redirect URI, so the 422 can say which field was wrong — and
 * stores it as given.
 */
@Injectable()
export class OAuthClientsService {
  /** When this process last wrote `lastUsedAt` for a client. See `touch`. */
  private readonly noted = new Map<string, number>()

  constructor(
    @InjectModel(OAuthClient.name) private readonly clients: Model<OAuthClientDocument>,
  ) {}

  /**
   * Registers a public client (RFC 7591) and returns its row.
   *
   * `lastUsedAt` starts at `createdAt`, the same instant, so the TTL index has
   * a date to count from before the first approval: a client registered and
   * never used is dropped 90 days after it was made.
   *
   * The id is 128 random bits under a unique index. A collision is not a case
   * worth a retry loop — it would be the first one in the history of random
   * numbers — and if it ever happened the unique index turns it into a 500
   * rather than into two clients sharing an identity.
   */
  async register(input: {
    client_name: string
    redirect_uris: string[]
  }): Promise<OAuthClientDocument> {
    const now = new Date()
    return this.clients.create({
      clientId: newClientId(),
      name: input.client_name,
      redirectUris: input.redirect_uris,
      createdAt: now,
      lastUsedAt: now,
    })
  }

  /** The client presenting `clientId`, or `null` for one that does not exist (or expired). */
  async byId(clientId: string): Promise<OAuthClientDocument | null> {
    return this.clients.findOne({ clientId }).exec()
  }

  /**
   * Notes that `client` was used, at a minute's resolution, moving its expiry on.
   *
   * Not awaited and swallowed, for the reasons `PersonalTokensService.recordUse`
   * gives: this is bookkeeping for the TTL, and an approval must never fail, or
   * wait, because it could not be written. "Recent enough" is the later of what
   * the row says and what this process already sent, because the write is not
   * awaited and the next request's `findOne` can overtake it.
   */
  touch(client: OAuthClientDocument): void {
    const now = Date.now()
    const last = Math.max(client.lastUsedAt?.getTime() ?? 0, this.noted.get(client.clientId) ?? 0)
    if (now - last < LAST_USED_RESOLUTION_MS) return

    const stamp = new Date(now)
    this.noted.set(client.clientId, now)
    client.lastUsedAt = stamp
    void this.clients
      .updateOne({ _id: client._id }, { $set: { lastUsedAt: stamp } })
      .exec()
      .catch(() => {})
  }
}
