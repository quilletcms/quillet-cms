import { deepMergeWithFallbacks } from './merge'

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
 */

export function fallbackPaths(base: unknown, override: unknown): string[] {
  return deepMergeWithFallbacks(base, override).fallbacks
}
