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
import type { CookieOptions, Request, Response } from 'express'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { AuthService } from './auth.service'
import { RateLimitGuard } from './guards/rate-limit.guard'
import { NOT_SIGNED_IN, SessionGuard } from './guards/session.guard'
import { SESSION_COOKIE } from './session.store'

// `z.email()` is the zod 4 spelling. Twelve characters rather than a character
// -class rule: length is what actually resists guessing, and rules about
// symbols only push people towards "Passw0rd!".
const registerSchema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(12, 'Use at least 12 characters.'),
  name: z.string().trim().min(1, 'Enter your name.'),
})

/** One answer for a wrong password and for an address with no account. */
const BAD_CREDENTIALS = 'That email and password do not match.'

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private cookieOptions(): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', secure: this.auth.secureCookies, path: '/' }
  }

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
  async login(
    @Body() body: { email?: string; password?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(body.email ?? '', body.password ?? '')
    if (!result) throw new UnauthorizedException(BAD_CREDENTIALS)
    res.cookie(SESSION_COOKIE, result.token, this.cookieOptions())
    return result.user
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[SESSION_COOKIE])
    // Same attributes as when it was set, or the browser keeps the old cookie.
    res.clearCookie(SESSION_COOKIE, this.cookieOptions())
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
