import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/**
 * A credential a *person* authenticates with from a terminal.
 *
 * Its own collection rather than a third `kind` on `api_keys` (design §3): a
 * key belongs to a project and carries scopes, a token belongs to a person and
 * carries their memberships, and every index and query on `api_keys` is by
 * `projectId` — a row with none would be a row every one of those queries has
 * to remember to exclude.
 *
 * Only the hash of the secret is here, as with a key. The secret itself is
 * shown once, in the response that mints the token, and never exists in the
 * database.
 */
@Schema({ collection: 'personal_tokens', timestamps: true })
export class PersonalToken {
  /** Whose token this is. It authenticates as that person, and as nobody else. */
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  userId!: Types.ObjectId

  /** What the person calls it — "laptop", "CI for docs-site". */
  @Prop({ required: true })
  name!: string

  /**
   * The public half of the credential, and the basic-auth user name.
   *
   * The `qt_` prefix is what tells a token from a key (`qk_`) in a Basic header
   * before any lookup, so one guard can route to the right collection without
   * trying both — one lookup, and no second Argon2 verification on a miss.
   */
  @Prop({ required: true, unique: true })
  tokenId!: string

  /**
   * The application the token was minted for, when it was minted for one —
   * an AI assistant reaching the API through an MCP server — and `null` for a
   * token minted for a terminal. One of `TOKEN_APPS`; a closed set on the
   * wire, but a string here so an app added later needs no migration.
   *
   * What the dashboard lists under Connected apps apart from Tokens: the same
   * credential, told apart by what it was minted for rather than by its name,
   * which a person may call anything.
   */
  @Prop({ type: String, default: null })
  app!: string | null

  @Prop({ required: true })
  secretHash!: string

  @Prop({ type: Date, default: null })
  expiresAt!: Date | null

  /** Telemetry, written best-effort on every authenticated request. */
  @Prop({ type: Date, default: null })
  lastUsedAt!: Date | null

  /**
   * Set instead of deleting the row, as a revoked key is: a revoked token is
   * evidence — the name and `lastUsedAt` are what somebody reads when working
   * out what a leaked token touched — and a deleted one would leave its
   * `tokenId` free to be minted again by chance.
   */
  @Prop({ type: Date, default: null })
  revokedAt!: Date | null

  /** Added by `timestamps: true`; declared so callers can see it exists. */
  createdAt!: Date
}

export type PersonalTokenDocument = HydratedDocument<PersonalToken>
export const PersonalTokenSchema = SchemaFactory.createForClass(PersonalToken)

// The listing index: one person's tokens, newest first, which is the only
// query this collection answers other than the `tokenId` lookup the unique
// index above already serves.
PersonalTokenSchema.index({ userId: 1, createdAt: -1 })
