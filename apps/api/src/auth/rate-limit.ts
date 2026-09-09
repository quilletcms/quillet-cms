/**
 * How many attempts one address gets against a single auth endpoint before it
 * is turned away. Generous enough that a person fumbling their password never
 * meets it, small enough that credential stuffing is not worth attempting.
 *
 * These are the defaults `AUTH_RATE_LIMIT` and `AUTH_RATE_LIMIT_WINDOW_MS` fall
 * back to; the guard reads the configured values, never these directly, so an
 * operator can tighten the limit without a deploy and a test suite can raise it
 * without weakening what ships.
 */
export const AUTH_RATE_LIMIT_DEFAULT = 10

/** The window those attempts are counted in. */
export const AUTH_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000
