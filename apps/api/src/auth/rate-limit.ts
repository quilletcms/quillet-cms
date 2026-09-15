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

/**
 * How many delivery requests one *address* gets a minute before it is turned
 * away — counted before the credential is looked at, and therefore before
 * anything expensive happens.
 *
 * The budget above it counts per key, which it has to: a key is what was handed
 * out, and the address of a server-rendered site is one machine. But counting
 * per key means resolving one first, and resolving one means an Argon2
 * verification — including for a key that does not exist, which is verified
 * against a decoy so that a miss and a wrong secret cost the same. A caller
 * presenting rubbish therefore never reached the per-key budget at all, and
 * every attempt bought them a password hash on the shared CPU.
 *
 * So this one is per address, and its only job is to be reachable *before* that
 * work. Set well above what a busy site behind one address actually sends —
 * twice the per-key allowance, so a machine holding a couple of keys is nowhere
 * near it — because it is not trying to shape legitimate traffic. It is trying
 * to make an endless stream of invalid credentials stop being free.
 */
export const DELIVERY_PREAUTH_RATE_LIMIT_DEFAULT = 1_200

/** The window those attempts are counted in. */
export const DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000

/**
 * How many key verifications may be hashing at once in one process.
 *
 * The budget bounds how *often* an address may ask; this bounds how much of the
 * asking can be happening at the same moment, which is the number that decides
 * whether the event loop and the libuv pool still have room for everything
 * else. Argon2 is deliberately expensive — that is its whole purpose — so a
 * burst arriving together must queue rather than all run.
 *
 * Four, which is libuv's own default pool size: past that the hashes are
 * queueing inside the pool anyway, and doing it here keeps every *other* thing
 * that pool serves — the file reads, the image transforms — from being stuck
 * behind a stranger's failed logins.
 */
export const KEY_VERIFY_CONCURRENCY_DEFAULT = 4
