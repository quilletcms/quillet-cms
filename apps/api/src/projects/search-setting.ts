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
