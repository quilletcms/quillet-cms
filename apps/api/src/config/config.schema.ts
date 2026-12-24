import { mongo } from 'mongoose'
import { z } from 'zod'
import { isAssetKey } from '../assets/store/asset-store'
import {
  AUTH_RATE_LIMIT_DEFAULT,
  AUTH_RATE_LIMIT_WINDOW_MS_DEFAULT,
  DELIVERY_PREAUTH_RATE_LIMIT_DEFAULT,
  DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS_DEFAULT,
  DELIVERY_RATE_LIMIT_DEFAULT,
  DELIVERY_RATE_LIMIT_WINDOW_MS_DEFAULT,
  KEY_VERIFY_CONCURRENCY_DEFAULT,
} from '../auth/rate-limit'
import { parseByteSize } from '../common/bytes'
import { DASHBOARD_DIST_DEFAULT, resolveAgainstApi } from '../dashboard/dashboard.config'

/**
 * The default request body ceiling.
 *
 * Ten megabytes: `sync/bulk` takes up to 500 documents in one call, and a
 * content repository of that size weighs megabytes rather than the 100kB
 * Nest's own parser allows.
 */
export const JSON_BODY_LIMIT_DEFAULT = '10mb'

/**
 * The default body ceiling for `POST /import`.
 *
 * Two hundred and fifty-six megabytes: the metadata half of an archive — every
 * version of every document, bodies included — with no bytes in it. It applies
 * to that one route; everything else stays on `JSON_BODY_LIMIT`.
 */
export const IMPORT_MAX_BYTES_DEFAULT = '256mb'

/** The default patience of a graceful shutdown, in milliseconds. */
export const SHUTDOWN_GRACE_MS_DEFAULT = 10_000

/** How long one webhook attempt waits for the whole response (§6.3). */
export const WEBHOOK_TIMEOUT_MS_DEFAULT = 10_000

/** Deliveries per minute per subscription before the rest wait (§7.3). */
export const WEBHOOK_RATE_LIMIT_DEFAULT = 60

/**
 * Compares, promotions and clones one actor may ask for per window (§10).
 *
 * A hundred is the arithmetic of the largest thing this feature does: the
 * 20 000 documents a scope may cover are **forty** pages of five hundred rows
 * to drain and **forty** chunks of five hundred entries to promote, and the
 * twenty left over are the headroom that clone, the audit trail and part of a
 * retry come out of — a Try again re-drains the whole report by design, so it
 * is never one request. Sixty was the number before the dashboard asked for
 * whole pages.
 */
export const PROMOTION_RATE_LIMIT_DEFAULT = 100
export const PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000

/**
 * Calls one token may make to `/mcp` per window (§6.2).
 *
 * Three hundred a minute because an assistant is chatty in a way a person at
 * the dashboard is not: one question can be a search, a dozen reads and a
 * write, and a session of them is a burst rather than a trickle. Counted per
 * token, so one runaway assistant spends its own budget and nobody else's.
 */
export const MCP_RATE_LIMIT_DEFAULT = 300
export const MCP_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000

/**
 * A role switch: `on` or `off`, the spelling `AUTH_GITHUB` and `AUTH_GOOGLE`
 * use, read once at boot and fixed for the life of the process (§8.1).
 */
const role = (fallback: 'on' | 'off') => z.enum(['on', 'off']).default(fallback)

/**
 * What an upload may sniff as, by default (§5.2).
 *
 * An allow-list rather than a deny-list: the types a CMS is for are a short
 * list, and anything outside it — a renamed executable above all — is refused
 * by not being on it rather than by being recognised.
 */
export const ASSET_MIME_ALLOWLIST_DEFAULT = [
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
]

/** The `w=` values a variant may be asked at, ascending (§7.1). */
export const ASSET_IMAGE_WIDTHS_DEFAULT = [320, 640, 960, 1280, 1920, 2560]

/** Relative to `apps/api`, and gitignored — see `.gitignore`. */
export const ASSET_DISK_ROOT_DEFAULT = 'data/assets'

/** `type/subtype`, which is all the allow-list is ever compared against. */
const MIME_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/

/**
 * A size written the way `JSON_BODY_LIMIT` is — `25mb`, `512kb`, a byte count.
 *
 * A transform rather than a `z.coerce.number()`, so a deployment writes the
 * limit in the units the configuration reference states it in and a typo is
 * named rather than quietly read as some other number.
 */
const byteSize = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((text, ctx) => {
      const bytes = parseByteSize(text)
      if (bytes === null) ctx.addIssue({ code: 'custom', message: 'use a byte size such as 25mb' })
      return bytes ?? 0
    })

/**
 * A comma-separated allow-list — GitHub organisation logins, Google Workspace
 * domains — lower-cased and de-duplicated once here, so every membership check
 * is a plain `includes` against what the provider reports.
 */
const allowList = z
  .string()
  .default('')
  .transform((text) =>
    [...new Set(text.split(',').map((t) => t.trim().toLowerCase()))].filter(Boolean),
  )

/**
 * A switch spelled `0` or `1` and nothing else: `true`, `yes` and `on` are
 * refused, because a variable that accepted several spellings of "on" would
 * one day accept a misspelling of "off".
 */
const flag = (fallback: '0' | '1') =>
  z
    .enum(['0', '1'], 'must be 0 or 1')
    .default(fallback)
    .transform((value) => value === '1')

/** Exactly 32 bytes of standard base64, the shape `openssl rand -base64 32` writes. */
const base64Key32 = z
  .string('required: 32 bytes, base64 (openssl rand -base64 32)')
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be standard base64 (openssl rand -base64 32)')
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must decode to exactly 32 bytes')

/**
 * Whether `text` is an MCP endpoint URL: `http:` or `https:`, with the path
 * `/mcp` and nothing after it. `/mcp/` is a different resource to a client
 * that compares strings, so it is refused rather than tidied.
 */
/**
 * Whether `text` is a bare http(s) origin, as the MCP issuer has to be: a
 * scheme, a host and perhaps a port, and nothing after but the root's slash.
 *
 * RFC 8414 allows an issuer with a path, but Quillet's is the instance that
 * serves `/oauth/authorize` and `/api/v1/oauth/*` from its root, and the
 * metadata hangs those off the issuer by appending — so `https://cms/quillet`
 * would publish endpoints that do not exist, and a query or a fragment would
 * end up in the middle of every one of them. Credentials in the URL are not
 * an origin either, and would be published to anybody who asks.
 */
function isBareOrigin(text: string): boolean {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return false
  }
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.pathname === '/' &&
    !text.includes('?') &&
    !text.includes('#') &&
    !url.username &&
    !url.password
  )
}

function isMcpEndpoint(text: string): boolean {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return false
  }
  return (url.protocol === 'https:' || url.protocol === 'http:') && url.pathname === '/mcp'
}

/**
 * Whether the Redis client reads this address as a host, which is the only
 * reading this application has a use for.
 *
 * `ioredis` reads `redis://` and `rediss://` as a URL and everything else as
 * `host:port`, with whatever follows the host as the path of a Unix socket.
 * So `redis:6379/0` looks for a socket at `/0`, and an address under another
 * scheme hands over the account and the password as part of that path:
 * `valkey://:<password>@redis:6379/0` is the socket `//:<password>@redis:6379/0`,
 * which the client then names in every connection error. That wrote the
 * password to the log on each retry, from the server, the migration and the
 * account commands alike. Neither spelling ever connected, so refusing both
 * costs nobody a working deployment, and a bare `host:port` still passes.
 */
function redisReadsAHost(address: string): boolean {
  if (/^rediss?:\/\//i.test(address)) return true
  // Not a URL at all is `z.url()`'s to say, once.
  if (!URL.canParse(address)) return true
  // The client's own next step: a scheme put in front, and the path looked at.
  // What it cannot parse then, it throws on while connecting, as a bare
  // `Invalid URL` that names no variable, so that is refused here as well.
  if (!URL.canParse(`redis://${address}`)) return false
  const path = new URL(`redis://${address}`).pathname
  return path === '' || path === '/'
}

/** How a Mongo address begins, to the driver: these two spellings and no other case. */
const MONGO_SCHEMES = ['mongodb://', 'mongodb+srv://']

/**
 * What a URL parser will not have in a host's name. The driver reads each
 * member a second time while connecting, with one, from the text it prints
 * for the member, and what it cannot read then ends the process.
 */
const NOT_IN_A_NAME = /[\s\0#%/:<>?@[\\\]^|]/

/** A member written as a Unix socket: an absolute path, percent-encoded, ending `.sock`. */
const isSocketPath = (member: string): boolean => /^%2f/i.test(member) && member.endsWith('.sock')

const isName = (name: string): boolean => name !== '' && !NOT_IN_A_NAME.test(name)

/**
 * Whether the driver read a member as something it can connect to: a name, an
 * address, or the absolute path of a socket. It takes anything ending `.sock`
 * for a socket, an account and a password with the `@` left out included.
 */
function isReachable(member: mongo.MongoOptions['hosts'][number]): boolean {
  if (member.socketPath !== undefined) return member.socketPath.startsWith('/')
  if (member.isIPv6) return /^[0-9a-f:.]+$/i.test(member.host ?? '')
  return isName(member.host ?? '')
}

/**
 * Reads a Mongo address as the driver reads it, which is the only reading it
 * ever gets, and returns it cleaned.
 *
 * Not `z.url()`: a URL has one host, and the form MongoDB documents for a
 * replica set has every member with its own port. The URL parser takes
 * `h1:27017,h2:27017` for the host `h1` and a port of `27017,h2:27017`, which
 * it cannot read, so the address a provider's console hands over was refused
 * as `Invalid URL`. The driver is asked instead, by building a client from
 * the address alone. That parses it. Nothing is looked up or dialled, and no
 * file the address names is read, until `connect`; what the driver warns
 * about an option, it warns here as well.
 *
 * The cleaning is `z.url()`'s, kept: the spaces around the value go, and a
 * tab or a line break anywhere in it. A Secret made with `echo … | base64`
 * ends in a line break, and the driver stops reading at one without a word,
 * so an address built from two such keys would lose everything after the
 * first of them.
 *
 * What the driver cannot parse is refused here, in one sentence that never
 * repeats the value. Left to the driver it is refused while connecting, in
 * words that quote the host, the option or the account it stopped at.
 *
 * Three things the driver can parse without complaint are refused as well.
 *
 * A second `@`. The driver ends the account and its password at the first.
 * A password written with an `@` as it is, and a `/` or `?` somewhere after
 * it, is read as a shorter password, then a host, then a database or an
 * option, and the driver names that host on every attempt: `getaddrinfo
 * ENOTFOUND <the middle of the password>`. An address needs one `@` at most;
 * an `@` anywhere else, an option's value included, is written `%40`.
 *
 * An `@` after the first `/`, `?` or `#`. It is either one that belongs to a
 * database or an option, or the end of a password that has one of the three
 * in it as it is. The two cannot be told apart, so the one sentence says
 * both. With a first host that came out empty as well (`…@:27017/…`, an unset
 * variable) the driver reads no account at all, and makes what address it can
 * of the rest: the account as a host, and the beginning of the password as
 * its port.
 *
 * A member that is not a host's name. `%3A` or `%40` in one is the `:` or
 * the `@` around the password, encoded with it: the driver then reads no
 * account, and the account and the password as part of a name, which a
 * `mongodb+srv://` lookup repeats in its error. A socket's path is the one
 * place either belongs, because a directory called `mongod@rs0` has no other
 * spelling. An empty member, which a comma too many leaves, is read as a
 * host with no name, and connecting to it ends the process from inside an
 * event handler; so does any other member a URL parser cannot read back.
 *
 * Every refusal is marked `continue`. An issue raised from a transform ends
 * the whole object's validation otherwise, and a wrong address would hide
 * what is wrong between the other variables until the next start.
 */
function mongoAddress(written: string, ctx: z.RefinementCtx): string {
  const address = written.trim().replace(/[\t\n\r]/g, '')
  const refuse = (message: string): string => {
    ctx.addIssue({ code: 'custom', message, continue: true })
    return address
  }
  const scheme = MONGO_SCHEMES.find((spelling) => address.startsWith(spelling))
  if (scheme === undefined) return refuse('must begin mongodb:// or mongodb+srv://')
  const at = address.indexOf('@')
  if (at !== address.lastIndexOf('@')) {
    return refuse('write every @ but the one before the host as %40')
  }
  const afterHosts = address.slice(scheme.length).search(/[/?#]/)
  const hostsEnd = afterHosts === -1 ? address.length : scheme.length + afterHosts
  if (at > hostsEnd) {
    return refuse(
      'write a / ? or # in the account or the password as %2F %3F or %23, and an @ after the host as %40',
    )
  }
  const members = address.slice(Math.max(at + 1, scheme.length), hostsEnd).split(',')
  // `%25` in front is the same mistake made twice.
  if (members.some((member) => !isSocketPath(member) && /%(25)*(3a|40)/i.test(member))) {
    return refuse(
      'write the : after the account and the @ after the password as they are, not as %3A and %40',
    )
  }
  const unreadable =
    'is not an address the MongoDB driver can read: check each host and port, the database name and each option, and percent-encode the account and the password'
  let reachable: boolean
  try {
    const { hosts, srvHost } = new mongo.MongoClient(address).options
    reachable = srvHost === undefined ? hosts.every(isReachable) : isName(srvHost)
  } catch {
    // The driver's own words are not passed on: they quote the address.
    return refuse(unreadable)
  }
  return reachable ? address : refuse(unreadable)
}

// `z.url()` is the zod 4 spelling of the URL format check. It parses with the
// WHATWG URL parser, so it accepts any scheme — `redis://` included — and
// rejects strings that are not URLs at all.
const shape = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  // As for `REDIS_URL` below: the message never repeats the value.
  MONGO_URI: z.string().transform(mongoAddress),
  // The message names the two schemes and never the value: this is the one
  // place a mistyped address is reported, and it may hold a password.
  REDIS_URL: z.url().refine(redisReadsAHost, 'must begin redis:// or rediss://'),
  // What every key this application writes to Redis begins with. It is the
  // whole of Quillet's namespace, not a prefix in front of one: `q:` is what
  // every deployment has used, and moving it moves the sessions, the rate-limit
  // counters, the delivery cache and the transform locks together.
  //
  // A setting rather than a constant because a Redis is often shared — by two
  // Quillets on one managed instance, and by two test runs on one container,
  // which is what it was added for. Two runs under one namespace flush each
  // other's data out mid-flight; under namespaces of their own they cannot see
  // each other at all.
  REDIS_KEY_PREFIX: z.string().min(1).default('q:'),
  SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
  BASE_URL: z.url(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // The commit this build came from, for `GET /api/v1/about` to report beside
  // the package version. The Docker image fills it from its `REVISION` build
  // argument; a checkout running from source leaves it empty, which the
  // config turns into "unknown" (`null`) rather than reporting an empty string.
  BUILD_REVISION: z.string().trim().default(''),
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
  // Whether the password sign-up form is open. `closed` turns the route off for
  // everyone; accounts made through a provider below are unaffected, because
  // organisation membership is the allow-list there.
  AUTH_REGISTRATION: z.enum(['open', 'closed']).default('open'),
  // `trim` on the two credentials of each: a value that is only whitespace is
  // a variable somebody meant to fill, and trimming is what lets the emptiness
  // check below catch it rather than handing " " to the provider as a secret.
  //
  // Each provider has a switch and three variables read only under `on`, the
  // way `ASSET_S3_*` is read only under `s3`: `.env.example` ships them filled
  // with placeholders beside `off`, and a copied file boots without a button
  // that could only fail.
  AUTH_GITHUB: z.enum(['on', 'off']).default('off'),
  AUTH_GITHUB_CLIENT_ID: z.string().trim().default(''),
  AUTH_GITHUB_CLIENT_SECRET: z.string().trim().default(''),
  AUTH_GITHUB_ALLOWED_ORGS: allowList,
  AUTH_GOOGLE: z.enum(['on', 'off']).default('off'),
  AUTH_GOOGLE_CLIENT_ID: z.string().trim().default(''),
  AUTH_GOOGLE_CLIENT_SECRET: z.string().trim().default(''),
  AUTH_GOOGLE_ALLOWED_DOMAINS: allowList,
  // Counted per delivery key rather than per address — see `rate-limit.ts`.
  // Counted per address, and reached before the credential is verified — see
  // `DELIVERY_PREAUTH_RATE_LIMIT_DEFAULT`.
  DELIVERY_PREAUTH_RATE_LIMIT: z.coerce
    .number()
    .int()
    .positive()
    .default(DELIVERY_PREAUTH_RATE_LIMIT_DEFAULT),
  DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS_DEFAULT),
  // How many Argon2 verifications may run at once in this process.
  KEY_VERIFY_CONCURRENCY: z.coerce
    .number()
    .int()
    .positive()
    .default(KEY_VERIFY_CONCURRENCY_DEFAULT),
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
  // The body ceiling for the import route alone, in the same `bytes`
  // spellings. An archive's metadata is every version of every document with
  // its body, which is tens of megabytes for a real project and nothing like
  // the ten megabytes a push needs — so the limit is raised for one route
  // rather than for the whole API. The CLI sends it gzipped, which this is
  // measured after.
  IMPORT_MAX_BYTES: byteSize(IMPORT_MAX_BYTES_DEFAULT),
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
  // Which surfaces this process serves (§8). The modules load whatever these
  // say — events are in-process, and a publish through an MCP tool on a pod
  // without the search listener would never reach the index — so a switch is a
  // gate on the routes, not a different application. `/healthz` and `/readyz`
  // answer under every combination; all three off is refused below.
  SERVE_API: role('on'),
  SERVE_DASHBOARD: role('on'),
  SERVE_MCP: role('off'),
  // Where an asset's bytes live. `disk` is a mounted volume; `s3` is any
  // S3-compatible bucket. Nothing outside `assets/store/` knows which is running.
  ASSET_BACKEND: z.enum(['disk', 's3']).default('disk'),
  // A relative path resolves against `apps/api`, as `DASHBOARD_DIST` does. The
  // Docker image sets none, so a container without a volume fails at boot
  // rather than writing into a read-only layer.
  ASSET_DISK_ROOT: z.string().min(1).default(ASSET_DISK_ROOT_DEFAULT),
  // The S3 group. Required together under `s3` and ignored under `disk` — see
  // the `superRefine` below for why it is not refused.
  ASSET_S3_ENDPOINT: z.url().optional(),
  ASSET_S3_REGION: z.string().min(1).default('us-east-1'),
  ASSET_S3_BUCKET: z.string().min(1).optional(),
  ASSET_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  ASSET_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  ASSET_S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  // Held to the *asset key* grammar, not a looser one of its own: it is
  // prepended to every key an adapter addresses, and a second pattern here is
  // how `../escape` became an accepted prefix while the keys under it were
  // refused. A trailing slash is accepted and removed: the grammar allows one
  // (a key may name a directory), but the store joins prefix and key with a
  // slash of its own, so `assets/` would build `assets//<key>` and every upload
  // would be refused. The refine runs first, so `/` and `assets//` still fail.
  ASSET_S3_PREFIX: z
    .string()
    .default('')
    .refine(
      (prefix) => prefix === '' || isAssetKey(prefix),
      'letters, digits, `.`, `_`, `-` and `/` only, with no leading slash and no empty, `.` or `..` segment',
    )
    .transform((prefix) => (prefix.endsWith('/') ? prefix.slice(0, -1) : prefix)),
  // A CDN in front of `/d/v1/*/assets/*`. No trailing slash, because every URL
  // this API hands out is built by concatenating a path onto it.
  ASSET_PUBLIC_URL: z
    .union([z.literal(''), z.url().refine((u) => !u.endsWith('/'), 'must not end in a slash')])
    .default(''),
  // Overrides the key derived from SESSION_SECRET for signing private asset
  // URLs, so an operator can rotate asset links without logging anyone out.
  // `''` is treated as unset, the way ASSET_PUBLIC_URL is just above — so a
  // deployment that wants to derive the key can blank this rather than delete
  // it, and `env-example.spec.ts`'s "every variable gets a value" rule and an
  // actually-unset override are not in tension.
  ASSET_SIGNING_SECRET: z
    .union([z.literal(''), z.string().min(32, 'must be at least 32 characters')])
    .optional(),
  ASSET_MAX_BYTES: byteSize('25mb'),
  // `0` is unlimited.
  ASSET_PROJECT_QUOTA_BYTES: byteSize('5gb'),
  ASSET_MIME_ALLOWLIST: z
    .string()
    .default(ASSET_MIME_ALLOWLIST_DEFAULT.join(','))
    .transform((text) =>
      text
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    )
    .refine(
      (list) => list.length > 0 && list.every((t) => MIME_TYPE.test(t)),
      'comma-separated media types',
    ),
  // Deduplicated and sorted here rather than at every use: the effective-width
  // rule reads them in order, and a deployment should not have to.
  ASSET_IMAGE_WIDTHS: z
    .string()
    .default(ASSET_IMAGE_WIDTHS_DEFAULT.join(','))
    .transform((text) =>
      [...new Set(text.split(',').map((t) => Number(t.trim())))].sort((a, b) => a - b),
    )
    .refine(
      (list) => list.length > 0 && list.every((w) => Number.isInteger(w) && w > 0),
      'comma-separated positive integers',
    ),
  // Counted per actor — a session user or a CLI key — rather than per address.
  ASSET_UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(60),
  ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  // The variant route's memory ceiling. See `AssetConfig.transformConcurrency`
  // for where the four comes from.
  ASSET_TRANSFORM_CONCURRENCY: z.coerce.number().int().positive().default(4),
  // Encrypts every subscription's secret at rest (§7.1). Required: a
  // deployment that could mint subscriptions it cannot sign for is worse than
  // one that refuses to start. Losing it means a rotate per subscription.
  WEBHOOK_SECRET_KEY: base64Key32,
  // `1` accepts `http://` webhook URLs. Local development and the suites; never
  // production. A separate switch from the private-network one because they
  // are separate decisions (§7.2).
  WEBHOOK_ALLOW_HTTP: flag('0'),
  // `1` lets a webhook reach private, loopback and link-local addresses — a
  // consumer in the same cluster, and the suites' receiver on 127.0.0.1.
  WEBHOOK_ALLOW_PRIVATE_NETWORKS: flag('0'),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(WEBHOOK_TIMEOUT_MS_DEFAULT),
  WEBHOOK_RATE_LIMIT: z.coerce.number().int().positive().default(WEBHOOK_RATE_LIMIT_DEFAULT),
  // `0` keeps this process from running the delivery loop: the e2e suites,
  // which drive delivery by hand, and a future dedicated worker deployment.
  WEBHOOK_WORKER: flag('1'),
  // The authorization server `/mcp` sends an assistant to for sign-in (§5.1).
  // Unset is `BASE_URL`, which is right for every instance that serves the API
  // itself; an MCP-only instance names the full one here. `''` is unset, the
  // way `ASSET_SIGNING_SECRET` is, so a template can carry a value and a
  // deployment can still blank it back to the default.
  // An origin and nothing more, checked by `isBareOrigin`, and said with the
  // variable's name because the line is all an operator sees of a refused boot.
  MCP_ISSUER_URL: z
    .union([z.literal(''), z.url()])
    .optional()
    .refine((text) => !text || isBareOrigin(text), {
      message:
        'MCP_ISSUER_URL must be a bare http(s) origin, such as https://cms.example.com — no path, query, fragment or credentials',
    }),
  // The other `/mcp` endpoints of this installation that the authorization
  // server accepts as a token's `resource` (§5.1) — the hosts of a split
  // deployment, beside `${BASE_URL}/mcp`, which is always accepted. Kept as
  // written, because a `resource` is compared as a string: an entry is held to
  // being an http(s) URL whose path is exactly `/mcp`, so a typo is refused at
  // boot rather than discovered as an `invalid_target` on somebody's laptop.
  MCP_RESOURCE_URLS: z
    .string()
    .trim()
    .default('')
    .transform((text) =>
      text
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    )
    .superRefine((list, ctx) => {
      for (const entry of list) {
        if (!isMcpEndpoint(entry))
          ctx.addIssue({
            code: 'custom',
            message: `${entry} is not an http(s) URL ending in /mcp`,
          })
      }
    }),
  // Counted per token (`actorBudget`), the way promotions are per actor.
  MCP_RATE_LIMIT: z.coerce.number().int().positive().default(MCP_RATE_LIMIT_DEFAULT),
  MCP_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(MCP_RATE_LIMIT_WINDOW_MS_DEFAULT),
  // Sixty a minute lets the dashboard drain a 20 000-document report (40 pages)
  // and promote it (40 chunks) in one sitting, and stops a key from turning
  // promote into a write loop (§10).
  PROMOTION_RATE_LIMIT: z.coerce.number().int().positive().default(PROMOTION_RATE_LIMIT_DEFAULT),
  PROMOTION_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT),
})

/** What an `s3` backend cannot be configured without. */
const S3_REQUIRED = [
  'ASSET_S3_ENDPOINT',
  'ASSET_S3_BUCKET',
  'ASSET_S3_ACCESS_KEY_ID',
  'ASSET_S3_SECRET_ACCESS_KEY',
] as const

/**
 * What a provider cannot be turned on without.
 *
 * Read the way the S3 group is: ignored under `off`, one issue per missing
 * variable under `on`, so a half-configured provider is fixed in one pass.
 */
const PROVIDER_REQUIRED = {
  AUTH_GITHUB: ['AUTH_GITHUB_CLIENT_ID', 'AUTH_GITHUB_CLIENT_SECRET', 'AUTH_GITHUB_ALLOWED_ORGS'],
  AUTH_GOOGLE: [
    'AUTH_GOOGLE_CLIENT_ID',
    'AUTH_GOOGLE_CLIENT_SECRET',
    'AUTH_GOOGLE_ALLOWED_DOMAINS',
  ],
} as const

/**
 * The S3 group is required together under `s3` and *ignored* under `disk`
 * rather than refused.
 *
 * `.env.example` ships the S3 lines filled in for the compose MinIO beside
 * `ASSET_BACKEND=disk`, because `env-example.spec.ts` requires every variable
 * the schema reads to carry a non-empty value — so refusing a set S3 variable
 * under `disk` would mean the committed template could not boot. One issue per
 * missing variable, so a misconfiguration is fixed in one pass.
 */
const schema = shape.superRefine((v, ctx) => {
  // No path: the mistake is the combination, not any one of the three.
  if (v.SERVE_API === 'off' && v.SERVE_DASHBOARD === 'off' && v.SERVE_MCP === 'off')
    ctx.addIssue({
      code: 'custom',
      path: [],
      message: 'SERVE_API, SERVE_DASHBOARD and SERVE_MCP are all off: turn at least one on',
    })
  for (const [toggle, names] of Object.entries(PROVIDER_REQUIRED)) {
    if (v[toggle as keyof typeof PROVIDER_REQUIRED] !== 'on') continue
    for (const name of names) {
      const value = v[name]
      if (value === '' || (Array.isArray(value) && value.length === 0))
        ctx.addIssue({ code: 'custom', path: [name], message: `required when ${toggle}=on` })
    }
  }
  if (v.ASSET_BACKEND !== 's3') return
  for (const name of S3_REQUIRED) {
    if (!v[name])
      ctx.addIssue({ code: 'custom', path: [name], message: 'required when ASSET_BACKEND=s3' })
  }
})

/**
 * Every variable this application reads, in schema order.
 *
 * Exported so `.env.example` can be checked against it: a variable added here
 * and left out of the template is a deployment that boots and then falls over
 * on its first request.
 */
export const CONFIG_VARIABLES: readonly string[] = Object.keys(shape.shape)

export type AppConfig = {
  port: number
  mongoUri: string
  redisUrl: string
  /** Every Redis key this process writes starts with this. Never empty. */
  redisKeyPrefix: string
  sessionSecret: string
  baseUrl: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  /** The commit this build came from, or `null` when the build did not say. */
  revision: string | null
  trustProxy: number
  authRateLimit: number
  authRateLimitWindowMs: number
  deliveryPreAuthRateLimit: number
  deliveryPreAuthRateLimitWindowMs: number
  /** How many key verifications may hash at once in this process. */
  keyVerifyConcurrency: number
  deliveryRateLimit: number
  deliveryRateLimitWindowMs: number
  /** One budget per actor across compare, promote and clone (§10). */
  promotionRateLimit: number
  promotionRateLimitWindowMs: number
  jsonBodyLimit: string
  /** The import route's own ceiling, in bytes. Every other route uses `jsonBodyLimit`. */
  importMaxBytes: number
  shutdownGraceMs: number
  /** Absolute, whatever was written in the environment. */
  dashboardDist: string
  /** Which surfaces this process serves (§8). Never all `false`. */
  serve: ServeConfig
  mcp: McpConfig
  auth: AuthConfig
  assets: AssetConfig
  webhooks: WebhookConfig
}

/**
 * The role switches, as booleans (§8.1).
 *
 * Gates rather than module lists: every module loads under every combination,
 * and these decide only which routes answer.
 */
export type ServeConfig = {
  /** `/api/v1/*`, `/d/v1/*`, the OAuth authorization-server routes and `/about`. */
  api: boolean
  /** The static dashboard and its fallback, when a build is present. */
  dashboard: boolean
  /** `/mcp` and its protected-resource metadata. */
  mcp: boolean
}

/** The MCP endpoint's settings (§5.1, §6.2). */
export type McpConfig = {
  /** The authorization server `/mcp` names: `MCP_ISSUER_URL`, or `BASE_URL` when unset. */
  issuerUrl: string
  /** The other `/mcp` URLs accepted as `resource`, as written. Empty by default. */
  resourceUrls: string[]
  /** Calls per token per window. */
  rateLimit: number
  rateLimitWindowMs: number
}

/** The webhook slice's settings, decoded once (§8). */
export type WebhookConfig = {
  /** The 32 raw bytes, not the base64: what `SecretBox` takes. */
  secretKey: Buffer
  allowHttp: boolean
  allowPrivateNetworks: boolean
  timeoutMs: number
  rateLimit: number
  worker: boolean
}

/**
 * One provider's credentials and allow-list.
 *
 * One shape for both providers, so the code that talks to them differs only in
 * what `allowed` is compared against: organisation logins for GitHub, hosted
 * domains for Google.
 */
export type OAuthProviderConfig = {
  clientId: string
  clientSecret: string
  /** Lower-cased and de-duplicated at parse time. Never empty. */
  allowed: string[]
}

export type AuthConfig = {
  registration: 'open' | 'closed'
  /** `null` under `AUTH_GITHUB=off`. `allowed` is the org logins. */
  github: OAuthProviderConfig | null
  /** `null` under `AUTH_GOOGLE=off`. `allowed` is the Workspace domains, or `*` for any account. */
  google: OAuthProviderConfig | null
}

export type S3Config = {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  forcePathStyle: boolean
  prefix: string
}

export type AssetConfig = {
  backend: 'disk' | 's3'
  /** Absolute, resolved against `apps/api` like `dashboardDist`. */
  diskRoot: string
  /** The bucket's settings under `s3`, and `null` under `disk`. */
  s3: S3Config | null
  /** A CDN origin in front of the delivery routes, or `null` for `BASE_URL`. */
  publicUrl: string | null
  /** `null` derives the key from `SESSION_SECRET`. */
  signingSecret: string | null
  maxBytes: number
  /** `0` is unlimited. */
  projectQuotaBytes: number
  mimeAllowlist: string[]
  imageWidths: number[]
  uploadRateLimit: number
  uploadRateLimitWindowMs: number
  /**
   * How many transforms one process runs at once (§7.2).
   *
   * A memory bound and a denial-of-service control, not a throughput knob:
   * this route is public and unauthenticated, and nothing else caps how much
   * of the pod a burst of distinct cold `?w=` URLs can take. `sharp`'s own
   * `concurrency(2)` does not do it — it bounds libvips' worker threads
   * *inside* one pipeline, not the number of pipelines, and six concurrent
   * 23.5-megapixel transforms were measured at 396 MB peak RSS against 172 MB
   * for the same six run one after another.
   *
   * Four is the application's default, for an install with no memory limit:
   * at §7.6's ~200 MB for a 50-megapixel decode, four in flight is roughly
   * 800 MB of transform working set at the very worst. The chart sets two, to
   * fit its 768Mi limit. The thirty-two this used to permit was several
   * gigabytes — the pod died of it long before anyone saw the 503 that exists
   * to stop the pod dying of it. Raise it only alongside the container's memory
   * limit.
   */
  transformConcurrency: number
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
    // An issue about a combination has no one variable to name, so it is
    // written as its own sentence rather than after an empty `: `.
    const lines = result.error.issues.map((i) =>
      i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message,
    )
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}`)
  }
  const v = result.data
  return {
    port: v.PORT,
    mongoUri: v.MONGO_URI,
    redisUrl: v.REDIS_URL,
    redisKeyPrefix: v.REDIS_KEY_PREFIX,
    sessionSecret: v.SESSION_SECRET,
    baseUrl: v.BASE_URL,
    logLevel: v.LOG_LEVEL,
    revision: v.BUILD_REVISION || null,
    trustProxy: v.TRUST_PROXY,
    authRateLimit: v.AUTH_RATE_LIMIT,
    authRateLimitWindowMs: v.AUTH_RATE_LIMIT_WINDOW_MS,
    deliveryPreAuthRateLimit: v.DELIVERY_PREAUTH_RATE_LIMIT,
    deliveryPreAuthRateLimitWindowMs: v.DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS,
    keyVerifyConcurrency: v.KEY_VERIFY_CONCURRENCY,
    deliveryRateLimit: v.DELIVERY_RATE_LIMIT,
    deliveryRateLimitWindowMs: v.DELIVERY_RATE_LIMIT_WINDOW_MS,
    promotionRateLimit: v.PROMOTION_RATE_LIMIT,
    promotionRateLimitWindowMs: v.PROMOTION_RATE_LIMIT_WINDOW_MS,
    jsonBodyLimit: v.JSON_BODY_LIMIT,
    importMaxBytes: v.IMPORT_MAX_BYTES,
    shutdownGraceMs: v.SHUTDOWN_GRACE_MS,
    dashboardDist: resolveAgainstApi(v.DASHBOARD_DIST),
    serve: {
      api: v.SERVE_API === 'on',
      dashboard: v.SERVE_DASHBOARD === 'on',
      mcp: v.SERVE_MCP === 'on',
    },
    mcp: {
      issuerUrl: v.MCP_ISSUER_URL || v.BASE_URL,
      resourceUrls: v.MCP_RESOURCE_URLS,
      rateLimit: v.MCP_RATE_LIMIT,
      rateLimitWindowMs: v.MCP_RATE_LIMIT_WINDOW_MS,
    },
    auth: {
      registration: v.AUTH_REGISTRATION,
      // Built only under `on`, the way `assets.s3` is under `s3`: the
      // `superRefine` above has already established that every part is there.
      github:
        v.AUTH_GITHUB === 'on'
          ? {
              clientId: v.AUTH_GITHUB_CLIENT_ID,
              clientSecret: v.AUTH_GITHUB_CLIENT_SECRET,
              allowed: v.AUTH_GITHUB_ALLOWED_ORGS,
            }
          : null,
      google:
        v.AUTH_GOOGLE === 'on'
          ? {
              clientId: v.AUTH_GOOGLE_CLIENT_ID,
              clientSecret: v.AUTH_GOOGLE_CLIENT_SECRET,
              allowed: v.AUTH_GOOGLE_ALLOWED_DOMAINS,
            }
          : null,
    },
    assets: {
      backend: v.ASSET_BACKEND,
      diskRoot: resolveAgainstApi(v.ASSET_DISK_ROOT),
      // Built only under `s3`: `superRefine` above has already established
      // that every part of it is there, which is what makes this cast-free.
      s3:
        v.ASSET_BACKEND === 's3'
          ? {
              endpoint: v.ASSET_S3_ENDPOINT!,
              region: v.ASSET_S3_REGION,
              bucket: v.ASSET_S3_BUCKET!,
              accessKeyId: v.ASSET_S3_ACCESS_KEY_ID!,
              secretAccessKey: v.ASSET_S3_SECRET_ACCESS_KEY!,
              forcePathStyle: v.ASSET_S3_FORCE_PATH_STYLE === 'true',
              prefix: v.ASSET_S3_PREFIX,
            }
          : null,
      publicUrl: v.ASSET_PUBLIC_URL || null,
      signingSecret: v.ASSET_SIGNING_SECRET || null,
      maxBytes: v.ASSET_MAX_BYTES,
      projectQuotaBytes: v.ASSET_PROJECT_QUOTA_BYTES,
      mimeAllowlist: v.ASSET_MIME_ALLOWLIST,
      imageWidths: v.ASSET_IMAGE_WIDTHS,
      uploadRateLimit: v.ASSET_UPLOAD_RATE_LIMIT,
      uploadRateLimitWindowMs: v.ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS,
      transformConcurrency: v.ASSET_TRANSFORM_CONCURRENCY,
    },
    webhooks: {
      secretKey: Buffer.from(v.WEBHOOK_SECRET_KEY, 'base64'),
      allowHttp: v.WEBHOOK_ALLOW_HTTP,
      allowPrivateNetworks: v.WEBHOOK_ALLOW_PRIVATE_NETWORKS,
      timeoutMs: v.WEBHOOK_TIMEOUT_MS,
      rateLimit: v.WEBHOOK_RATE_LIMIT,
      worker: v.WEBHOOK_WORKER,
    },
  }
}
