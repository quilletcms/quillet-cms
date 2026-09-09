/**
 * How many attempts one address gets against a single auth endpoint before it
 * is turned away. Generous enough that a person fumbling their password never
 * meets it, small enough that credential stuffing is not worth attempting.
 */
export const AUTH_RATE_LIMIT = 10

/** The window those attempts are counted in. */
export const AUTH_RATE_LIMIT_WINDOW_MS = 60_000
