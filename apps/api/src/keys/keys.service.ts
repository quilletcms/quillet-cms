import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import * as argon2 from 'argon2'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { FieldValidationException } from '../common/errors/field-error'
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

  constructor(@InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>) {}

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
          { scopes: `A delivery key may only have the ${DELIVERY_SCOPES.join(', ')} scope.` },
          COULD_NOT_CREATE,
        )
      }
    } else if (input.envId) {
      // A CLI key is the person's hands, and a person works across every
      // environment in the project. Binding one to a single environment would
      // be a permission model nobody asked for, so it is refused rather than
      // silently ignored.
      throw new FieldValidationException(
        { env: 'A CLI key works across every environment and cannot be bound to one.' },
        COULD_NOT_CREATE,
      )
    }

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
      await argon2.verify(await this.decoyHash(), secret).catch(() => false)
      return null
    }
    if (!(await argon2.verify(key.secretHash, secret).catch(() => false))) return null

    // Deliberately not awaited, and deliberately swallowed. `lastUsedAt` is
    // telemetry: a slow or unavailable write must never add latency to an
    // authenticated request, and must never turn one into a 500. An unhandled
    // rejection here would take the process down with it, hence the `catch`.
    void this.keys
      .updateOne({ _id: key._id }, { $set: { lastUsedAt: new Date() } })
      .exec()
      .catch(() => {})

    return key
  }

  /**
   * Revokes a key. `false` means the project has no such key.
   *
   * Idempotent: revoking twice succeeds and leaves the original moment intact,
   * because the interesting fact is when the key stopped working, not when
   * somebody last clicked the button.
   */
  async revoke(projectId: string, keyId: string): Promise<boolean> {
    const key = await this.keys
      .findOne({ projectId: new Types.ObjectId(projectId), keyId })
      .exec()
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
