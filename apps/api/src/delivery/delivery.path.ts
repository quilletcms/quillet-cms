/**
 * Where the delivery API lives, written once.
 *
 * `@Controller` takes it without a leading slash and `app.use` takes it with
 * one, which is exactly how the two copies came to exist. The CORS policy in
 * `app.setup.ts` is scoped by this prefix, so the two disagreeing would mean
 * either a public surface with no CORS or a management API with it.
 */
export const DELIVERY_BASE = 'd/v1'

/** The same, as middleware mounts it. */
export const DELIVERY_PREFIX = `/${DELIVERY_BASE}`
