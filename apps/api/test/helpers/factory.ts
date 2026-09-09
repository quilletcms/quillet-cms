import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

export type TestUser = { id: string; email: string; name: string }

export type RegisteredUser = {
  /** Ready to hand to `.set('Cookie', cookie)` on any authenticated request. */
  cookie: string[]
  user: TestUser
}

export type RegisterOptions = {
  email?: string
  password?: string
  name?: string
}

/** Long enough to satisfy the registration rule, and not a real credential. */
const DEFAULT_PASSWORD = 'correct horse battery staple'

let sequence = 0

/**
 * A unique address per call. The worker id keeps parallel suites apart even
 * though they share nothing but the clock, and the counter keeps two calls
 * inside the same millisecond apart.
 */
function uniqueEmail(): string {
  return `user-${process.env.JEST_WORKER_ID ?? '1'}-${Date.now()}-${++sequence}@example.test`
}

/**
 * Registers a user and logs them in, returning the session cookie every other
 * suite needs to make an authenticated request. Every later task's e2e tests
 * start here, so it goes through the real HTTP endpoints rather than the
 * database: a change that breaks sign-in breaks these suites too, loudly.
 *
 * Registration is rate limited per address, but `withTestApp` boots with
 * `AUTH_RATE_LIMIT=1000`, so a suite can create all the fixtures it needs.
 * Only a suite testing the limit itself passes a real one, through
 * `withTestApp({ env: { AUTH_RATE_LIMIT: '10' } })`.
 */
export async function registerAndLogin(
  app: INestApplication,
  options: RegisterOptions = {},
): Promise<RegisteredUser> {
  const email = options.email ?? uniqueEmail()
  const password = options.password ?? DEFAULT_PASSWORD
  const name = options.name ?? 'Test User'
  const http = request(app.getHttpServer())

  const registered = await http.post('/api/v1/auth/register').send({ email, password, name })
  if (registered.status !== 201) {
    throw new Error(`registerAndLogin: register failed with ${registered.status}`)
  }

  const loggedIn = await http.post('/api/v1/auth/login').send({ email, password })
  if (loggedIn.status !== 200) {
    throw new Error(`registerAndLogin: login failed with ${loggedIn.status}`)
  }

  const cookie = loggedIn.headers['set-cookie'] as unknown as string[] | undefined
  if (!cookie?.length) throw new Error('registerAndLogin: login set no session cookie')

  return { cookie, user: registered.body as TestUser }
}
