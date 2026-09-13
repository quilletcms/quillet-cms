import { z } from 'zod'
import { BAD_SLUG, SLUG_PATTERN } from '../common/slug'

/**
 * Keys the delivery API has taken for itself.
 *
 * `assets` would put `GET /d/v1/acme/assets/list` in two controllers at once:
 * the delivery controller is `d/v1/:project/:env/…` and the public bytes route
 * is `d/v1/:project/assets/:id` (§3.4). Registration order decides which of
 * them Express hands it to, and an environment nobody can read is a worse
 * answer than a key nobody can create.
 */
export const RESERVED_ENVIRONMENT_KEYS: readonly string[] = ['assets']

export const reservedEnvironmentKey = (key: string): string => `"${key}" is reserved.`

/**
 * What an environment's key may be, wherever one is written.
 *
 * Here rather than beside either route that accepts one, because there are now
 * two: `POST /environments` adds one to a project that exists, and
 * `POST /projects` names the ones a project is born with. A key refused by one
 * and taken by the other would be a project whose own environments could not
 * have been added to it afterwards.
 */
export const environmentKey = z
  .string('Enter a key.')
  .trim()
  .toLowerCase()
  .min(2, 'Use at least 2 characters.')
  .max(64, 'Use at most 64 characters.')
  .regex(SLUG_PATTERN, BAD_SLUG)
  // After the lower-casing, so `Assets` is refused too. `superRefine` rather
  // than `refine`: zod 4 takes a message, not a function of the value, and a
  // `refine` whose message could not name the key would fall back to the
  // schema's own error — `Enter a key.` for a key that was very much entered.
  .superRefine((key, ctx) => {
    if (RESERVED_ENVIRONMENT_KEYS.includes(key)) {
      ctx.addIssue({ code: 'custom', message: reservedEnvironmentKey(key) })
    }
  })

/** What an environment is called on screen. */
export const environmentName = z
  .string('Enter a name.')
  .trim()
  .min(1, 'Enter a name.')
  .max(200, 'Use at most 200 characters.')

/**
 * The name an environment gets when whoever created it did not write one.
 *
 * The key with its first letter capitalised, and nothing cleverer: `staging`
 * becomes `Staging`, `pre-prod` becomes `Pre-prod`. A table of conventional
 * long names would be a second thing to maintain and would still be wrong for
 * the first key nobody thought of. `POST /environments` asks for a name
 * outright, so this is only ever reached from the project form, where the
 * name is the optional half of a row.
 */
export function environmentNameFor(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1)
}
