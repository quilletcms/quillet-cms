import { resolve } from 'node:path'
import { parseConfig } from '../src/config/config.schema'
import { apiDirectory } from '../src/openapi/workspace'

const valid = {
  PORT: '3000',
  MONGO_URI: 'mongodb://localhost:27017/quillet',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
}

describe('parseConfig', () => {
  it('accepts a complete environment', () => {
    expect(parseConfig(valid).port).toBe(3000)
  })

  it('reports every missing variable at once, not just the first', () => {
    expect(() => parseConfig({ PORT: '3000' })).toThrow(
      /MONGO_URI[\s\S]*REDIS_URL[\s\S]*SESSION_SECRET/,
    )
  })

  it('rejects a session secret that is too short to be safe', () => {
    expect(() => parseConfig({ ...valid, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/)
  })

  it('accepts a mongodb+srv connection string', () => {
    expect(
      parseConfig({ ...valid, MONGO_URI: 'mongodb+srv://user:pw@cluster.example.net/quillet' })
        .mongoUri,
    ).toBe('mongodb+srv://user:pw@cluster.example.net/quillet')
  })

  it('rejects a mongo uri that is not a uri at all', () => {
    expect(() => parseConfig({ ...valid, MONGO_URI: 'not a uri' })).toThrow(/MONGO_URI/)
  })

  it('trusts no proxy and ships the default auth rate limit unless told otherwise', () => {
    const config = parseConfig(valid)
    expect(config.trustProxy).toBe(0)
    expect(config.authRateLimit).toBe(10)
    expect(config.authRateLimitWindowMs).toBe(60_000)
    expect(config.deliveryRateLimit).toBe(600)
    expect(config.deliveryRateLimitWindowMs).toBe(60_000)
  })

  it('reads the proxy hop count and the rate limit from the environment', () => {
    const config = parseConfig({
      ...valid,
      TRUST_PROXY: '2',
      AUTH_RATE_LIMIT: '25',
      AUTH_RATE_LIMIT_WINDOW_MS: '15000',
      DELIVERY_RATE_LIMIT: '5000',
      DELIVERY_RATE_LIMIT_WINDOW_MS: '1000',
    })
    expect(config.trustProxy).toBe(2)
    expect(config.authRateLimit).toBe(25)
    expect(config.authRateLimitWindowMs).toBe(15_000)
    expect(config.deliveryRateLimit).toBe(5000)
    expect(config.deliveryRateLimitWindowMs).toBe(1000)
  })

  /**
   * The default has to survive two layouts: `src/` under ts-jest and `dist/`
   * after `nest build`. Resolving it against the *package* rather than against
   * `__dirname` or the working directory is what makes one written-down value
   * mean the same thing in both — and in a container, where the entrypoint's
   * cwd is nobody's business.
   */
  it('points at the dashboard build next door, wherever this file is loaded from', () => {
    expect(parseConfig(valid).dashboardDist).toBe(resolve(apiDirectory(), '../dashboard/dist'))
  })

  it('takes an absolute dashboard path as given, and resolves a relative one', () => {
    expect(parseConfig({ ...valid, DASHBOARD_DIST: '/srv/dashboard' }).dashboardDist).toBe(
      '/srv/dashboard',
    )
    expect(parseConfig({ ...valid, DASHBOARD_DIST: 'public' }).dashboardDist).toBe(
      resolve(apiDirectory(), 'public'),
    )
  })

  it('rejects a proxy hop count that is not a whole number of hops', () => {
    // `true` is the setting that would trust the whole forwarded chain, and it
    // must not be reachable by writing it in the environment.
    expect(() => parseConfig({ ...valid, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/)
    expect(() => parseConfig({ ...valid, TRUST_PROXY: '-1' })).toThrow(/TRUST_PROXY/)
  })
})
