import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { INVALID_KEY } from '../keys/guards/api-key.guard'
import { DELIVERY_KEY_ON_MANAGEMENT_API } from '../projects/guards/project-role.guard'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { AuthService } from './auth.service'
import { ActorGuard } from './guards/actor.guard'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { NOT_SIGNED_IN } from './guards/session.guard'
import { OAuthSignInService } from './oauth/oauth-sign-in.service'
import {
  OAUTH_COOKIE,
  expiredOAuthCookieOptions,
  oauthCookieOptions,
  parseOAuthCookie,
} from './oauth/oauth.cookie'
import type { ProviderName } from './oauth/provider'
import { KeyIdentityService } from './key-identity.service'
import { SESSION_COOKIE, expiredSessionCookieOptions, sessionCookieOptions } from './session.cookie'
import type { MeView } from './views'

// `z.email()` is the zod 4 spelling. Twelve characters rather than a character
// -class rule: length is what actually resists guessing, and rules about
// symbols only push people towards "Passw0rd!".
const passwordRule = z.string().min(12, 'Use at least 12 characters.')

const registerSchema = z.object({
  email: z.email('Enter a valid email address.'),
  password: passwordRule,
  name: z.string().trim().min(1, 'Enter your name.'),
})

// The current password is shape only, as login's is: whether it is *right* is
// the service's verdict, filed under the same field. The new one is held to
// the rule registration enforces, from the same declaration, so the two routes
// cannot drift apart. Not the same password again: a change that changes
// nothing is almost always a slip in the form, and saying so is cheaper than
// letting somebody believe they rotated it.
/**
 * `currentPassword` is optional in shape only: the service asks for it
 * whenever the account has a password, and the 422 that answers a missing one
 * says the same as a wrong one's field. It is absent for good reason only on
 * an account a provider sign-in created, which has none to give.
 */
const changePasswordSchema = z
  .object({
    currentPassword: z.string('Enter your current password.').optional(),
    newPassword: passwordRule,
  })
  .refine((body) => body.newPassword !== body.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password that is different from your current one.',
  })

// Shape only. Sign-in must not tell the caller that an address is well formed
// or long enough — every judgement about the *value* is answered by the one
// generic 401 below, so nothing here can become an enumeration channel. What it
// does do is keep `{"email": {"$ne": null}}` from reaching the query layer.
const loginSchema = z.object({
  email: z.string('Enter your email address.'),
  password: z.string('Enter your password.'),
})

// Shape only, and lenient: a provider that sent something odd should reach the
// pipeline and be refused with a code the page can explain, not a 422 nobody sees.
// Bounded because the value travels on into a signed cookie, and a browser
// refuses one much past 4kB — `safeParse` then degrades an over-long redirect
// to no redirect at all, which lands on `/`.
const startSchema = z.object({ redirect: z.string().max(512).optional() })
const callbackSchema = z.object({
  code: z.string().optional(),
  state: z.string().optional(),
  error: z.string().optional(),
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

/** What a redirect route says about its answer. */
const REDIRECT = {
  Location: { description: 'Where the browser is sent next.', schema: { type: 'string' } },
}

const PROVIDER_OFF = 'That way of signing in is not enabled here.'

/**
 * What a token or a key is told when it tries to change the password.
 *
 * The session rule of design §4.3, for the same reason it applies to tokens: a
 * password is a credential that outlives every other, and a leaked token that
 * could set one would have made itself permanent. It says what to do about it,
 * because the caller is a person who can go and sign in.
 */
export const TOKEN_CANNOT_CHANGE_PASSWORD =
  'A personal access token cannot change your password. Sign in to the dashboard to change it.'

@Controller('api/v1/auth')
@ApiResource('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly oauth: OAuthSignInService,
    private readonly identities: KeyIdentityService,
  ) {}

  @Post('register')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.register',
    summary: 'Create an account',
    description:
      'Rate limited per address. Registering does not sign you in: call `login` next. ' +
      'Answers 404 while `AUTH_REGISTRATION=closed`, as if the route did not exist.',
    auth: [],
    body: registerSchema,
    status: 201,
    response: view('UserView'),
    responseDescription: 'The account that was created.',
    errors: ['notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async register(@Body() body: unknown) {
    // Before the body is looked at: nothing about a closed door is negotiable.
    // 404 rather than 403, like a provider that is off: a closed instance does
    // not have a sign-up route, and should not say that it would if asked nicely.
    if (this.auth.registrationClosed) throw new NotFoundException(REGISTRATION_CLOSED)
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
  @UseGuards(ActorGuard)
  @ApiRoute({
    id: 'auth.logout',
    summary: 'Sign out',
    description:
      'Destroys the session server-side and expires the cookie. A caller holding a ' +
      'personal access token or an API key has no session to end: it answers 204 and ' +
      'does nothing, because a credential that outlives this call is the honest answer ' +
      'and revoking one is a different route.',
    auth: [SESSION_AUTH, KEY_AUTH],
    status: 204,
    responseDescription: 'Signed out.',
    responseHeaders: SET_COOKIE,
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Only a session has anything to end. A token authenticates as the person
    // without any session behind it, so there is no cookie to clear and no
    // store entry to destroy — and clearing a cookie the caller never sent
    // would be an instruction about somebody else's browser (design §4.3).
    if (req.actor?.kind !== 'user' || req.actor.via !== 'session') return
    await this.auth.logout(req.signedCookies?.[SESSION_COOKIE])
    // `SessionGuard` has already re-issued the cookie on the way in, and
    // `clearCookie` appends rather than replaces. Dropping the header first
    // means the response carries exactly one instruction about this cookie.
    res.removeHeader('Set-Cookie')
    // Same attributes as when it was set, or the browser keeps the old cookie.
    res.clearCookie(SESSION_COOKIE, expiredSessionCookieOptions(this.auth.secureCookies))
  }

  @Post('password')
  @HttpCode(204)
  // The actor first, so the budget counts attempts by somebody signed in — the
  // guessing surface this limit exists for — rather than anonymous traffic.
  @UseGuards(ActorGuard, RateLimitGuard)
  @ApiRoute({
    id: 'auth.changePassword',
    summary: 'Change your password',
    description:
      'Verifies the current password and stores the new one, which is held to the same rule ' +
      'as registration. A wrong or missing current password is a 422 on `currentPassword`. ' +
      'An account that signs in with GitHub or Google and has no password yet (`hasPassword` ' +
      'on `auth.me` is false) sets its first one without a current password, and can then ' +
      'sign in with its email as well; a `currentPassword` sent anyway is ignored. Session ' +
      'only: a personal access token or an API key is refused, so a leaked credential cannot ' +
      'make itself permanent. Rate limited per address, like `login`.',
    auth: [SESSION_AUTH],
    body: changePasswordSchema,
    status: 204,
    responseDescription: 'The password is changed, or set. This session stays signed in.',
    errors: ['forbidden', 'validation', 'rateLimited', 'unavailable'],
  })
  async changePassword(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const actor = req.actor
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    if (actor.kind !== 'user' || actor.via !== 'session') {
      throw new ForbiddenException(TOKEN_CANNOT_CHANGE_PASSWORD)
    }
    const parsed = changePasswordSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        'Could not change the password.',
      )
    }
    await this.auth.changePassword(
      actor.userId,
      parsed.data.currentPassword,
      parsed.data.newPassword,
    )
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

  @Get('github')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.github',
    summary: 'Start signing in with GitHub',
    description:
      'Sets a short-lived state cookie and redirects the browser to GitHub. `redirect` is the ' +
      'dashboard path to land on afterwards; anything that is not a same-site path becomes `/`. ' +
      '404 while `AUTH_GITHUB=off`.',
    auth: [],
    query: startSchema,
    status: 302,
    responseDescription: 'Off to GitHub.',
    responseHeaders: REDIRECT,
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  startGithub(@Query() query: unknown, @Res() res: Response) {
    this.start('github', query, res)
  }

  @Get('github/callback')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.githubCallback',
    summary: 'Finish signing in with GitHub',
    description:
      'Where GitHub sends the browser back. Checks the state, exchanges the code, reads the ' +
      'verified email and the organisation memberships, and either sets the session cookie and ' +
      'redirects to the requested path, or redirects to `/login?error=<code>&provider=github`. ' +
      'The codes are `oauth_state`, `oauth_denied`, `oauth_no_email`, `oauth_not_member`, ' +
      '`oauth_no_account` (no account yet while `AUTH_REGISTRATION=closed`) and `oauth_failed`.',
    auth: [],
    query: callbackSchema,
    status: 302,
    responseDescription: 'Signed in, or turned away — the `Location` says which.',
    responseHeaders: { ...REDIRECT, ...SET_COOKIE },
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  async githubCallback(@Query() query: unknown, @Req() req: Request, @Res() res: Response) {
    await this.callback('github', query, req, res)
  }

  @Get('google')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.google',
    summary: 'Start signing in with Google',
    description:
      'Sets a short-lived state cookie and redirects the browser to Google. `redirect` is the ' +
      'dashboard path to land on afterwards; anything that is not a same-site path becomes `/`. ' +
      '404 while `AUTH_GOOGLE=off`.',
    auth: [],
    query: startSchema,
    status: 302,
    responseDescription: 'Off to Google.',
    responseHeaders: REDIRECT,
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  startGoogle(@Query() query: unknown, @Res() res: Response) {
    this.start('google', query, res)
  }

  @Get('google/callback')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'auth.googleCallback',
    summary: 'Finish signing in with Google',
    description:
      'Where Google sends the browser back. Checks the state, exchanges the code, reads the ' +
      'verified email and the Workspace domain, and either sets the session cookie and ' +
      'redirects to the requested path, or redirects to `/login?error=<code>&provider=google`. ' +
      'The codes are `oauth_state`, `oauth_denied`, `oauth_no_email`, `oauth_not_member`, ' +
      '`oauth_no_account` (no account yet while `AUTH_REGISTRATION=closed`) and `oauth_failed`.',
    auth: [],
    query: callbackSchema,
    status: 302,
    responseDescription: 'Signed in, or turned away — the `Location` says which.',
    responseHeaders: { ...REDIRECT, ...SET_COOKIE },
    errors: ['notFound', 'rateLimited', 'unavailable'],
  })
  async googleCallback(@Query() query: unknown, @Req() req: Request, @Res() res: Response) {
    await this.callback('google', query, req, res)
  }

  @Get('me')
  @UseGuards(ActorGuard)
  @ApiRoute({
    id: 'auth.me',
    connectedApp: true,
    summary: 'Who this credential is',
    description:
      'Answers for whichever credential was sent, and `kind` says which. A person — ' +
      'the dashboard’s session cookie (`via: "session"`, whose idle timer this also ' +
      'refreshes) or a personal access token (`via: "token"`) — or a `cli` API key, ' +
      'named with the project and environment it may reach. A `delivery` key is ' +
      'refused, as it is everywhere on the management API.',
    auth: [SESSION_AUTH, KEY_AUTH],
    status: 200,
    response: view('MeView'),
    responseDescription: 'The person or the key the credential belongs to.',
    errors: ['forbidden'],
  })
  async me(@Req() req: Request): Promise<MeView> {
    const actor = req.actor
    // The guard above always leaves an actor behind; this turns a route
    // accidentally mounted without one into a 401 rather than a crash.
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)

    if (actor.kind === 'key') {
      // The same allow-list `ProjectRoleGuard` applies, and the same sentence: a
      // delivery key is public by design and confined to `/d/v1`, and a kind
      // added later has to be shut out until somebody decides what it may do.
      if (actor.keyKind !== 'cli') throw new ForbiddenException(DELIVERY_KEY_ON_MANAGEMENT_API)
      const key = await this.identities.describe(actor)
      // Verified a moment ago and gone now — revoked and deleted between the
      // guard and here. The answer its next request would get.
      if (!key) throw new UnauthorizedException(INVALID_KEY)
      return key
    }

    const profile = await this.auth.profile(actor.userId)
    if (!profile) throw new UnauthorizedException(NOT_SIGNED_IN)
    return { kind: 'user', ...profile, via: actor.via }
  }

  private start(name: ProviderName, query: unknown, res: Response) {
    if (!this.oauth.provider(name)) throw new NotFoundException(PROVIDER_OFF)
    // `safeParse`, and a miss is simply "no redirect": `?redirect=a&redirect=b`
    // arrives as an array, and a 422 on a navigation is a page nobody drew.
    const parsed = startSchema.safeParse(query)
    const redirect = parsed.success ? parsed.data.redirect : undefined
    const { cookie, location } = this.oauth.begin(name, redirect)
    res.cookie(OAUTH_COOKIE, JSON.stringify(cookie), oauthCookieOptions(this.auth.secureCookies))
    res.redirect(302, location)
  }

  private async callback(name: ProviderName, query: unknown, req: Request, res: Response) {
    if (!this.oauth.provider(name)) throw new NotFoundException(PROVIDER_OFF)
    const cookie = parseOAuthCookie(req.signedCookies?.[OAUTH_COOKIE])
    // Spent either way: a second try starts over.
    res.clearCookie(OAUTH_COOKIE, expiredOAuthCookieOptions(this.auth.secureCookies))
    // The same leniency: anything odd from the provider reaches the pipeline
    // and comes back as `oauth_state` or `oauth_failed`, which the page explains.
    const parsed = callbackSchema.safeParse(query)
    const result = await this.oauth.complete(name, parsed.success ? parsed.data : {}, cookie)
    if (!result.ok) {
      res.redirect(302, `/login?error=${result.code}&provider=${name}`)
      return
    }
    res.cookie(SESSION_COOKIE, result.token, sessionCookieOptions(this.auth.secureCookies))
    res.redirect(302, result.redirect)
  }
}
