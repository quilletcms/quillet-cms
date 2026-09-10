/**
 * Which fields a locale is only borrowing from the project's default.
 *
 * The draft-side twin of the API's `_meta.fallbacks` (spec §4.9). Delivery
 * resolves a locale against the default and says what it had to fall back on,
 * but it only ever sees *published* content — while the dashboard is looking at
 * drafts, which is exactly when a translator needs to know what is still
 * missing. So the same question is answered a second time, here, over the two
 * drafts the editor already holds.
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The dotted paths that are present in `base` and absent from `override`.
 *
 * Absent, not empty: `null` and `''` are values somebody chose, and a
 * translation that deliberately blanks a field is not inheriting it. `hasOwn`
 * is what draws that line, and it is the same line the API's resolver draws.
 *
 * Arrays are compared whole. A list in the default locale and a shorter list in
 * the translation is not "three items inherited" — the resolver takes one array
 * or the other, so a missing array is one path and never its elements.
 *
 * An object present in both is recursed into, which is the deliberate
 * difference from a merge: `hero: {}` in the translation yields `hero.sub`,
 * while a wholly absent `hero` yields `hero`. The panel then lists exactly what
 * a reader would be served from the default locale.
 */
export function fallbackPaths(base: unknown, override: unknown, path = ''): string[] {
  if (!isObject(base) || !isObject(override)) return []

  const paths: string[] = []
  for (const key of Object.keys(base)) {
    const here = path ? `${path}.${key}` : key
    if (!Object.hasOwn(override, key)) {
      paths.push(here)
      continue
    }
    if (isObject(base[key]) && isObject(override[key])) {
      paths.push(...fallbackPaths(base[key], override[key], here))
    }
  }
  return paths
}
