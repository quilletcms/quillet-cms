import { resolve } from 'node:path'
// The client's own reading of an address, which is what `REDIS_URL` is held to.
import { parseURL as parseRedisUrl } from 'ioredis/built/utils'
import { parseConfig } from '../src/config/config.schema'
import { apiDirectory } from '../src/openapi/workspace'

const valid = {
  PORT: '3000',
  MONGO_URI: 'mongodb://localhost:27017/quillet',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
  WEBHOOK_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
}

/** `valid` with a few variables changed, for the cases that only care about those. */
const parse = (env: Record<string, string>) => parseConfig({ ...valid, ...env })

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

  /**
   * The memory ceiling of the variant route, and a deployment's one way to
   * move it. `sharp.concurrency(2)` bounds libvips' threads inside a pipeline
   * and not the number of pipelines, so this number is what stands between a
   * burst of cold `?w=` URLs and a pod that dies of it.
   */
  it('caps concurrent transforms at four, and lets a deployment move it', () => {
    expect(parseConfig(valid).assets.transformConcurrency).toBe(4)
    expect(
      parseConfig({ ...valid, ASSET_TRANSFORM_CONCURRENCY: '8' }).assets.transformConcurrency,
    ).toBe(8)
    expect(() => parseConfig({ ...valid, ASSET_TRANSFORM_CONCURRENCY: '0' })).toThrow(
      /ASSET_TRANSFORM_CONCURRENCY/,
    )
  })

  it('rejects a mongo uri that is not a uri at all', () => {
    expect(() => parseConfig({ ...valid, MONGO_URI: 'not a uri' })).toThrow(/MONGO_URI/)
  })

  /**
   * The MongoDB driver ends the account and its password at the first `@`. A
   * password written with an `@` as it is, and a `/` or `?` somewhere after
   * it, is therefore read as a shorter password, a host, and a database or an
   * option, and the driver names those in its errors: `getaddrinfo ENOTFOUND
   * <the middle of the password>`, on every attempt. An address needs one `@`
   * at most, so a second is refused here, where the message names the variable
   * and never its value.
   */
  describe('MONGO_URI', () => {
    const refusal = (uri: string): string => {
      try {
        parse({ MONGO_URI: uri })
      } catch (error) {
        return (error as Error).message
      }
      return 'accepted'
    }

    it.each([
      'mongodb://quillet:Pa@ssfragment.invalid/w0rd@mongo:27017/quillet?replicaSet=rs0',
      'mongodb://quillet:Pa@ssfragment.invalid?w0rd@mongo:27017/quillet',
      'mongodb://quillet:hunt@er2?sec=ret@mongo:27017/quillet',
      'mongodb+srv://quillet:p@ss/word@cluster.example.net/quillet',
      // One `@`, and a host that came out empty: the driver then reads no
      // account at all, and names what follows the `?` or `/` as an option.
      'mongodb://quillet:?Tr0ub4dor@:27017/quillet',
      'mongodb://quillet:9?Tr0ub4dor&3@:27017/quillet?replicaSet=rs0',
      'mongodb://quillet:8/Tr0ub4dor?x9@:27017/quillet',
    ])('refuses %s, which has an @ written as it is, without repeating it', (uri) => {
      expect(refusal(uri)).toBe(
        'Invalid configuration:\nMONGO_URI: write every @ but the one before the host as %40',
      )
    })

    it.each([
      'mongodb://localhost:27017/quillet',
      'mongodb://quillet:p%40ss%2Fword@mongo:27017/quillet?replicaSet=rs0&authSource=admin',
      'mongodb+srv://user:pw@cluster.example.net/quillet',
      'mongodb://mongo:27017/quillet?appName=team%40example.com',
    ])('accepts %s as it is', (uri) => {
      expect(parse({ MONGO_URI: uri }).mongoUri).toBe(uri)
    })

    it('says once that a value is not a URL at all', () => {
      expect(refusal('p@ss@word')).toBe('Invalid configuration:\nMONGO_URI: Invalid URL')
    })
  })

  /**
   * The Redis client reads only `redis://` and `rediss://` as a URL. Under any
   * other scheme it takes what follows the host for the path of a Unix socket
   * — the account and the password with it — and names that path in every
   * connection error, so `valkey://:<password>@redis:6379/0` wrote the
   * password to the log on each retry. Such an address is refused here, where
   * the message names the variable and never its value.
   */
  describe('REDIS_URL', () => {
    const refusal = (url: string): string => {
      try {
        parse({ REDIS_URL: url })
      } catch (error) {
        return (error as Error).message
      }
      return 'accepted'
    }

    it.each([
      'valkey://:hunter2hunter2@redis:6379/0',
      'http://:hunter2hunter2@redis:6379/0',
      'redis+tls://:hunter2hunter2@redis:6379/0',
    ])('refuses %s without repeating it', (url) => {
      const message = refusal(url)
      expect(message).toBe('Invalid configuration:\nREDIS_URL: must begin redis:// or rediss://')
      expect(message).not.toContain('hunter2')
    })

    // No password is printed for these, and they never connected either: the
    // client went looking for a socket at `/0`.
    it.each(['redis:6379/0', 'cache:hunter2hunter2@redis:6379/0'])(
      'refuses %s, whose database index the client reads as a socket path',
      (url) => {
        const message = refusal(url)
        expect(message).toBe('Invalid configuration:\nREDIS_URL: must begin redis:// or rediss://')
        expect(message).not.toContain('hunter2')
      },
    )

    // The client throws on this one while connecting: a bare `Invalid URL`
    // and a stack, with nothing to say which variable it was.
    it('refuses an address the client cannot parse, without repeating it', () => {
      const message = refusal('cache:hunter2hunter2@redis:notaport')
      expect(message).toBe('Invalid configuration:\nREDIS_URL: must begin redis:// or rediss://')
    })

    it('says once that a value is not a URL at all, and does not repeat it', () => {
      expect(refusal(':hunter2hunter2@redis:6379/0')).toBe(
        'Invalid configuration:\nREDIS_URL: Invalid URL',
      )
      expect(refusal('redis://cache:hunter2hunter2@redis:notaport')).toBe(
        'Invalid configuration:\nREDIS_URL: Invalid URL',
      )
    })

    // What connected before still does: a bare host and port, with or without
    // an account, is read by the client as exactly that.
    it.each([
      'redis://localhost:6379',
      'redis://:hunter2hunter2@redis:6379/0',
      'rediss://cache:hunter2hunter2@redis.example.net:6380/1',
      'REDIS://redis:6379/2',
      'redis.internal:6379',
      'cache:hunter2hunter2@redis.internal:6379',
    ])('accepts %s as it is', (url) => {
      expect(parse({ REDIS_URL: url }).redisUrl).toBe(url)
    })

    // The rule above is the client's own, read from the client: whatever this
    // configuration accepts, `ioredis` reads as a host and never as a socket.
    it('accepts nothing the client would read as a socket path', () => {
      for (const url of [
        'redis://:hunter2hunter2@redis:6379/0',
        'rediss://cache:hunter2hunter2@redis.example.net:6380/1',
        'REDIS://redis:6379/2',
        'redis.internal:6379',
        'cache:hunter2hunter2@redis.internal:6379',
      ]) {
        expect(parseRedisUrl(parse({ REDIS_URL: url }).redisUrl)).not.toHaveProperty('path')
      }
      for (const url of ['valkey://:hunter2hunter2@redis:6379/0', 'redis:6379/0']) {
        expect(parseRedisUrl(url)).toHaveProperty('path')
      }
    })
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

  it('defaults the asset settings to the disk backend and the documented limits', () => {
    const { assets } = parseConfig(valid)
    expect(assets.backend).toBe('disk')
    expect(assets.diskRoot).toBe(resolve(apiDirectory(), 'data/assets'))
    expect(assets.s3).toBeNull()
    expect(assets.publicUrl).toBeNull()
    expect(assets.signingSecret).toBeNull()
    expect(assets.maxBytes).toBe(25 * 1024 * 1024)
    expect(assets.projectQuotaBytes).toBe(5 * 1024 * 1024 * 1024)
    expect(assets.mimeAllowlist).toEqual([
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'image/avif',
      'image/svg+xml',
      'application/pdf',
      'video/mp4',
      'video/webm',
      'audio/mpeg',
      'font/woff2',
    ])
    expect(assets.imageWidths).toEqual([320, 640, 960, 1280, 1920, 2560])
    expect(assets.uploadRateLimit).toBe(60)
    expect(assets.uploadRateLimitWindowMs).toBe(60_000)
    expect(assets.transformConcurrency).toBe(4)
  })

  it('requires the whole s3 group together, one issue per variable, and ignores it under disk', () => {
    expect(() => parseConfig({ ...valid, ASSET_BACKEND: 's3' })).toThrow(
      /ASSET_S3_ENDPOINT[\s\S]*ASSET_S3_BUCKET[\s\S]*ASSET_S3_ACCESS_KEY_ID[\s\S]*ASSET_S3_SECRET_ACCESS_KEY/,
    )
    // `.env.example` ships the S3 lines filled in beside `ASSET_BACKEND=disk`,
    // so a set S3 variable under `disk` is not a misconfiguration.
    expect(parseConfig({ ...valid, ASSET_S3_BUCKET: 'b' }).assets.s3).toBeNull()
    const s3 = parseConfig({
      ...valid,
      ASSET_BACKEND: 's3',
      ASSET_S3_ENDPOINT: 'http://localhost:9000',
      ASSET_S3_BUCKET: 'quillet-test',
      ASSET_S3_ACCESS_KEY_ID: 'quillet',
      ASSET_S3_SECRET_ACCESS_KEY: 'quillet-local',
      ASSET_S3_FORCE_PATH_STYLE: 'true',
      ASSET_S3_PREFIX: 'cms',
    }).assets
    expect(s3.s3).toEqual({
      endpoint: 'http://localhost:9000',
      region: 'us-east-1',
      bucket: 'quillet-test',
      accessKeyId: 'quillet',
      secretAccessKey: 'quillet-local',
      forcePathStyle: true,
      prefix: 'cms',
    })
  })

  /**
   * The prefix is prepended to every key an adapter addresses, so it has to
   * satisfy the same grammar the keys do. It only refused a leading slash and
   * whitespace, which let `../escape` through — deployment-configured rather
   * than request-driven, but the point of one shared grammar is that there is
   * no second way in.
   */
  it('holds ASSET_S3_PREFIX to the one asset-key grammar', () => {
    for (const prefix of ['../escape', 'a/../b', './here', 'a//b', 'has space', 'holds"quote']) {
      expect(() => parseConfig({ ...valid, ASSET_S3_PREFIX: prefix })).toThrow(/ASSET_S3_PREFIX/)
    }
    expect(parseConfig({ ...valid, ASSET_S3_PREFIX: '' }).assets.s3).toBeNull()
    for (const prefix of ['cms', 'cms/assets', 'cms-1_2.3']) {
      expect(() =>
        parseConfig({
          ...valid,
          ASSET_BACKEND: 's3',
          ASSET_S3_ENDPOINT: 'http://localhost:9000',
          ASSET_S3_BUCKET: 'b',
          ASSET_S3_ACCESS_KEY_ID: 'k',
          ASSET_S3_SECRET_ACCESS_KEY: 's',
          ASSET_S3_PREFIX: prefix,
        }),
      ).not.toThrow()
    }
  })

  /**
   * The key grammar allows one trailing slash, so `assets/` passed the check,
   * and the store then built `assets//<key>` and refused it: an install that
   * booted and failed every upload. The prefix is read without the slash.
   */
  it('reads a storage prefix with a trailing slash as the prefix without it', () => {
    const s3 = {
      ...valid,
      ASSET_BACKEND: 's3',
      ASSET_S3_ENDPOINT: 'http://localhost:9000',
      ASSET_S3_BUCKET: 'b',
      ASSET_S3_ACCESS_KEY_ID: 'k',
      ASSET_S3_SECRET_ACCESS_KEY: 's',
    }
    expect(parseConfig({ ...s3, ASSET_S3_PREFIX: 'assets/' }).assets.s3?.prefix).toBe('assets')
    expect(parseConfig({ ...s3, ASSET_S3_PREFIX: 'cms/assets/' }).assets.s3?.prefix).toBe(
      'cms/assets',
    )
    for (const prefix of ['/', 'assets//', '/assets/']) {
      expect(() => parseConfig({ ...s3, ASSET_S3_PREFIX: prefix })).toThrow(/ASSET_S3_PREFIX/)
    }
  })

  it('parses byte sizes, widths and the allow-list, and refuses what it cannot read', () => {
    const parsed = parseConfig({
      ...valid,
      ASSET_MAX_BYTES: '512kb',
      ASSET_PROJECT_QUOTA_BYTES: '0',
      ASSET_IMAGE_WIDTHS: '640, 320,640',
      ASSET_MIME_ALLOWLIST: 'image/png, application/pdf',
      ASSET_PUBLIC_URL: 'https://cdn.example.com',
    }).assets
    expect(parsed.maxBytes).toBe(512 * 1024)
    expect(parsed.projectQuotaBytes).toBe(0)
    expect(parsed.imageWidths).toEqual([320, 640])
    expect(parsed.mimeAllowlist).toEqual(['image/png', 'application/pdf'])
    expect(parsed.publicUrl).toBe('https://cdn.example.com')
    expect(() => parseConfig({ ...valid, ASSET_MAX_BYTES: 'big' })).toThrow(/ASSET_MAX_BYTES/)
    expect(() => parseConfig({ ...valid, ASSET_IMAGE_WIDTHS: '320,abc' })).toThrow(
      /ASSET_IMAGE_WIDTHS/,
    )
    expect(() => parseConfig({ ...valid, ASSET_PUBLIC_URL: 'https://cdn.example.com/' })).toThrow(
      /ASSET_PUBLIC_URL/,
    )
    expect(() => parseConfig({ ...valid, ASSET_MIME_ALLOWLIST: 'png' })).toThrow(
      /ASSET_MIME_ALLOWLIST/,
    )
  })

  /**
   * `''` has to mean the same thing as leaving the variable out entirely — a
   * `.env` copied from the template and then blanked, not deleted, is the
   * documented way to derive the key from SESSION_SECRET instead of
   * overriding it. Anything shorter than 32 characters is still refused, `''`
   * included only through the explicit `z.literal('')` branch, not because
   * the length check was loosened.
   */
  it('treats a blank ASSET_SIGNING_SECRET as unset, and still refuses a short one', () => {
    expect(parseConfig({ ...valid, ASSET_SIGNING_SECRET: '' }).assets.signingSecret).toBeNull()
    expect(
      parseConfig({ ...valid, ASSET_SIGNING_SECRET: 'x'.repeat(32) }).assets.signingSecret,
    ).toBe('x'.repeat(32))
    expect(() => parseConfig({ ...valid, ASSET_SIGNING_SECRET: 'x'.repeat(31) })).toThrow(
      /ASSET_SIGNING_SECRET/,
    )
  })

  it('takes an absolute asset root as given, and resolves a relative one', () => {
    expect(parseConfig({ ...valid, ASSET_DISK_ROOT: '/data/assets' }).assets.diskRoot).toBe(
      '/data/assets',
    )
    expect(parseConfig({ ...valid, ASSET_DISK_ROOT: 'var/assets' }).assets.diskRoot).toBe(
      resolve(apiDirectory(), 'var/assets'),
    )
  })

  it('rejects a proxy hop count that is not a whole number of hops', () => {
    // `true` is the setting that would trust the whole forwarded chain, and it
    // must not be reachable by writing it in the environment.
    expect(() => parseConfig({ ...valid, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/)
    expect(() => parseConfig({ ...valid, TRUST_PROXY: '-1' })).toThrow(/TRUST_PROXY/)
  })

  it('leaves registration open and both providers off unless told otherwise', () => {
    const { auth } = parseConfig(valid)
    expect(auth).toEqual({ registration: 'open', github: null, google: null })
  })

  it('closes registration on the word, and refuses any other word', () => {
    expect(parseConfig({ ...valid, AUTH_REGISTRATION: 'closed' }).auth.registration).toBe('closed')
    expect(() => parseConfig({ ...valid, AUTH_REGISTRATION: 'no' })).toThrow(/AUTH_REGISTRATION/)
  })

  it('turns GitHub on with its three variables, lower-casing and de-duplicating the orgs', () => {
    const { auth } = parseConfig({
      ...valid,
      AUTH_GITHUB: 'on',
      AUTH_GITHUB_CLIENT_ID: 'id',
      AUTH_GITHUB_CLIENT_SECRET: 'secret',
      AUTH_GITHUB_ALLOWED_ORGS: ' Acme, acme ,Globex',
    })
    expect(auth.github).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      allowed: ['acme', 'globex'],
    })
    expect(auth.google).toBeNull()
  })

  it('names every GitHub variable that is missing while the switch is on', () => {
    expect(() => parseConfig({ ...valid, AUTH_GITHUB: 'on' })).toThrow(
      /AUTH_GITHUB_CLIENT_ID[\s\S]*AUTH_GITHUB_CLIENT_SECRET[\s\S]*AUTH_GITHUB_ALLOWED_ORGS/,
    )
  })

  it('ignores GitHub variables while the switch is off', () => {
    expect(
      parseConfig({ ...valid, AUTH_GITHUB: 'off', AUTH_GITHUB_CLIENT_ID: 'id' }).auth.github,
    ).toBeNull()
  })

  it('turns Google on the same way, against domains', () => {
    const { auth } = parseConfig({
      ...valid,
      AUTH_GOOGLE: 'on',
      AUTH_GOOGLE_CLIENT_ID: 'gid',
      AUTH_GOOGLE_CLIENT_SECRET: 'gsecret',
      AUTH_GOOGLE_ALLOWED_DOMAINS: 'Example.com,example.com',
    })
    expect(auth.google).toEqual({
      clientId: 'gid',
      clientSecret: 'gsecret',
      allowed: ['example.com'],
    })
    expect(() => parseConfig({ ...valid, AUTH_GOOGLE: 'on' })).toThrow(
      /AUTH_GOOGLE_CLIENT_ID[\s\S]*AUTH_GOOGLE_CLIENT_SECRET[\s\S]*AUTH_GOOGLE_ALLOWED_DOMAINS/,
    )
  })

  it('refuses a client id or secret that is only whitespace', () => {
    expect(() =>
      parseConfig({
        ...valid,
        AUTH_GOOGLE: 'on',
        AUTH_GOOGLE_CLIENT_ID: '  ',
        AUTH_GOOGLE_CLIENT_SECRET: ' \t ',
        AUTH_GOOGLE_ALLOWED_DOMAINS: 'example.com',
      }),
    ).toThrow(/AUTH_GOOGLE_CLIENT_ID[\s\S]*AUTH_GOOGLE_CLIENT_SECRET/)
  })

  it('refuses an empty allow-list while the switch is on', () => {
    expect(() =>
      parseConfig({
        ...valid,
        AUTH_GITHUB: 'on',
        AUTH_GITHUB_CLIENT_ID: 'id',
        AUTH_GITHUB_CLIENT_SECRET: 'secret',
        AUTH_GITHUB_ALLOWED_ORGS: ' , ',
      }),
    ).toThrow(/AUTH_GITHUB_ALLOWED_ORGS/)
  })

  it('requires the webhook secret key, and takes only 32 base64 bytes', () => {
    const without: Record<string, string> = { ...valid }
    delete without.WEBHOOK_SECRET_KEY
    expect(() => parseConfig(without)).toThrow(/WEBHOOK_SECRET_KEY/)
    expect(() => parseConfig({ ...valid, WEBHOOK_SECRET_KEY: 'short' })).toThrow(
      /WEBHOOK_SECRET_KEY/,
    )
    expect(() =>
      parseConfig({ ...valid, WEBHOOK_SECRET_KEY: Buffer.alloc(31, 1).toString('base64') }),
    ).toThrow(/32 bytes/)
    // base64url spells 0xfb as `-_`, which standard base64 never does.
    expect(() =>
      parseConfig({ ...valid, WEBHOOK_SECRET_KEY: Buffer.alloc(32, 0xfb).toString('base64url') }),
    ).toThrow(/base64/)
    expect(parseConfig(valid).webhooks.secretKey).toEqual(Buffer.alloc(32, 1))
  })

  it('ships the webhook defaults: https only, no private networks, 10 s, 60 a minute, the loop on', () => {
    const { webhooks } = parseConfig(valid)
    expect(webhooks).toMatchObject({
      allowHttp: false,
      allowPrivateNetworks: false,
      timeoutMs: 10_000,
      rateLimit: 60,
      worker: true,
    })
  })

  it('reads the webhook switches as 0 or 1 and nothing else', () => {
    const on = parseConfig({
      ...valid,
      WEBHOOK_ALLOW_HTTP: '1',
      WEBHOOK_ALLOW_PRIVATE_NETWORKS: '1',
      WEBHOOK_WORKER: '0',
      WEBHOOK_TIMEOUT_MS: '1000',
      WEBHOOK_RATE_LIMIT: '2',
    })
    expect(on.webhooks).toMatchObject({
      allowHttp: true,
      allowPrivateNetworks: true,
      worker: false,
      timeoutMs: 1000,
      rateLimit: 2,
    })
    expect(() => parseConfig({ ...valid, WEBHOOK_ALLOW_HTTP: 'true' })).toThrow(
      /WEBHOOK_ALLOW_HTTP/,
    )
    expect(() => parseConfig({ ...valid, WEBHOOK_TIMEOUT_MS: '0' })).toThrow(/WEBHOOK_TIMEOUT_MS/)
  })

  it('serves the api and the dashboard by default, and mcp only when asked', () => {
    expect(parse({}).serve).toEqual({ api: true, dashboard: true, mcp: false })
    expect(parse({ SERVE_MCP: 'on', SERVE_DASHBOARD: 'off' }).serve).toEqual({
      api: true,
      dashboard: false,
      mcp: true,
    })
  })

  it('refuses an instance with nothing to serve', () => {
    expect(() => parse({ SERVE_API: 'off', SERVE_DASHBOARD: 'off' })).toThrow(
      /SERVE_API, SERVE_DASHBOARD and SERVE_MCP are all off/,
    )
  })

  it('derives the mcp issuer from BASE_URL and reads the resource list', () => {
    expect(parse({}).mcp).toEqual({
      issuerUrl: 'http://localhost:3000',
      resourceUrls: [],
      rateLimit: 300,
      rateLimitWindowMs: 60000,
    })
    expect(
      parse({
        MCP_ISSUER_URL: 'https://cms.example.com',
        MCP_RESOURCE_URLS: 'https://mcp.example.com/mcp, https://mcp2.example.com/mcp',
      }).mcp.resourceUrls,
    ).toEqual(['https://mcp.example.com/mcp', 'https://mcp2.example.com/mcp'])
  })

  it('refuses a resource url that is not an /mcp endpoint', () => {
    expect(() => parse({ MCP_RESOURCE_URLS: 'https://mcp.example.com/' })).toThrow(
      /MCP_RESOURCE_URLS/,
    )
  })

  /**
   * The template carries a value for every variable, so blank has to be a way
   * back to the default — the rule `ASSET_SIGNING_SECRET` follows.
   */
  it('names an explicit issuer, treats a blank one as BASE_URL, and refuses a non-url', () => {
    expect(parse({ MCP_ISSUER_URL: 'https://cms.example.com' }).mcp.issuerUrl).toBe(
      'https://cms.example.com',
    )
    expect(parse({ MCP_ISSUER_URL: '' }).mcp.issuerUrl).toBe('http://localhost:3000')
    expect(() => parse({ MCP_ISSUER_URL: 'cms' })).toThrow(/MCP_ISSUER_URL/)
  })

  /**
   * The issuer is an origin (RFC 8414 allows a path, but this one is where the
   * dashboard's `/oauth/authorize` and the API's `/api/v1/oauth/*` live, and
   * both hang off the root). A path, query or fragment would be appended to as
   * if it were not there, and the sign-in would go somewhere that is not it.
   */
  it('holds the issuer to a bare origin', () => {
    for (const issuer of [
      'https://cms.example.com/quillet',
      'https://cms.example.com/?x=1',
      'https://cms.example.com/#top',
      'https://cms.example.com?x=1',
      'https://user:secret@cms.example.com',
      'ftp://cms.example.com',
    ])
      expect(() => parse({ MCP_ISSUER_URL: issuer })).toThrow(/MCP_ISSUER_URL.*(origin|https?)/s)
    expect(parse({ MCP_ISSUER_URL: 'https://cms.example.com/' }).mcp.issuerUrl).toBe(
      'https://cms.example.com/',
    )
    expect(parse({ MCP_ISSUER_URL: 'http://localhost:3000' }).mcp.issuerUrl).toBe(
      'http://localhost:3000',
    )
  })

  it('holds every resource url to http(s) and the exact path /mcp', () => {
    for (const entry of ['https://mcp.example.com/mcp/', 'ftp://mcp.example.com/mcp', 'mcp'])
      expect(() => parse({ MCP_RESOURCE_URLS: `https://ok.example.com/mcp,${entry}` })).toThrow(
        /MCP_RESOURCE_URLS/,
      )
    expect(parse({ MCP_RESOURCE_URLS: ' , ' }).mcp.resourceUrls).toEqual([])
  })
})
