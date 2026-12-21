import { Inject, Injectable } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { REDIS } from '../db/redis.module'

const ABSOLUTE_TTL_SECONDS = 60 * 60 * 24 * 30

/** Exported because the session cookie's own lifetime has to match it. */
export const SESSION_IDLE_TTL_SECONDS = 60 * 60 * 24 * 7

/** How many keys each `SCAN` step asks Redis to look at. */
const SCAN_COUNT = 500

type SessionRecord = { userId: string; expiresAt: number }

/**
 * Sessions are opaque random tokens held in Redis, never anything the client
 * can forge or read. Two expiries guard different things: the Redis TTL slides
 * forward on every request, so an abandoned session dies in a week, while
 * `expiresAt` is fixed at creation and no amount of activity extends it.
 */
@Injectable()
export class SessionStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private key(token: string) {
    return `session:${token}`
  }

  async create(userId: string): Promise<string> {
    // 32 bytes from the CSPRNG: not guessable, and base64url is cookie-safe.
    const token = randomBytes(32).toString('base64url')
    const record: SessionRecord = { userId, expiresAt: Date.now() + ABSOLUTE_TTL_SECONDS * 1000 }
    await this.redis.set(this.key(token), JSON.stringify(record), 'EX', SESSION_IDLE_TTL_SECONDS)
    return token
  }

  /** The signed-in user's id, or `null` if the token is unknown or spent. */
  async resolve(token: string): Promise<string | null> {
    const raw = await this.redis.get(this.key(token))
    if (!raw) return null
    const { userId, expiresAt } = JSON.parse(raw) as SessionRecord
    if (Date.now() > expiresAt) {
      await this.destroy(token)
      return null
    }
    await this.redis.expire(this.key(token), SESSION_IDLE_TTL_SECONDS)
    return userId
  }

  async destroy(token: string): Promise<void> {
    await this.redis.del(this.key(token))
  }

  /**
   * Ends every session `userId` has, wherever it was signed in, and answers
   * how many it ended.
   *
   * Sessions are not indexed by person on purpose. This runs only when an
   * operator asks for it, and a scan of the sessions then is cheaper than an
   * index kept up to date on every sign-in and sign-out. `SCAN` rather than
   * `KEYS`, because `KEYS` blocks the server for the length of the keyspace.
   *
   * The client's `keyPrefix` is not applied to a `MATCH` pattern, and the keys
   * `SCAN` answers with carry it, so it goes on the pattern by hand and comes
   * off again before the read and the delete, as `DeliveryCacheService.purge`
   * does. A record that will not parse, or a key that expires between the scan
   * and the read, belongs to nobody we are looking for and is passed over
   * rather than allowed to stop the rest.
   */
  async destroyAllFor(userId: string): Promise<number> {
    const prefix = this.redis.options.keyPrefix ?? ''
    let ended = 0
    let cursor = '0'
    do {
      const [next, batch] = await this.redis.scan(
        cursor,
        'MATCH',
        `${prefix}${this.key('*')}`,
        'COUNT',
        SCAN_COUNT,
      )
      cursor = next
      if (batch.length === 0) continue
      const keys = batch.map((key) => key.slice(prefix.length))
      const records = await this.redis.mget(...keys)
      const theirs = keys.filter((_, i) => ownerOf(records[i]) === userId)
      if (theirs.length > 0) ended += await this.redis.del(...theirs)
    } while (cursor !== '0')
    return ended
  }
}

/** The user a stored session record names, or `null` if it names nobody. */
function ownerOf(raw: string | null): string | null {
  if (!raw) return null
  try {
    return (JSON.parse(raw) as Partial<SessionRecord>).userId ?? null
  } catch {
    return null
  }
}
