import type { INestApplication } from '@nestjs/common'
import cookieParser from 'cookie-parser'
import type { Express } from 'express'
import { ConfigService } from './config/config.module'

/**
 * Everything the running process and the test harness must both apply.
 *
 * It exists so the two can never drift: a middleware added to `main.ts` alone
 * would be missing under test, and the suite would happily prove behaviour the
 * deployed API does not have.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService).get()

  // Sessions arrive in a cookie, and nothing reads `req.cookies` without this.
  app.use(cookieParser())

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
