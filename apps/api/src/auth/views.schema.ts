import { z } from 'zod'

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
 * `GET /auth/me`: the same person, plus how they are signed in.
 *
 * Its own component rather than a field on `UserView`, because `via` is a
 * property of *this request's* credential rather than of the person, and
 * `UserView` is also what `register` answers — to somebody who is not signed in
 * at all, and for whom there is no credential to name. A `via` on the shared
 * shape would therefore be optional, which every generated client would have to
 * handle as "possibly absent" on the one route that can always answer it.
 */
export const meViewSchema = userViewSchema
  .extend({
    /**
     * `session` is the dashboard's cookie; `token` is a personal access token
     * presented over HTTP basic. A client reads it to say how it is signed in,
     * and to know that the token routes will refuse it (design §4.3).
     */
    via: z.enum(['session', 'token']),
  })
  .meta({ description: 'The signed-in person, and which credential they arrived with.' })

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
