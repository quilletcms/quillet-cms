import { z } from 'zod'

/**
 * The public view of a user, as `UserProfile` serialises it.
 *
 * Beside `auth.service.ts`'s `toProfile` rather than derived from it: this is
 * the shape a client may rely on, and `openapi.spec` checks a real response
 * against it — so a field added to `toProfile` without being added here fails
 * the suite rather than reaching the SDK undocumented.
 */
export const userViewSchema = z
  .object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
  })
  .meta({ description: 'A person, as they may be shown to a client.' })
