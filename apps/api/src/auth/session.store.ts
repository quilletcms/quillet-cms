import { Inject, Injectable } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { REDIS } from '../db/redis.module'

/** The cookie the dashboard's session token travels in. */
export const SESSION_COOKIE = 'quillet_session'

const ABSOLUTE_TTL_SECONDS = 60 * 60 * 24 * 30
const IDLE_TTL_SECONDS = 60 * 60 * 24 * 7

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
    return `q:session:${token}`
  }

  async create(userId: string): Promise<string> {
    // 32 bytes from the CSPRNG: not guessable, and base64url is cookie-safe.
    const token = randomBytes(32).toString('base64url')
    const record: SessionRecord = { userId, expiresAt: Date.now() + ABSOLUTE_TTL_SECONDS * 1000 }
    await this.redis.set(this.key(token), JSON.stringify(record), 'EX', IDLE_TTL_SECONDS)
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
    await this.redis.expire(this.key(token), IDLE_TTL_SECONDS)
    return userId
  }

  async destroy(token: string): Promise<void> {
    await this.redis.del(this.key(token))
  }
}
