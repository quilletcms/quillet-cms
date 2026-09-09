import {
  Body,
  Controller,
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

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @UseGuards(RateLimitGuard)
  async register(@Body() body: unknown) {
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
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[SESSION_COOKIE])
    // `SessionGuard` has already re-issued the cookie on the way in, and
    // `clearCookie` appends rather than replaces. Dropping the header first
    // means the response carries exactly one instruction about this cookie.
    res.removeHeader('Set-Cookie')
    // Same attributes as when it was set, or the browser keeps the old cookie.
    res.clearCookie(SESSION_COOKIE, expiredSessionCookieOptions(this.auth.secureCookies))
  }

  @Get('me')
  @UseGuards(SessionGuard)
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
