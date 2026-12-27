import {
  deepMergeWithFallbacks,
  NO_SHARED_PATHS,
  NO_WHOLE_PATHS,
  type SharedPaths,
  type WholePaths,
} from './merge'

/**
 * Which fields a locale is only borrowing from the project's default.
 *
 * The draft-side twin of the API's `_meta.fallbacks` (spec §4.9). Delivery
 * resolves a locale against the default and says what it had to fall back on,
 * but it only ever sees *published* content — while the dashboard is looking at
 * drafts, which is exactly when a translator needs to know what is still
 * missing. So the same question is answered a second time, here, over the two
 * drafts the editor already holds.
 *
 * The answer is the merge's own `fallbacks` (`merge.ts`), not a second walk
 * with rules of its own: the paths the panel lists and the problems the
 * editor attributes to the default locale come from one function, so they
 * cannot disagree about what "inherited" means — absent, never `null` or
 * `''`; arrays whole; an object present on both sides recursed into, so
 * `hero: {}` yields `hero.sub` while a wholly absent `hero` yields `hero`.
 *
 * Which is also why the shared paths go in: a field the component shares
 * across locales is not untranslated, it is somebody else's field, and a
 * "start the translation" button beside one would be an invitation to write in
 * a locale the API refuses to store it in (§5). The merge already leaves those
 * out of `fallbacks`; all this has to do is tell it which they are.
 *
 * And the whole paths, for the same reason: a plural the translation has not
 * supplied is one field to translate, not one per form the default locale
 * happens to have, and one it has supplied is translated whichever forms the
 * default locale holds beside it.
 */

export function fallbackPaths(
  base: unknown,
  override: unknown,
  shared: SharedPaths = NO_SHARED_PATHS,
  whole: WholePaths = NO_WHOLE_PATHS,
): string[] {
  return deepMergeWithFallbacks(base, override, '', shared, whole).fallbacks
}
