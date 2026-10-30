import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import type { HydratedDocument } from 'mongoose'

/**
 * How long a registered client may sit unused before it is dropped: 90 days.
 *
 * Registration is public and free (design §5.2) — any caller can make as many
 * clients as the auth rate limit lets it — so rows must not accumulate. A
 * client in use moves its own expiry on — at every approval, every code
 * exchange, and every minute in which a token issued to it is presented — and
 * one nobody uses is gone a season later, and its next sign-in simply
 * registers again, which is what an MCP client does anyway on a `client_id` it
 * is told is unknown.
 */
export const OAUTH_CLIENT_TTL_SECONDS = 90 * 86_400

/**
 * An OAuth client an MCP assistant registered with this installation (RFC 7591).
 *
 * Every one is a *public* client: there is no secret here, because an
 * assistant running on somebody's laptop or in somebody else's cloud has
 * nowhere to keep one, and PKCE is what proves the token request came from the
 * client that started the flow. What is worth storing is what the authorize
 * step checks — the redirect URIs, matched exactly — and the name the approval
 * page shows.
 *
 * Not a credential and not owned by anybody: a client is the *app*, and which
 * person it may act for is decided by the approval that mints a personal token
 * for it. That token names this `clientId`, not the other way round.
 */
@Schema({ collection: 'oauth_clients', timestamps: { createdAt: true, updatedAt: false } })
export class OAuthClient {
  /**
   * The public identifier the client presents. `qc_` like a key's `qk_` and a
   * token's `qt_`, so one seen in a log says what it is.
   */
  @Prop({ required: true, unique: true })
  clientId!: string

  /**
   * What the client calls itself, control characters already stripped and at
   * most 64 characters. Attacker-chosen all the same: shown as text on the
   * approval page and on Connected apps, never as markup.
   */
  @Prop({ required: true })
  name!: string

  /** Where a code may be delivered, each one validated by `redirectUriProblem`. */
  @Prop({ type: [String], required: true })
  redirectUris!: string[]

  /** Added by `timestamps`; declared so callers can see it exists. */
  createdAt!: Date

  /**
   * The last time this client was used — approved, its code exchanged, or a
   * token issued to it presented — at a minute's resolution, and what the TTL
   * index counts from. Set to `createdAt` at registration rather than left
   * null, because a row the TTL monitor cannot read a date from is a row it
   * never deletes.
   */
  @Prop({ type: Date, required: true })
  lastUsedAt!: Date
}

export type OAuthClientDocument = HydratedDocument<OAuthClient>
export const OAuthClientSchema = SchemaFactory.createForClass(OAuthClient)

// Mongo's TTL monitor deletes a client once it has gone unused for the window.
// On `lastUsedAt` rather than `createdAt` so a client in daily use is never
// dropped from under the people who approved it.
OAuthClientSchema.index({ lastUsedAt: 1 }, { expireAfterSeconds: OAUTH_CLIENT_TTL_SECONDS })
