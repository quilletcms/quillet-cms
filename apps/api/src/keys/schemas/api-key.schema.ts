import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { KEY_KINDS, SCOPES, type KeyKind, type Scope } from '../scopes'

/**
 * A credential a machine authenticates with: the CLI, a CI job, or a site
 * fetching published content.
 *
 * Only the hash of the secret is here. The secret itself is shown once, in the
 * response that creates the key, and never exists in the database — so a dump
 * of this collection hands an attacker nothing they can present as a key.
 */
@Schema({ collection: 'api_keys', timestamps: true })
export class ApiKey {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /**
   * The one environment this key may touch, or `null` for every environment in
   * the project. A delivery key always names one; a CLI key may. What tells the
   * two kinds apart is `kind`, never this.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  envId!: Types.ObjectId | null

  /** What a person calls it in the dashboard — "CI", "marketing site". */
  @Prop({ required: true })
  name!: string

  /** The public half of the credential, and the Basic-auth username. */
  @Prop({ required: true, unique: true })
  keyId!: string

  @Prop({ required: true })
  secretHash!: string

  // `type: String` spelled out: `KeyKind` is a union, and the decorator
  // metadata TypeScript emits for a union is `Object`, which Mongoose cannot
  // map. Same for `scopes` below.
  @Prop({ type: String, required: true, enum: KEY_KINDS })
  kind!: KeyKind

  // `enum` on an array validates each element, so a scope that no release ever
  // defined cannot be written even by something that bypasses the controller.
  @Prop({ type: [String], required: true, enum: SCOPES })
  scopes!: Scope[]

  @Prop({ type: Date, default: null })
  expiresAt!: Date | null

  /** Telemetry, written best-effort on every authenticated request. */
  @Prop({ type: Date, default: null })
  lastUsedAt!: Date | null

  /**
   * Set instead of deleting the row: a revoked key is evidence — the name and
   * `lastUsedAt` are what an owner reads when working out what a leaked key
   * touched — and a deleted one would leave its `keyId` free to be minted
   * again by chance. Deleting is a second, separate step an owner takes only
   * once this is set (`KeysService.remove`), when the record has served.
   */
  @Prop({ type: Date, default: null })
  revokedAt!: Date | null

  /**
   * The project access group a delivery key belongs to, or `null` for none —
   * which reads public content only. By id, so renaming the group moves
   * nothing here. Absent on a row written before access groups existed, which
   * Mongoose reads as this default.
   *
   * Changing it changes nothing else about the key: the `keyId` and the
   * secret stay, so a site keeps its credential when its reach is changed.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  groupId!: Types.ObjectId | null

  /** When `groupId` last changed after minting, and who changed it (`actorRef`). */
  @Prop({ type: Date, default: null })
  groupChangedAt!: Date | null

  @Prop({ type: String, default: null })
  groupChangedBy!: string | null

  /** Added by `timestamps: true`; declared so callers can see it exists. */
  createdAt!: Date
}

export type ApiKeyDocument = HydratedDocument<ApiKey>
export const ApiKeySchema = SchemaFactory.createForClass(ApiKey)

// The listing index. `projectId` alone is not declared separately: it is this
// index's prefix, so a standalone one would be a second copy of the same
// structure for Mongo to keep in step on every write.
ApiKeySchema.index({ projectId: 1, revokedAt: 1 })
