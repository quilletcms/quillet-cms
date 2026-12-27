/**
 * The cardinal plural forms a locale's text needs.
 *
 * Copied from `apps/api/src/locales/plural-categories.ts` deliberately rather
 * than imported: the dashboard cannot import from the API workspace. Both read
 * the CLDR data of the runtime they run in (`Intl.PluralRules`), so a browser
 * whose data is older or newer than the server's Node can answer differently
 * for a locale whose rules changed. Where they drift the API is right: it is the
 * one that refuses the save, and this one only decides which boxes to draw.
 */

/** One of CLDR's cardinal plural categories. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

/** Every category, in CLDR's own order, which is the order every answer is in. */
export const PLURAL_CATEGORIES: readonly PluralCategory[] = [
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
]

/**
 * The forms a locale's text needs, in CLDR order: `en-US` has `one` and
 * `other`, `uk-UA` adds `few` and `many`, `ja-JP` has only `other`.
 *
 * A tag the runtime has no rules for is answered with `other` alone, the one
 * form every language has, rather than with the browser's own default locale.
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

/**
 * What a plural whose forms are not its locale's is told: the sentence of
 * `apps/api/src/schemas/widget-rules.ts`, so the box says before the save what
 * the save would answer.
 */
export const pluralFormsDiffer = (locale: string, forms: readonly string[]): string =>
  `Give exactly these forms for ${locale}: ${forms.join(', ')}.`

/** What a plural form that is empty, or is not text, is told. */
export const PLURAL_FORM_IS_TEXT = 'Write this form as text.'

/**
 * The numbers a form is shown with, tried in this order.
 *
 * Small counts first, so each form is labelled with the number a translator
 * thinks of for it — `few · 2` and `many · 5` in Ukrainian, rather than
 * `many · 0`. `0` comes after `5` for that reason. `1.5` reaches the form
 * fractions take (`other` in Ukrainian), and `1000000` is the only one that
 * reaches `many` in French, Spanish, Italian and Portuguese.
 */
const EXAMPLES = [1, 2, 3, 5, 0, 11, 21, 100, 1.5, 1000000] as const

/**
 * The first example number the locale's rules put in `form`, or `null` where
 * none of them does — and for a tag the runtime has no rules for, whose
 * numbers would be the runtime's default locale's, as `pluralCategories` says.
 */
export function exampleFor(locale: string, form: PluralCategory): number | null {
  let rules: Intl.PluralRules
  try {
    if (Intl.PluralRules.supportedLocalesOf(locale).length === 0) return null
    rules = new Intl.PluralRules(locale)
  } catch {
    return null
  }
  return EXAMPLES.find((count) => rules.select(count) === form) ?? null
}
