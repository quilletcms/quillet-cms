import type { INestApplication } from '@nestjs/common'
import cookieParser from 'cookie-parser'

/**
 * Everything the running process and the test harness must both apply.
 *
 * It exists so the two can never drift: a middleware added to `main.ts` alone
 * would be missing under test, and the suite would happily prove behaviour the
 * deployed API does not have.
 */
export function configureApp(app: INestApplication): void {
  // Sessions arrive in a cookie, and nothing reads `req.cookies` without this.
  app.use(cookieParser())
}
