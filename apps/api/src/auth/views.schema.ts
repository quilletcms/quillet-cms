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
