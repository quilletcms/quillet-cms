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

  // A hop count, never `true`: `true` trusts the whole `X-Forwarded-For` chain,
  // so any caller could prepend an address of its choosing and get a fresh rate
  // limit budget per request. Counting back exactly as many hops as we actually
  // deploy behind means `req.ip` is the address the outermost proxy saw.
  if (config.trustProxy > 0) {
    // `getInstance()` is untyped on the adapter interface; under
    // `platform-express` it is the express application itself.
    const express = app.getHttpAdapter().getInstance() as Express
    express.set('trust proxy', config.trustProxy)
  }
}
