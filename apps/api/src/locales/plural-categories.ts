/** One of CLDR's cardinal plural categories. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

/**
 * Every category, in CLDR's own order.
 *
 * The order every answer is given in, whatever order the runtime reports
 * them: a refusal names the forms a translator has to write, and the same
 * locale has to be told the same list in the same order on every server.
 */
export const PLURAL_CATEGORIES: readonly PluralCategory[] = [
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
]

/**
 * The cardinal plural forms a locale's text needs, in CLDR order.
 *
 * Read off the runtime's CLDR data (`Intl.PluralRules`): `en-US` has `one`
 * and `other`, `uk-UA` adds `few` and `many`, `ja-JP` has only `other`.
 *
 * A tag the runtime has no rules for is answered with `other` alone, the one
 * form every language has. `Intl.PluralRules` would otherwise fall back to the
 * host's own default locale, and what a stored plural must hold would then
 * depend on which machine read it.
 */
export function pluralCategories(locale: string): PluralCategory[] {
  let found: readonly string[]
  try {
    if (Intl.PluralRules.supportedLocalesOf(locale).length === 0) return ['other']
    found = new Intl.PluralRules(locale).resolvedOptions().pluralCategories
  } catch {
    // Not a well-formed tag at all.
    return ['other']
  }
  return PLURAL_CATEGORIES.filter((category) => found.includes(category))
}
