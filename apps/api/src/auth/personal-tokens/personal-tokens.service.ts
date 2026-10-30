import { Inject, Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import { Types, type Model } from 'mongoose'
import { createHash, randomBytes } from 'node:crypto'
import { SecretHasher, newSecret } from '../../common/secret-hasher'
import { REDIS } from '../../db/redis.module'
import type { Scope } from '../../keys/scopes'
import { OAuthClient, type OAuthClientDocument } from '../oauth-server/oauth-client.schema'
import { User, type UserDocument } from '../schemas/user.schema'
import { PersonalToken, type PersonalTokenDocument } from './schemas/personal-token.schema'

/**
 * The `qt_` prefix is how a Basic header is routed to this collection rather
 * than to `api_keys`, before any lookup (design §4.2). 16 bytes because the id
 * is a public identifier rather than a secret, and a person may hold several.
 */
const TOKEN_ID_BYTES = 16

/**
 * How long a token may live, in the words the form offers.
 *
 * The choices are a closed set rather than a date the caller picks, because
 * this is a field on a two-input form and "90 days" is a decision somebody can
 * make in a second — where a date picker is a decision they postpone by
 * choosing no expiry at all. `null` is that choice made deliberately.
 */
export const TOKEN_LIFETIMES = {
  '30d': 30,
  '90d': 90,
  '365d': 365,
} as const

export type TokenLifetime = keyof typeof TOKEN_LIFETIMES

/**
 * The same choices as a list, for the request schema and for the document.
 * Spelled out rather than taken from `Object.keys`, which types as `string[]`
 * and would leave the contract describing a free-text field.
 */
export const TOKEN_LIFETIME_CHOICES = ['30d', '90d', '365d'] as const satisfies readonly [
  TokenLifetime,
  ...TokenLifetime[],
]

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * What a mint may say about the token beyond its name and lifetime — all of it
 * absent for a token minted for a terminal, which is unrestricted and for no
 * app in particular.
 *
 * - `app`: the application it is for, as free text — the OAuth client's
 *   display name, or whatever the person typed on the Connected apps page.
 * - `scopes`: what it may do, or `null` for everything its owner may do.
 * - `clientId`: the OAuth client it was issued to, when an approval issued it.
 */
export type MintOptions = {
  app?: string | null
  scopes?: Scope[] | null
  clientId?: string | null
}

/**
 * How stale `lastUsedAt` is allowed to get before it is written again — the
 * same minute `KeysService` uses, and for the same reason: the field answers
 * "is this credential still in use?" and nothing finer, so a burst of requests
 * should cost one write rather than one write each.
 */
const LAST_USED_RESOLUTION_MS = 60_000

/**
 * How long a secret that has just passed the Argon2 comparison is taken on
 * trust, in seconds (design §6.2).
 *
 * An assistant makes many calls a minute, and each would otherwise cost a hash
 * that is expensive on purpose. A minute is long enough to collapse a burst to
 * one comparison and short enough that nothing stale can matter: what the
 * cache remembers is only "this secret matched this token's hash", which no
 * longer changes once a token is minted. Whether the token still *works* —
 * revoked, expired, its owner gone — is read from Mongo on every request and
 * never from here.
 */
const VERIFIED_TTL_SECONDS = 60

@Injectable()
export class PersonalTokensService {
  /** When this process last wrote `lastUsedAt` for a token. See `recordUse`. */
  private readonly noted = new Map<string, number>()

  constructor(
    @InjectModel(PersonalToken.name) private readonly tokens: Model<PersonalTokenDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(OAuthClient.name) private readonly clients: Model<OAuthClientDocument>,
    private readonly secrets: SecretHasher,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /**
   * Mints a token for `userId` and returns its one and only secret alongside
   * the row.
   *
   * `expiresIn` is turned into an instant here rather than in the controller
   * because when a token stops working is what a token *is*, not how a request
   * happened to spell it — anything that mints one gets the same arithmetic.
   * The dashboard's form and an OAuth approval both come through here, the one
   * with what the person typed and the other with what the client registered
   * and the person ticked, so a token is the same row whichever way it began.
   */
  async mint(
    userId: string,
    name: string,
    expiresIn: TokenLifetime | null,
    options: MintOptions = {},
  ): Promise<{ token: PersonalTokenDocument; secret: string }> {
    const secret = newSecret()
    const token = await this.tokens.create({
      userId: new Types.ObjectId(userId),
      name,
      app: options.app ?? null,
      scopes: options.scopes ?? null,
      clientId: options.clientId ?? null,
      tokenId: 'qt_' + randomBytes(TOKEN_ID_BYTES).toString('base64url'),
      secretHash: await this.secrets.hash(secret),
      expiresAt: expiresIn ? new Date(Date.now() + TOKEN_LIFETIMES[expiresIn] * DAY_MS) : null,
    })
    return { token, secret }
  }

  /** Every token this person ever minted, revoked ones included, newest first. */
  async list(userId: string): Promise<PersonalTokenDocument[]> {
    return this.tokens
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .exec()
  }

  /**
   * Revokes one of `userId`'s own tokens. `false` means they have no such
   * token — which is also the answer for somebody else's, so a stranger's id
   * cannot be told apart from an id that never existed.
   *
   * Idempotent: revoking twice succeeds and leaves the original moment intact,
   * because the interesting fact is when the token stopped working, not when
   * somebody last pressed the button.
   */
  async revoke(userId: string, id: string): Promise<boolean> {
    // A malformed id is a token nobody has, not a 500: the value comes
    // straight off the URL, where anything at all can be typed.
    if (!Types.ObjectId.isValid(id)) return false
    const token = await this.tokens
      .findOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
      .exec()
    if (!token) return false
    if (!token.revokedAt) {
      await this.tokens
        .updateOne({ _id: token._id, revokedAt: null }, { $set: { revokedAt: new Date() } })
        .exec()
    }
    return true
  }

  /**
   * Removes a revoked token's row for good. `'missing'` means the person has no
   * such token — somebody else's included, as `revoke` answers; `'live'` means
   * they have one that has not been revoked, which is refused: revoking is what
   * stops a token, and a token that has stopped is the only kind whose record
   * its owner may decide they no longer need.
   *
   * The delete is conditioned on `revokedAt` being set, not merely on the row
   * having been read as revoked a moment earlier, so nothing between the two
   * can remove a token that was somehow made live again.
   */
  async remove(userId: string, id: string): Promise<'removed' | 'missing' | 'live'> {
    if (!Types.ObjectId.isValid(id)) return 'missing'
    const token = await this.tokens
      .findOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
      .exec()
    if (!token) return 'missing'
    if (!token.revokedAt) return 'live'
    const result = await this.tokens.deleteOne({ _id: token._id, revokedAt: { $ne: null } }).exec()
    return result.deletedCount === 1 ? 'removed' : 'live'
  }

  /**
   * The token behind a set of Basic credentials, or `null` for every way that
   * can fail — unknown, revoked, expired, wrong secret, or a person whose
   * account is gone. One answer, because the caller has no business telling a
   * stranger which of those it was.
   *
   * The user is loaded rather than assumed: deleting an account has to take its
   * tokens with it immediately, and a row that only *refers* to a user would
   * otherwise keep authenticating as somebody who no longer exists.
   *
   * The same is true of every check here but one: the row lookup, the expiry
   * and the user are read on every request, so a revocation is seen by the very
   * next one on every pod. Only the Argon2 comparison may be skipped, for a
   * secret that passed it within the last minute — see `secretMatches`.
   */
  async verify(tokenId: string, secret: string): Promise<PersonalTokenDocument | null> {
    const token = await this.tokens.findOne({ tokenId, revokedAt: null }).exec()
    if (!token || (token.expiresAt && token.expiresAt.getTime() <= Date.now())) {
      // Through the same decoy a missing key goes through, so that a token id
      // nobody ever minted costs exactly what a wrong secret costs. The cache
      // is not consulted on this path at all: a token that does not work has
      // nothing to remember, and asking Redis first would make a miss cheaper
      // than a wrong secret by exactly the round trip the decoy is there to
      // hide.
      await this.secrets.verifyDecoy(secret)
      return null
    }
    if (!(await this.secretMatches(token, secret))) return null

    const user = await this.users.exists({ _id: token.userId }).exec()
    if (!user) return null

    this.recordUse(token)
    return token
  }

  /**
   * Whether `secret` is the one behind `token`'s hash — from the verification
   * cache when it passed within the last minute, and by Argon2 otherwise.
   *
   * Only a match is ever remembered. A wrong secret pays the full comparison
   * every time it is tried, so the cache can make a correct guess no cheaper
   * to find; it only makes a correct credential cheaper to *keep presenting*.
   *
   * Redis failing is never a reason to refuse, and never a reason to admit:
   * a read that errors is a cache miss and goes to Argon2, and a write that
   * errors leaves the next request to do the same. The comparison is the
   * authority; the cache is a shortcut past it and nothing more.
   */
  private async secretMatches(token: PersonalTokenDocument, secret: string): Promise<boolean> {
    const key = this.verifiedKey(token.tokenId, secret)
    const cached = await this.redis.get(key).catch(() => null)
    if (cached !== null) return true

    if (!(await this.secrets.verify(token.secretHash, secret))) return false
    await this.redis.set(key, '1', 'EX', VERIFIED_TTL_SECONDS).catch(() => undefined)
    return true
  }

  /**
   * Where a verified secret is remembered: under the token id and the secret's
   * SHA-256, so Redis — its backups, its `MONITOR`, whoever else shares it —
   * never holds a secret, only something that cannot be turned back into one.
   *
   * A fast hash is enough here where Argon2 is needed for the row: the secret
   * carries 256 bits of randomness, so there is no dictionary to run SHA-256
   * against, and what Argon2 defends — a guessable human password — is not a
   * thing this key is ever made from. The id is in the key so that one token's
   * entries can be found by it, and so two tokens can never share one.
   *
   * No namespace spelled here: the client's `keyPrefix` puts it under
   * `REDIS_KEY_PREFIX`, as it does every key this process writes.
   */
  private verifiedKey(tokenId: string, secret: string): string {
    return `tokenverify:${tokenId}:${createHash('sha256').update(secret).digest('hex')}`
  }

  /**
   * Notes that `token` was used, at a minute's resolution.
   *
   * Deliberately not awaited and deliberately swallowed, for the reasons
   * `KeysService.recordUse` sets out at length: `lastUsedAt` is telemetry, and
   * telemetry must never add latency to an authenticated request, never turn
   * one into a 500, and never take the process down with an unhandled
   * rejection. "Recent enough" is the later of what the row says and what this
   * process has already sent, because the write is not awaited and the next
   * request's `findOne` can easily overtake it.
   *
   * A token an OAuth approval issued also moves its client's `lastUsedAt` on,
   * in the same minute and on the same terms. The client's registration
   * expires after 90 days unused (`OAUTH_CLIENT_TTL_SECONDS`), and an
   * assistant that signed in once and has been calling ever since is a client
   * in use: if only approvals counted, a 90-day token would outlive nothing
   * but its own client, and the sign-in after it expired would be refused as
   * an app nobody registered. Keyed by `clientId` rather than read first, so
   * it costs one write and no round trip, and a client already gone matches
   * nothing.
   */
  private recordUse(token: PersonalTokenDocument): void {
    const now = Date.now()
    const last = Math.max(token.lastUsedAt?.getTime() ?? 0, this.noted.get(token.tokenId) ?? 0)
    if (now - last < LAST_USED_RESOLUTION_MS) return

    const stamp = new Date(now)
    this.noted.set(token.tokenId, now)
    token.lastUsedAt = stamp
    void this.tokens
      .updateOne({ _id: token._id }, { $set: { lastUsedAt: stamp } })
      .exec()
      .catch(() => {})
    if (token.clientId) {
      void this.clients
        .updateOne(
          { clientId: token.clientId, lastUsedAt: { $lt: stamp } },
          { $set: { lastUsedAt: stamp } },
        )
        .exec()
        .catch(() => {})
    }
  }
}
