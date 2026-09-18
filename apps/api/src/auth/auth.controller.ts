import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { AuthService } from './auth.service'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { NOT_SIGNED_IN, SessionGuard } from './guards/session.guard'
import { SESSION_COOKIE, expiredSessionCookieOptions, sessionCookieOptions } from './session.cookie'

// `z.email()` is the zod 4 spelling. Twelve characters rather than a character
// -class rule: length is what actually resists guessing, and rules about
// symbols only push people towards "Passw0rd!".
const registerSchema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(12, 'Use at least 12 characters.'),
  name: z.string().trim().min(1, 'Enter your name.'),
})

// Shape only. Sign-in must not tell the caller that an address is well formed
// or long enough — every judgement about the *value* is answered by the one
// generic 401 below, so nothing here can become an enumeration channel. What it
// does do is keep `{"email": {"$ne": null}}` from reaching the query layer.
const loginSchema = z.object({
  email: z.string('Enter your email address.'),
  password: z.string('Enter your password.'),
})

/** One answer for a wrong password and for an address with no account. */
const BAD_CREDENTIALS = 'That email and password do not match.'

/** What `AUTH_REGISTRATION=closed` answers, before anything is read. */
const REGISTRATION_CLOSED = 'Registration is closed.'

/** What the session cookie header says, for a client that has to store it. */
const SET_COOKIE = {
  'Set-Cookie': {
    description:
      'The session cookie: `HttpOnly`, `SameSite=Lax`, and `Secure` when the API is ' +
      'reached over https. A browser stores it without help; anything else should ' +
      'use an API key instead of replaying this.',
    schema: { type: 'string' },
  },
}

@Controller('api/v1/auth')
@ApiResource('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.register',
    summary: 'Create an account',
    description:
      'Rate limited per address. Registering does not sign you in: call `login` next. ' +
      'Answers 403 while `AUTH_REGISTRATION=closed`.',
    auth: [],
    body: registerSchema,
    status: 201,
    response: view('UserView'),
    responseDescription: 'The account that was created.',
    errors: ['forbidden', 'validation', 'rateLimited', 'unavailable'],
  })
  async register(@Body() body: unknown) {
    // Before the body is looked at: nothing about a closed door is negotiable.
    if (this.auth.registrationClosed) throw new ForbiddenException(REGISTRATION_CLOSED)
    const parsed = registerSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not create the account.')
    }
    const user = await this.auth.register(parsed.data.email, parsed.data.password, parsed.data.name)
    return { id: user._id.toString(), email: user.email, name: user.name }
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.login',
    summary: 'Sign in',
    description:
      'Sets the session cookie. A wrong password and an address with no account get ' +
      'the same 401, on purpose — the response must not say which addresses exist.',
    auth: [],
    body: loginSchema,
    status: 200,
    response: view('UserView'),
    responseDescription: 'The person who signed in.',
    responseHeaders: SET_COOKIE,
    errors: ['unauthorized', 'validation', 'rateLimited', 'unavailable'],
  })
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not sign you in.')
    }
    const result = await this.auth.login(parsed.data.email, parsed.data.password)
    if (!result) throw new UnauthorizedException(BAD_CREDENTIALS)
    res.cookie(SESSION_COOKIE, result.token, sessionCookieOptions(this.auth.secureCookies))
    return result.user
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'auth.logout',
    summary: 'Sign out',
    description: 'Destroys the session server-side and expires the cookie.',
    auth: [SESSION_AUTH],
    status: 204,
    responseDescription: 'Signed out.',
    responseHeaders: SET_COOKIE,
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.signedCookies?.[SESSION_COOKIE])
    // `SessionGuard` has already re-issued the cookie on the way in, and
    // `clearCookie` appends rather than replaces. Dropping the header first
    // means the response carries exactly one instruction about this cookie.
    res.removeHeader('Set-Cookie')
    // Same attributes as when it was set, or the browser keeps the old cookie.
    res.clearCookie(SESSION_COOKIE, expiredSessionCookieOptions(this.auth.secureCookies))
  }

  @Get('options')
  @ApiRoute({
    id: 'auth.options',
    summary: 'The ways in',
    description:
      'Whether the password sign-up form is open and which providers are configured. ' +
      'Public and cheap: it is what the sign-in page draws itself from.',
    auth: [],
    status: 200,
    response: view('AuthOptionsView'),
    responseDescription: 'What the sign-in page may offer.',
  })
  options() {
    return this.auth.options()
  }

  @Get('me')
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'auth.me',
    summary: 'The signed-in person',
    description: 'Who the session cookie belongs to. Also refreshes the session’s idle timer.',
    auth: [SESSION_AUTH],
    status: 200,
    response: view('UserView'),
    responseDescription: 'The person the session belongs to.',
  })
  async me(@Req() req: Request) {
    const actor = req.actor
    // The guard above always leaves a user actor behind; this narrows the type
    // and turns a route accidentally mounted without it into a 401, not a crash.
    if (actor?.kind !== 'user') throw new UnauthorizedException(NOT_SIGNED_IN)
    const profile = await this.auth.profile(actor.userId)
    if (!profile) throw new UnauthorizedException(NOT_SIGNED_IN)
    return profile
  }
}
