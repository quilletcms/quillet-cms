import { Injectable } from '@nestjs/common'
import * as argon2 from 'argon2'
import { randomBytes } from 'node:crypto'
import { ConfigService } from '../config/config.module'
import { Semaphore } from './semaphore'

const HASH_OPTIONS: argon2.HashOptions = { type: argon2.argon2id }

/**
 * How many bytes of randomness the secret half of a credential carries — the
 * same as a session token, and far past anything that could be guessed.
 */
const SECRET_BYTES = 32

/**
 * The secret half of a credential, whichever kind of credential it is.
 *
 * The `qs_` prefix is for people and for secret scanners: a string in a log or
 * a commit is recognisably ours, and recognisably the half that matters. One
 * function for API keys and personal access tokens both, so the half that must
 * never be weakened cannot be weakened in one collection and not the other.
 */
export function newSecret(): string {
  return 'qs_' + randomBytes(SECRET_BYTES).toString('base64url')
}

/**
 * How a credential's secret is hashed here, and how much of that hashing may be
 * happening at once.
 *
 * One object rather than one per collection, because two credentials verified
 * against different parameters are two different security postures nobody
 * chose, and two semaphores would each admit the whole bound — eight Argon2
 * hashes in libuv's four-thread pool, which is the number this was written to
 * prevent. API keys and personal access tokens are both a public id and a
 * secret, both reachable by a stranger, and both therefore share this.
 *
 * The decoy is shared for the same reason: it exists so that an id that does
 * not exist costs what a wrong secret costs, and whether the miss was against
 * `api_keys` or `personal_tokens` is exactly the thing a timing difference
 * would give away.
 */
@Injectable()
export class SecretHasher {
  /**
   * A hash to verify against when no such row exists, so a miss costs the same
   * as a wrong secret. Without it the response time alone says which ids are
   * real, which is the first half of the credential handed out in the clear.
   * Computed once, lazily, over a value nobody can ever present.
   */
  private decoy: Promise<string> | null = null

  /**
   * How many secrets may be hashing at once.
   *
   * Argon2 is expensive on purpose, and verification is reachable by anyone who
   * can reach a credential-authenticated route. The budget in front of those
   * routes bounds how *often* a stranger may ask; this bounds how much of the
   * asking can be happening at one moment, so a burst that fits inside the
   * budget still cannot put an unbounded number of hashes into libuv's pool and
   * leave every file read and image transform queued behind them.
   *
   * It queues rather than refusing: the callers are already behind a request
   * budget, so the queue is bounded by it, and refusing would turn a burst into
   * errors for requests that would have been served a few milliseconds later.
   */
  private readonly hashing: Semaphore

  constructor(config: ConfigService) {
    this.hashing = new Semaphore(config.get().keyVerifyConcurrency)
  }

  /**
   * The hash to store for a freshly minted secret.
   *
   * Outside the semaphore, deliberately: minting is behind an authenticated,
   * authorised route that a stranger cannot reach, so it is not the work the
   * bound exists to queue — and putting it in the queue would let a burst of
   * failed verifications slow down the one request that has to answer with a
   * secret it can never show again.
   */
  hash(secret: string): Promise<string> {
    return argon2.hash(secret, HASH_OPTIONS)
  }

  /**
   * Whether `secret` is the one behind `hash`. Never throws: a malformed hash
   * in the database is a failed verification, not a 500 on an endpoint anyone
   * can reach.
   */
  async verify(hash: string, secret: string): Promise<boolean> {
    return this.hashing.run(() => argon2.verify(hash, secret)).catch(() => false)
  }

  /**
   * Burns what a real verification would have cost, for a credential id that
   * does not exist.
   *
   * Through the same gate as a real verification, and it has to be: a decoy
   * that skipped the queue would come back sooner than a genuine miss under
   * load, and the whole reason the decoy exists is that the two must be
   * indistinguishable by how long they took.
   */
  async verifyDecoy(secret: string): Promise<void> {
    await this.verify(await this.decoyHash(), secret)
  }

  private decoyHash(): Promise<string> {
    this.decoy ??= argon2.hash(randomBytes(32).toString('hex'), HASH_OPTIONS)
    return this.decoy
  }
}
