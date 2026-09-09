import { z } from 'zod'
import {
  AUTH_RATE_LIMIT_DEFAULT,
  AUTH_RATE_LIMIT_WINDOW_MS_DEFAULT,
  DELIVERY_RATE_LIMIT_DEFAULT,
  DELIVERY_RATE_LIMIT_WINDOW_MS_DEFAULT,
} from '../auth/rate-limit'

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
})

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
  }
}
