import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { ConfigService } from '../../config/config.module'
import { isDuplicateKeyOn } from '../../db/duplicate-key'
import { User, type UserDocument } from '../schemas/user.schema'
import { SessionStore } from '../session.store'
import type { OAuthCookie } from './oauth.cookie'
import {
  GITHUB_PROVIDER,
  GOOGLE_PROVIDER,
  ProviderError,
  type Identity,
  type OAuthProvider,
  type ProviderName,
} from './provider'
import { safeRedirect } from './safe-redirect'

/** Why a sign-in was turned away; the dashboard knows each word. */
export type Refusal =
  | 'oauth_state'
  | 'oauth_denied'
  | 'oauth_no_email'
  | 'oauth_not_member'
  | 'oauth_no_account'
  | 'oauth_failed'

export type CallbackQuery = { code?: string; state?: string; error?: string }

export type Completion =
  { ok: true; token: string; redirect: string } | { ok: false; code: Refusal }

/** Thrown inside the pipeline; caught once at the end and turned into a code. */
class Refused extends Error {
  constructor(readonly code: Refusal) {
    super(code)
  }
}

/**
 * The half of a provider sign-in that is the same for every provider: the
 * state, the callback pipeline, the matching rule, and the session.
 */
@Injectable()
export class OAuthSignInService {
  private readonly logger = new Logger(OAuthSignInService.name)

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly sessions: SessionStore,
    private readonly config: ConfigService,
    @Inject(GITHUB_PROVIDER) private readonly github: OAuthProvider | null,
    @Inject(GOOGLE_PROVIDER) private readonly google: OAuthProvider | null,
  ) {}

  /** `null` while the provider's switch is off, which the routes answer as 404. */
  provider(name: ProviderName): OAuthProvider | null {
    return name === 'github' ? this.github : this.google
  }

  begin(
    name: ProviderName,
    redirect: string | undefined,
  ): { cookie: OAuthCookie; location: string } {
    const provider = this.must(name)
    // 32 bytes from the CSPRNG, base64url: what the provider echoes back, and
    // what the cookie is compared against.
    const state = randomBytes(32).toString('base64url')
    return {
      cookie: { provider: name, state, redirect },
      location: provider.authorizeUrl(state, this.callbackUri(name)),
    }
  }

  async complete(
    name: ProviderName,
    query: CallbackQuery,
    cookie: OAuthCookie | null,
  ): Promise<Completion> {
    const provider = this.must(name)
    try {
      // The cookie is ours; its `redirect` is not, and is checked on the way out.
      if (!cookie || cookie.provider !== name || !query.state || cookie.state !== query.state) {
        throw new Refused('oauth_state')
      }
      if (query.error) {
        throw new Refused(query.error === 'access_denied' ? 'oauth_denied' : 'oauth_failed')
      }
      if (!query.code) throw new Refused('oauth_failed')
      const token = await provider.exchangeCode(query.code, this.callbackUri(name))
      const identity = await provider.identity(token)
      if (!identity.email) throw new Refused('oauth_no_email')
      if (!identity.member) throw new Refused('oauth_not_member')
      const user = await this.findLinkOrCreate(name, identity)
      return {
        ok: true,
        token: await this.sessions.create(user._id.toString()),
        redirect: safeRedirect(cookie.redirect),
      }
    } catch (err) {
      const code = this.refusalOf(err)
      const detail = err instanceof ProviderError ? ` (${err.message})` : ''
      // The display handle only: never the token, never the address.
      this.logger.warn(`${name} sign-in refused: ${code}${detail}`)
      return { ok: false, code }
    }
  }

  /**
   * By provider id first; else by verified email, linking the row; else a new
   * row — unless registration is closed, which closes this door too: a closed
   * instance takes no new accounts by any route, and the provider's list only
   * says who may sign in to one that exists. The email step is safe only
   * because the providers refuse unverified addresses. A duplicate key here is
   * two callbacks for one person racing; one retry of the lookups settles it.
   */
  private async findLinkOrCreate(
    name: ProviderName,
    identity: Identity,
    retried = false,
  ): Promise<UserDocument> {
    const email = identity.email!.trim().toLowerCase()
    const byId = await this.users.findOne({ [`${name}.id`]: storedId(name, identity) }).exec()
    if (byId) return byId

    const byEmail = await this.users.findOne({ email }).exec()
    if (byEmail) {
      const linked = byEmail[name]
      if (linked && String(linked.id) !== identity.id) {
        // Neither provider lets two accounts share a verified address, so this
        // is a data problem, not a case: say so and stop.
        throw new ProviderError(
          `${name} account ${identity.display} conflicts with an existing link`,
        )
      }
      if (!linked) {
        byEmail.set(name, link(name, identity))
        await byEmail.save()
      }
      return byEmail
    }

    if (this.config.get().auth.registration === 'closed') throw new Refused('oauth_no_account')
    try {
      return await this.users.create({
        email,
        name: identity.name || identity.display,
        [name]: link(name, identity),
      })
    } catch (err) {
      if (!isDuplicateKeyOn(err, 'email') && !isDuplicateKeyOn(err, `${name}.id`)) throw err
      if (!retried) return this.findLinkOrCreate(name, identity, true)
      // A `ProviderError` rather than the driver's own, which cannot be allowed
      // to travel: its message and stack quote the key that clashed — `dup key:
      // { email: "…" }` — and `refusalOf` logs the stack of anything that is not
      // a `ProviderError`. Losing the race twice is `oauth_failed` either way.
      throw new ProviderError(`${name} sign-in lost a create race twice`)
    }
  }

  private refusalOf(err: unknown): Refusal {
    if (err instanceof Refused) return err.code
    if (!(err instanceof ProviderError)) {
      this.logger.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
    }
    return 'oauth_failed'
  }

  private must(name: ProviderName): OAuthProvider {
    const provider = this.provider(name)
    if (!provider) throw new Error(`${name} sign-in is off; the route should have answered 404`)
    return provider
  }

  private callbackUri(name: ProviderName): string {
    return `${this.config.get().baseUrl.replace(/\/$/, '')}/api/v1/auth/${name}/callback`
  }
}

/** The provider-shaped link a row stores — see `user.schema.ts`. */
function link(
  name: ProviderName,
  identity: Identity,
): { id: number; login: string } | { id: string } {
  return name === 'github'
    ? { id: Number(identity.id), login: identity.display }
    : { id: identity.id }
}

/** The id as the row stores it, for the lookup: a number for GitHub, a string for Google. */
function storedId(name: ProviderName, identity: Identity): number | string {
  return name === 'github' ? Number(identity.id) : identity.id
}
