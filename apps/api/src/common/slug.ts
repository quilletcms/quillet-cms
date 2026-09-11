/**
 * Lowercase letters, digits and hyphens, starting with a letter or a digit.
 *
 * One grammar with four users — a project slug, an environment key, a tag and
 * a schema name — because all four become a path segment somewhere: in a
 * delivery URL, in a cache key, in the CLI's working copy. Written five times
 * (twice as a string in the OpenAPI parameters) it drifted into five rules
 * nobody could compare; here the regular expression is the rule and the
 * document is derived from it.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/**
 * The same grammar as OpenAPI writes it.
 *
 * `RegExp.source` drops the slashes and keeps the anchors, which is exactly
 * what a JSON Schema `pattern` wants — so the document cannot say something the
 * API does not enforce.
 */
export const SLUG_PATTERN_SOURCE = SLUG_PATTERN.source

/** What a value the grammar rejects is told, wherever it is rejected. */
export const BAD_SLUG =
  'Use lowercase letters, numbers and hyphens, starting with a letter or number.'
