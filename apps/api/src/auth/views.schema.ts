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
