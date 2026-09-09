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

/**
 * How many delivery reads one *key* gets a minute.
 *
 * Two orders of magnitude above the auth limit, because the two budgets are
 * protecting against opposite things. The auth limit exists to make guessing a
 * password expensive, so it has to be small. This one exists to stop a single
 * embedded key — which is public by design, sitting in a website's bundle where
 * anyone can read it out — from being turned into a free proxy onto the
 * database, so it has to sit above what a busy site with a warm cache in front
 * of it actually needs.
 *
 * Per key rather than per address, for the same reason: the address of a
 * server-rendered site is one machine, and limiting that would throttle the
 * site itself rather than whoever copied its key.
 */
export const DELIVERY_RATE_LIMIT_DEFAULT = 600

/** The window those reads are counted in. */
export const DELIVERY_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000
