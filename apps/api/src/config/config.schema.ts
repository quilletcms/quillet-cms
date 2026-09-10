import { z } from 'zod'
import {
  AUTH_RATE_LIMIT_DEFAULT,
  AUTH_RATE_LIMIT_WINDOW_MS_DEFAULT,
  DELIVERY_RATE_LIMIT_DEFAULT,
  DELIVERY_RATE_LIMIT_WINDOW_MS_DEFAULT,
} from '../auth/rate-limit'
import { DASHBOARD_DIST_DEFAULT, resolveDashboardDist } from '../dashboard/dashboard.config'

/**
 * The default request body ceiling.
 *
 * Ten megabytes: `sync/bulk` takes up to 500 documents in one call, and a
 * content repository of that size weighs megabytes rather than the 100kB
 * Nest's own parser allows.
 */
export const JSON_BODY_LIMIT_DEFAULT = '10mb'

/** The default patience of a graceful shutdown, in milliseconds. */
export const SHUTDOWN_GRACE_MS_DEFAULT = 10_000

// `z.url()` is the zod 4 spelling of the URL format check. It parses with the
// WHATWG URL parser, so it accepts any scheme — `mongodb://`, `mongodb+srv://`
// and `redis://` included — and rejects strings that are not URLs at all.
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  MONGO_URI: z.url(),
  REDIS_URL: z.url(),
  SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
  BASE_URL: z.url(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // How many proxies sit in front of us. Express counts back this many hops
  // through `X-Forwarded-For` to decide the client address, so per-address
  // rate limiting is only accurate once this matches the deployment. A hop
  // count rather than `true`, which would trust the whole header and let any
  // caller spoof its own address.
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(AUTH_RATE_LIMIT_DEFAULT),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(AUTH_RATE_LIMIT_WINDOW_MS_DEFAULT),
  // Counted per delivery key rather than per address — see `rate-limit.ts`.
  DELIVERY_RATE_LIMIT: z.coerce.number().int().positive().default(DELIVERY_RATE_LIMIT_DEFAULT),
  DELIVERY_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(DELIVERY_RATE_LIMIT_WINDOW_MS_DEFAULT),
  // Handed to `express.json` verbatim, so it takes the `bytes` spellings —
  // `10mb`, `512kb`, or a plain byte count. Ten megabytes because one CLI push
  // carries up to 500 documents, and Nest's own 100kB default cannot hold a
  // real content repository's batch.
  JSON_BODY_LIMIT: z.string().min(1).default(JSON_BODY_LIMIT_DEFAULT),
  // How long a shutdown waits for the requests already in flight before it
  // stops waiting. Keep it below the orchestrator's own termination grace, or
  // the `SIGKILL` arrives while we are still being polite.
  SHUTDOWN_GRACE_MS: z.coerce.number().int().positive().default(SHUTDOWN_GRACE_MS_DEFAULT),
  // The dashboard's build, served at `/` by the API itself so the session
  // cookie needs no CORS. A relative path is resolved against `apps/api`
  // rather than against the working directory — see `dashboard.config.ts`. It
  // is not an error for the directory to be missing: the API then serves no
  // dashboard and says so once at boot.
  DASHBOARD_DIST: z.string().min(1).default(DASHBOARD_DIST_DEFAULT),
})

/**
 * Every variable this application reads, in schema order.
 *
 * Exported so `.env.example` can be checked against it: a variable added here
 * and left out of the template is a deployment that boots and then falls over
 * on its first request.
 */
export const CONFIG_VARIABLES: readonly string[] = Object.keys(schema.shape)

export type AppConfig = {
  port: number
  mongoUri: string
  redisUrl: string
  sessionSecret: string
  baseUrl: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  trustProxy: number
  authRateLimit: number
  authRateLimitWindowMs: number
  deliveryRateLimit: number
  deliveryRateLimitWindowMs: number
  jsonBodyLimit: string
  shutdownGraceMs: number
  /** Absolute, whatever was written in the environment. */
  dashboardDist: string
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    // Without this the instance inherits `name: 'Error'`, so the structured
    // logger and any `err.name` check misreport a configuration failure.
    this.name = 'ConfigError'
  }
}

/**
 * Validates the process environment and returns the typed application config.
 * Throws a `ConfigError` naming *every* invalid variable, so a misconfigured
 * deployment is fixed in one pass instead of one restart per mistake.
 */
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  // `safeParse` collects all issues; `parse` would throw on the first one.
  const result = schema.safeParse(env)
  if (!result.success) {
    const lines = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}`)
  }
  const v = result.data
  return {
    port: v.PORT,
    mongoUri: v.MONGO_URI,
    redisUrl: v.REDIS_URL,
    sessionSecret: v.SESSION_SECRET,
    baseUrl: v.BASE_URL,
    logLevel: v.LOG_LEVEL,
    trustProxy: v.TRUST_PROXY,
    authRateLimit: v.AUTH_RATE_LIMIT,
    authRateLimitWindowMs: v.AUTH_RATE_LIMIT_WINDOW_MS,
    deliveryRateLimit: v.DELIVERY_RATE_LIMIT,
    deliveryRateLimitWindowMs: v.DELIVERY_RATE_LIMIT_WINDOW_MS,
    jsonBodyLimit: v.JSON_BODY_LIMIT,
    shutdownGraceMs: v.SHUTDOWN_GRACE_MS,
    dashboardDist: resolveDashboardDist(v.DASHBOARD_DIST),
  }
}
