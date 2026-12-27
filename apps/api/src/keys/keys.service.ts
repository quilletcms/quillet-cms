import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { GROUP_ONLY_FOR_DELIVERY, KEY_IS_REVOKED } from '../access/inputs'
import { FieldValidationException } from '../common/errors/field-error'
import { SecretHasher, newSecret } from '../common/secret-hasher'
import { ApiKey, type ApiKeyDocument } from './schemas/api-key.schema'
import { DELIVERY_SCOPES, type KeyKind, type Scope } from './scopes'

const COULD_NOT_CREATE = 'Could not create the API key.'
const COULD_NOT_MOVE = 'Could not change the key’s access group.'

/**
 * The `qk_` prefix is for people and for secret scanners: a string in a log or
 * a commit is recognisably ours, and recognisably the half that is safe to
 * name. 12 bytes is plenty for a public identifier; the secret half is
 * `newSecret`'s business.
 */
const KEY_ID_BYTES = 12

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
  /** The access group, resolved from its name; `null` for none. Delivery keys only. */
  groupId: Types.ObjectId | null
}

@Injectable()
export class KeysService {
  /** When this process last wrote `lastUsedAt` for a key. See `recordUse`. */
  private readonly noted = new Map<string, number>()

  constructor(
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    private readonly secrets: SecretHasher,
  ) {}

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
    if (input.kind !== 'delivery' && input.groupId) {
      throw new FieldValidationException({ group: GROUP_ONLY_FOR_DELIVERY }, COULD_NOT_CREATE)
    }
    // A CLI key may be bound to one environment — a CI job that deploys `main`
    // has no business writing to `staging` — or to none, which is every
    // environment in the project. Either is a real permission model; the
    // controller has already turned the environment's key into an id.

    const keyId = 'qk_' + randomBytes(KEY_ID_BYTES).toString('base64url')
    const secret = newSecret()
    const key = await this.keys.create({
      projectId: new Types.ObjectId(projectId),
      envId: input.envId,
      name: input.name,
      kind: input.kind,
      scopes: input.scopes,
      expiresAt: input.expiresAt,
      groupId: input.groupId,
      keyId,
      secretHash: await this.secrets.hash(secret),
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
      await this.secrets.verifyDecoy(secret)
      return null
    }
    if (!(await this.secrets.verify(key.secretHash, secret))) return null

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
  /**
   * Removes a revoked key's row for good. `'missing'` means the project has no
   * such key; `'live'` means it has one that has not been revoked, which is
   * refused: revoking is what stops a key, and a key that has stopped is the
   * only kind whose record an owner may decide they no longer need.
   *
   * The delete is conditioned on `revokedAt` being set, not merely on the
   * row being read as revoked a moment earlier, so nothing between the two
   * can remove a key that was somehow made live again.
   */
  async remove(projectId: string, keyId: string): Promise<'removed' | 'missing' | 'live'> {
    const key = await this.keys.findOne({ projectId: new Types.ObjectId(projectId), keyId }).exec()
    if (!key) return 'missing'
    if (!key.revokedAt) return 'live'
    const result = await this.keys.deleteOne({ _id: key._id, revokedAt: { $ne: null } }).exec()
    return result.deletedCount === 1 ? 'removed' : 'live'
  }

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

  /**
   * Moves a delivery key into `groupId`, or out of every group with `null`.
   * `null` as the answer means the project has no such key.
   *
   * Only the group and its stamp change: the `keyId` and the secret stay, so
   * a site keeps authenticating with the credential it already holds. A
   * revoked key is refused — it reads nothing, and its group is part of the
   * record of what it could read — and the write is conditioned on it still
   * not being revoked. A cli key is refused a group; moving one to `null`
   * changes nothing it did not already have. A patch that keeps the key's
   * group answers the key as it is, without restamping who moved it when.
   */
  async setGroup(
    projectId: string,
    keyId: string,
    groupId: Types.ObjectId | null,
    actor: string,
  ): Promise<ApiKeyDocument | null> {
    const key = await this.keys.findOne({ projectId: new Types.ObjectId(projectId), keyId }).exec()
    if (!key) return null
    if (key.revokedAt) {
      throw new FieldValidationException({ group: KEY_IS_REVOKED }, COULD_NOT_MOVE)
    }
    if (key.kind !== 'delivery' && groupId) {
      throw new FieldValidationException({ group: GROUP_ONLY_FOR_DELIVERY }, COULD_NOT_MOVE)
    }
    const current = key.groupId ?? null
    if (current === null ? groupId === null : groupId !== null && current.equals(groupId)) {
      return key
    }
    const updated = await this.keys
      .findOneAndUpdate(
        { _id: key._id, revokedAt: null },
        { $set: { groupId, groupChangedAt: new Date(), groupChangedBy: actor } },
        { returnDocument: 'after' },
      )
      .exec()
    if (!updated) throw new FieldValidationException({ group: KEY_IS_REVOKED }, COULD_NOT_MOVE)
    return updated
  }
}
