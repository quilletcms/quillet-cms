import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import * as argon2 from 'argon2'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { ConfigService } from '../config/config.module'
import { FieldValidationException } from '../common/errors/field-error'
import { Semaphore } from '../common/semaphore'
import { ApiKey, type ApiKeyDocument } from './schemas/api-key.schema'
import { DELIVERY_SCOPES, type KeyKind, type Scope } from './scopes'

const HASH_OPTIONS: argon2.HashOptions = { type: argon2.argon2id }

const COULD_NOT_CREATE = 'Could not create the API key.'

/**
 * The `qk_`/`qs_` prefixes are for people and for secret scanners: a string in
 * a log or a commit is recognisably ours, and recognisably the half that
 * matters. 12 bytes is plenty for a public identifier; the secret gets 32,
 * the same as a session token.
 */
const KEY_ID_BYTES = 12
const SECRET_BYTES = 32

/**
 * How stale `lastUsedAt` is allowed to get before it is written again.
 *
 * It used to be written on every authenticated request, which on the delivery
 * API is a database write per read — on the busiest surface there is, for a
 * field nobody reads more precisely than "today". A minute's resolution answers
 * every question anyone actually asks of it ("is this key still in use?",
 * "which of these can we revoke?") and turns a burst of a thousand reads into
 * one write.
 *
 * The comparison is against the value already loaded, so it costs nothing: the
 * row had to be fetched to verify the secret against it either way.
 */
const LAST_USED_RESOLUTION_MS = 60_000

/** What the controller has already shaped and checked before minting. */
export type MintInput = {
  name: string
  kind: KeyKind
  scopes: Scope[]
  /** Resolved from the request's environment key; `null` when none was given. */
  envId: Types.ObjectId | null
  expiresAt: Date | null
}

@Injectable()
export class KeysService {
  /**
   * A hash to verify against when no such key exists, so a miss costs the same
   * as a wrong secret. Without it the response time alone says which key ids
   * are real, which is the first half of the credential handed out in the
   * clear. Computed once, lazily, over a value nobody can ever present.
   */
  private decoy: Promise<string> | null = null

  /**
   * How many secrets may be hashing at once.
   *
   * Argon2 is expensive on purpose, and `verify` is reachable by anyone who can
   * reach a key-authenticated route. The budget in front of those routes bounds
   * how *often* a stranger may ask; this bounds how much of the asking can be
   * happening at one moment, so a burst that fits inside the budget still
   * cannot put an unbounded number of hashes into libuv's pool and leave every
   * file read and image transform queued behind them.
   *
   * It queues rather than refusing: the callers are already behind a request
   * budget, so the queue is bounded by it, and refusing would turn a burst into
   * errors for requests that would have been served a few milliseconds later.
   */
  private readonly hashing: Semaphore

  /** When this process last wrote `lastUsedAt` for a key. See `recordUse`. */
  private readonly noted = new Map<string, number>()

  constructor(
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    config: ConfigService,
  ) {
    this.hashing = new Semaphore(config.get().keyVerifyConcurrency)
  }

  /**
   * Mints a key and returns its one and only secret alongside the row.
   *
   * The `kind`/`env`/`scopes` rules live here rather than in the controller
   * because they are what a key *is*, not how a request happened to spell it:
   * anything that mints a key — a later CLI bootstrap, a seeding script — gets
   * the same refusals.
   */
  async mint(
    projectId: string,
    input: MintInput,
  ): Promise<{ key: ApiKeyDocument; secret: string }> {
    if (input.kind === 'delivery') {
      if (!input.envId) {
        throw new FieldValidationException(
          { env: 'A delivery key must be bound to an environment.' },
          COULD_NOT_CREATE,
        )
      }
      const extra = input.scopes.filter((scope) => !DELIVERY_SCOPES.includes(scope))
      if (extra.length > 0) {
        throw new FieldValidationException(
          { scopes: `A delivery key may only have the ${DELIVERY_SCOPES.join(' and ')} scopes.` },
          COULD_NOT_CREATE,
        )
      }
    }
    // A CLI key may be bound to one environment — a CI job that deploys `main`
    // has no business writing to `staging` — or to none, which is every
    // environment in the project. Either is a real permission model; the
    // controller has already turned the environment's key into an id.

    const keyId = 'qk_' + randomBytes(KEY_ID_BYTES).toString('base64url')
    const secret = 'qs_' + randomBytes(SECRET_BYTES).toString('base64url')
    const key = await this.keys.create({
      projectId: new Types.ObjectId(projectId),
      envId: input.envId,
      name: input.name,
      kind: input.kind,
      scopes: input.scopes,
      expiresAt: input.expiresAt,
      keyId,
      secretHash: await argon2.hash(secret, HASH_OPTIONS),
    })
    return { key, secret }
  }

  /** Every key ever minted for the project, revoked ones included, oldest first. */
  async list(projectId: string): Promise<ApiKeyDocument[]> {
    return this.keys
      .find({ projectId: new Types.ObjectId(projectId) })
      .sort({ createdAt: 1 })
      .exec()
  }

  /**
   * The key behind a set of Basic credentials, or `null` for every way that can
   * fail — unknown, revoked, expired, wrong secret. One answer, because the
   * caller has no business telling a stranger which of those it was.
   */
  async verify(keyId: string, secret: string): Promise<ApiKeyDocument | null> {
    const key = await this.keys.findOne({ keyId, revokedAt: null }).exec()
    if (!key || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) {
      // Through the same gate as a real verification, and it has to be: a decoy
      // that skipped the queue would come back sooner than a genuine miss under
      // load, and the whole reason the decoy exists is that the two must be
      // indistinguishable by how long they took.
      const decoy = await this.decoyHash()
      await this.hashing.run(() => argon2.verify(decoy, secret)).catch(() => false)
      return null
    }
    const ok = await this.hashing
      .run(() => argon2.verify(key.secretHash, secret))
      .catch(() => false)
    if (!ok) return null

    this.recordUse(key)
    return key
  }

  /**
   * Notes that `key` was used, at a minute's resolution.
   *
   * Deliberately not awaited, and deliberately swallowed. `lastUsedAt` is
   * telemetry: a slow or unavailable write must never add latency to an
   * authenticated request, and must never turn one into a 500. An unhandled
   * rejection here would take the process down with it, hence the `catch`.
   *
   * Skipped entirely when the value is already recent enough, which is what
   * keeps a busy delivery key from costing one write per read.
   *
   * "Recent enough" is the later of what the row says and what this process has
   * already sent, and it needs both. The row alone is not enough because the
   * write is not awaited: the next request's `findOne` can easily overtake it
   * and read the old value, so a burst would write two or three times before
   * one of them landed. What this process last sent closes that, and is the
   * honest unit anyway — two replicas each writing once a window, rather than
   * once between them, is the right trade for a field whose whole purpose is to
   * be approximately right.
   *
   * The map holds one timestamp per key that has successfully authenticated, so
   * it is bounded by the number of keys that actually exist — a caller cannot
   * grow it by guessing, because a failed verification never reaches here.
   */
  private recordUse(key: ApiKeyDocument): void {
    const now = Date.now()
    const last = Math.max(key.lastUsedAt?.getTime() ?? 0, this.noted.get(key.keyId) ?? 0)
    if (now - last < LAST_USED_RESOLUTION_MS) return

    const stamp = new Date(now)
    this.noted.set(key.keyId, now)
    key.lastUsedAt = stamp
    void this.keys
      .updateOne({ _id: key._id }, { $set: { lastUsedAt: stamp } })
      .exec()
      .catch(() => {})
  }

  /**
   * Revokes a key. `false` means the project has no such key.
   *
   * Idempotent: revoking twice succeeds and leaves the original moment intact,
   * because the interesting fact is when the key stopped working, not when
   * somebody last clicked the button.
   */
  async revoke(projectId: string, keyId: string): Promise<boolean> {
    const key = await this.keys.findOne({ projectId: new Types.ObjectId(projectId), keyId }).exec()
    if (!key) return false
    if (!key.revokedAt) {
      await this.keys
        .updateOne({ _id: key._id, revokedAt: null }, { $set: { revokedAt: new Date() } })
        .exec()
    }
    return true
  }

  private decoyHash(): Promise<string> {
    this.decoy ??= argon2.hash(randomBytes(32).toString('hex'), HASH_OPTIONS)
    return this.decoy
  }
}
