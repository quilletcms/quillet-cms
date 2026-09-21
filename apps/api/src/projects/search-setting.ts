import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'

/**
 * Whether a project's published content may be searched (spec §5.6).
 *
 * `settings.search.enabled`, **default true**: an absent `search` key and an
 * absent `enabled` both read as true, so every project that exists today has
 * search on and nobody has to go and turn it on.
 *
 * A reserved key inside the otherwise opaque `settings` bag rather than a
 * modelled column, because the toggle is one boolean a dashboard checkbox owns
 * and `settings` is already carried on every `ProjectView` and already loaded
 * by `ProjectRoleGuard` and by `DeliveryKeyGuard` — so a delivery read costs no
 * extra query to decide whether search exists. The cost is that the API now
 * reads a key out of a bag it documents as opaque, which is why the write side
 * validates it (`searchSettingSchema`) and the route's OpenAPI description says
 * so.
 *
 * Forgiving on the way out and strict on the way in: anything that is not
 * exactly `false` reads as on, so a `settings` written before this key existed
 * — or by a client that put something else there — leaves search working.
 */
export function searchEnabled(project: { settings?: Record<string, unknown> | null }): boolean {
  const settings = project.settings
  if (!settings || typeof settings !== 'object') return true
  const search = (settings as Record<string, unknown>).search
  if (!search || typeof search !== 'object' || Array.isArray(search)) return true
  return (search as Record<string, unknown>).enabled !== false
}

/**
 * The one key this API reserves inside the otherwise opaque `settings` bag.
 *
 * `strictObject`, so `{ enabled: true, extra: 1 }` is refused rather than
 * quietly stored: a key the API reads is a key whose shape it owns, and a
 * second field inside it would be a setting nothing implements.
 */
export const searchSettingSchema = z.strictObject({
  enabled: z.boolean('Choose yes or no.'),
})

/**
 * Refuses a malformed `settings.search`, on the dotted path.
 *
 * Everything else in `settings` stays opaque — the container's shape and its
 * 64 KB ceiling and nothing more. This is the one exception, and it is written
 * down here, in the spec and in the route's OpenAPI description, because an
 * API that reads a key out of a bag it documents as opaque owes an explanation
 * for it.
 *
 * The path is `settings.search.enabled` rather than `settings`, which is the
 * rulings' rule for a nested field: the message goes on the input a form would
 * have to fix.
 */
export function assertSearchSetting(
  settings: Record<string, unknown> | undefined,
  message: string,
): void {
  const search = settings?.search
  if (search === undefined) return
  const parsed = searchSettingSchema.safeParse(search)
  if (parsed.success) return
  const fields: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const path = issue.path.length > 0 ? `.${issue.path.join('.')}` : ''
    fields[`settings.search${path}`] = issue.message
  }
  throw new FieldValidationException(fields, message)
}
