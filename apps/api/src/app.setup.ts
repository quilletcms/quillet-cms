import type { INestApplication } from '@nestjs/common'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import type { Express } from 'express'
import { ShutdownService } from './app/lifecycle'
import { ConfigService } from './config/config.module'
import { DELIVERY_PREFIX } from './delivery/delivery.path'

/** Everything a browser needs in order to use a delivery key from a page. */
const DELIVERY_CORS: cors.CorsOptions = {
  // Any site may read its own published content — which is the point of a
  // delivery key existing.
  origin: '*',
  methods: ['GET', 'HEAD', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'If-None-Match', 'Content-Type'],
  // A cross-origin response otherwise exposes only a short safelist, and
  // without `ETag` the SDK cannot send the `If-None-Match` that makes the
  // second read cost a 304. The last three are the bytes route's (§6.1):
  // `Range` is safelisted for a single range, so a cross-origin `fetch` may
  // send one with no preflight — and used to get back a 206 whose
  // `Content-Range` it was not allowed to read.
  exposedHeaders: [
    'ETag',
    'Cache-Control',
    'X-Request-Id',
    'Accept-Ranges',
    'Content-Range',
    'Content-Disposition',
  ],
  // Ten minutes of not re-asking. The policy above changes with a deploy, not
  // with a request.
  maxAge: 600,
  // No cookies, ever: `Access-Control-Allow-Credentials` next to a wildcard
  // origin is refused by browsers anyway, and a delivery key is not a session.
  credentials: false,
}

/**
 * The paths an MCP client calls from a browser (design §6.1): the endpoint
 * itself, both discovery documents, and the three authorization-server routes
 * that take no cookie.
 *
 * Named one by one rather than as `/api/v1/oauth`: the approval routes under
 * that prefix (`/authorize`) are session routes, and an allowed origin there
 * would let any page approve an app on behalf of whoever is signed in. The
 * rest authenticate with nothing the browser attaches by itself — a bearer the
 * client sets, a PKCE verifier, a client id — so a wildcard gives away nothing,
 * and browser-hosted clients (MCP Inspector, web IDEs) cannot work without it.
 */
const MCP_CORS_PATHS = [
  '/mcp',
  '/.well-known',
  '/api/v1/oauth/register',
  '/api/v1/oauth/token',
  '/api/v1/oauth/revoke',
]

/** What a browser-hosted MCP client needs on those paths. */
const MCP_CORS: cors.CorsOptions = {
  origin: '*',
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  // `Mcp-Protocol-Version` and `Mcp-Session-Id` are the transport's own; the
  // server is stateless and never issues a session id, but a client that sends
  // one must not have its preflight refused for it.
  allowedHeaders: [
    'Authorization',
    'Content-Type',
    'Mcp-Protocol-Version',
    'Mcp-Session-Id',
    'Accept',
  ],
  // `WWW-Authenticate` is how a client finds the sign-in from a 401 (§5.1), and
  // a cross-origin client cannot read it unless it is exposed. `Retry-After`
  // likewise: it is what a 429 from the MCP or auth budget says to wait, and a
  // client that cannot read it can only guess, or retry at once.
  exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'X-Request-Id', 'Retry-After'],
  // No cookies, as on delivery: nothing on these paths reads one.
  credentials: false,
  maxAge: 600,
}

/**
 * Everything the running process and the test harness must both apply.
 *
 * It exists so the two can never drift: a middleware added to `main.ts` alone
 * would be missing under test, and the suite would happily prove behaviour the
 * deployed API does not have.
 *
 * The JSON body parser is the one piece of request handling that is *not* here:
 * it lives in `AppModule` as `JsonBodyMiddleware`, so that a body it cannot
 * read is refused by this API's exception filter rather than by Express's own
 * error page. See the comment on that class.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService).get()

  // First, so a request is counted for the whole time it is being answered —
  // including the time spent in every middleware below.
  const shutdown = app.get(ShutdownService)
  shutdown.attach(app.getHttpServer())
  app.use(shutdown.track())

  // Sessions arrive in a cookie, and nothing reads `req.signedCookies` without
  // this. The secret is what signs them: a session token is a bearer credential
  // and the signature is what makes a cookie the *server* issued distinguishable
  // from a string somebody put in a header. Rotating `SESSION_SECRET` therefore
  // invalidates every session in one move, without touching the store.
  app.use(cookieParser(config.sessionSecret))

  // Only the delivery API, and scoped by path rather than applied with
  // `enableCors()`, which would put the headers on the management API too. It
  // is a public read surface authenticated by a key the caller puts in a
  // header, so a wildcard origin gives away nothing that the key did not
  // already open. The management API is the opposite: it authenticates with a
  // cookie the browser attaches by itself, the dashboard that calls it is
  // same-origin, and an allowed origin there would be an invitation for any
  // page on the internet to act as whoever is signed in.
  app.use(DELIVERY_PREFIX, cors(DELIVERY_CORS))
  // The same argument for the MCP surface and the cookie-less half of the
  // authorization server, path by path; see `MCP_CORS_PATHS`.
  app.use(MCP_CORS_PATHS, cors(MCP_CORS))

  // A hop count, never `true`: `true` trusts the whole `X-Forwarded-For` chain,
  // so any caller could prepend an address of its choosing and get a fresh rate
  // limit budget per request. Counting back exactly as many hops as we actually
  // deploy behind means `req.ip` is the address the outermost proxy saw.
  // `getInstance()` is untyped on the adapter interface; under
  // `platform-express` it is the express application itself.
  const express = app.getHttpAdapter().getInstance() as Express

  if (config.trustProxy > 0) {
    express.set('trust proxy', config.trustProxy)
  }

  // Every validator this API serves is one it chose: the delivery answer's
  // `W/"<contentHash>"`, an asset's strong sha256 tag, the locale catalogue's
  // and the types endpoint's. Express's own weak ETag is generated for any
  // JSON body that does not already carry one, which meant the *failure
  // envelopes* wore a validator — a refused `?w=` came back `422` with
  // `Cache-Control: no-store` and `ETag: W/"83-…"` beside it, the one answer on
  // that route still carrying a tag after `retract()` had stripped the asset's.
  // Harmless (a `no-store` answer is not stored) and still wrong: a validator
  // is a promise about an answer that can be revalidated, and none of these
  // can. Off here rather than per-response, because there is no per-response
  // switch and because "this API issues its own tags" is one rule.
  express.set('etag', false)
}
