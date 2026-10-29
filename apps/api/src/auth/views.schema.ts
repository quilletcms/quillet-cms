import { z } from 'zod'
import { SCOPES } from '../keys/scopes'

/**
 * The public view of a user, as `UserProfile` serialises it.
 *
 * `strictObject` rather than `object`, here and in every other `views.schema`:
 * a plain zod object strips unknown keys and parses happily, so a field added
 * to `toProfile` and not to this would pass `views.e2e-spec` while the emitted
 * JSON Schema — which says `additionalProperties: false` — told every generated
 * client the field could not exist. One declaration, checked both ways.
 */
export const userViewSchema = z
  .strictObject({
    id: z.string(),
    email: z.string(),
    name: z.string(),
  })
  .meta({ description: 'A person, as they may be shown to a client.' })

/**
 * `GET /auth/me` for a person: the same user, plus how they are signed in.
 *
 * Its own component rather than `UserView` with two fields added, because
 * `UserView` is also what `register` answers — to somebody who is not signed in
 * at all, for whom there is no credential to name. It extends it so the
 * person's public shape is still declared once.
 */
export const personMeViewSchema = userViewSchema
  .extend({
    kind: z.literal('user'),
    /**
     * `session` is the dashboard's cookie; `token` is a personal access token
     * presented over HTTP basic. A client reads it to say how it is signed in,
     * and to know that the token routes will refuse it (design §4.3).
     */
    via: z.enum(['session', 'token']),
    /**
     * Whether the account has a password. False for one a GitHub or Google
     * sign-in created that has not set one yet; the Account page then offers
     * to set a password instead of asking for the current one.
     */
    hasPassword: z.boolean(),
  })
  .meta({
    description:
      'A signed-in person, which credential they arrived with, and whether the ' +
      'account has a password to change.',
  })

/** `GET /auth/me` for a `cli` API key: what that credential is, by name. */
export const keyMeViewSchema = z
  .strictObject({
    kind: z.literal('key'),
    /** The public half of the credential, and the basic-auth user name. */
    keyId: z.string(),
    name: z.string(),
    /** The project's slug — the one this key may be used against. */
    project: z.string(),
    /**
     * The environment's key, or `null` for a key bound to none. A key whose
     * environment was deleted also answers `null`: telling those apart is the
     * audit screen's job, not this route's.
     */
    env: z.string().nullable(),
    scopes: z.array(z.enum(SCOPES)),
  })
  .meta({ description: 'An API key, as the credential holding it sees itself.' })

/**
 * Whoever is asking, whichever credential they hold.
 *
 * A discriminated union on `kind`, so one route answers the CLI's "who am I?"
 * for a person and for a key alike — a generated client narrows once and has
 * every field of whichever half it got, rather than a shape of optionals where
 * `email` and `scopes` are each meaningful half the time.
 */
export const meViewSchema = z
  .discriminatedUnion('kind', [personMeViewSchema, keyMeViewSchema])
  .meta({
    description:
      'Whoever the credential belongs to: a person (`kind: "user"`), with how they ' +
      'signed in, or a `cli` API key (`kind: "key"`), with what it may reach.',
  })

/** What the sign-in page may offer, decided by the environment at boot. */
export const authOptionsViewSchema = z
  .strictObject({
    registration: z.enum(['open', 'closed']),
    github: z.boolean(),
    google: z.boolean(),
  })
  .meta({
    description:
      'Which ways in are open: whether the password sign-up form is, and which ' +
      'providers are configured. The dashboard reads it to draw the sign-in page.',
  })

export type AuthOptionsView = z.infer<typeof authOptionsViewSchema>
