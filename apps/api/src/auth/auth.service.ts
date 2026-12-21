import { Injectable, UnauthorizedException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import * as argon2 from 'argon2'
import type { Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { ConfigService } from '../config/config.module'
import { NOT_SIGNED_IN } from './guards/session.guard'
import { User, type UserDocument } from './schemas/user.schema'
import { secureFor } from './session.cookie'
import { SessionStore } from './session.store'
import type { AuthOptionsView } from './views.schema'

const HASH_OPTIONS: argon2.HashOptions = { type: argon2.argon2id }

/** What a wrong current password is told, under the field it was typed into. */
export const NOT_YOUR_PASSWORD = 'That is not your current password.'

/** The public view of a user: everything a client may see, and nothing else. */
export type UserProfile = { id: string; email: string; name: string }

/**
 * The same person as `auth/me` describes them: the profile, and whether the
 * account has a password. Not part of `UserProfile`, which `register` and
 * `login` answer — a password sign-in has one by definition, and a registration
 * has just set one.
 */
export type PersonProfile = UserProfile & { hasPassword: boolean }

/**
 * `setPassword` saved the new password and then could not end the sessions,
 * so the old ones still work. Its own error, so the command can say that
 * half of it happened rather than report a failure that changed nothing.
 */
export class SessionsNotEndedError extends Error {
  constructor(
    readonly email: string,
    options: { cause: unknown },
  ) {
    super(`Set the password for ${email}, but could not end the sessions.`, options)
    this.name = 'SessionsNotEndedError'
  }
}

function toProfile(user: UserDocument): UserProfile {
  return { id: user._id.toString(), email: user.email, name: user.name }
}

@Injectable()
export class AuthService {
  /**
   * A hash to check a password against when no such user exists, so that a
   * miss costs the same as a wrong password. Without it the response time
   * alone tells an attacker which addresses have accounts, however careful the
   * message is. Computed once, lazily, over a value nobody can ever submit.
   */
  private decoy: Promise<string> | null = null

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly sessions: SessionStore,
    private readonly config: ConfigService,
  ) {}

  get secureCookies(): boolean {
    return secureFor(this.config.get().baseUrl)
  }

  get registrationClosed(): boolean {
    return this.config.get().auth.registration === 'closed'
  }

  /** What the sign-in page draws itself from: the switches, and nothing secret. */
  options(): AuthOptionsView {
    const { registration, github, google } = this.config.get().auth
    return { registration, github: github !== null, google: google !== null }
  }

  async register(email: string, password: string, name: string): Promise<UserDocument> {
    const passwordHash = await argon2.hash(password, HASH_OPTIONS)
    try {
      return await this.users.create({ email, passwordHash, name })
    } catch (err) {
      // Checking the index rather than reading first: two simultaneous
      // registrations of the same address both pass a read, and only the index
      // can settle it.
      if (isDuplicateKeyOn(err, 'email')) {
        throw new FieldValidationException(
          { email: 'This email is already registered.' },
          'Could not create the account.',
        )
      }
      throw err
    }
  }

  /**
   * `null` for both an unknown address and a wrong password, so the caller
   * cannot tell them apart — the single answer is what stops an attacker
   * harvesting which of their addresses have accounts here.
   */
  async login(
    email: string,
    password: string,
  ): Promise<{ token: string; user: UserProfile } | null> {
    const user = await this.users.findOne({ email: email.trim().toLowerCase() }).exec()
    // No row, or a row made by a provider that never set a password: both cost
    // one decoy verification, so the response time says nothing about which.
    if (!user?.passwordHash) {
      await argon2.verify(await this.decoyHash(), password).catch(() => false)
      return null
    }
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false)
    if (!ok) return null
    return { token: await this.sessions.create(user._id.toString()), user: toProfile(user) }
  }

  /**
   * Replaces the password of the signed-in person, once the current one has
   * been verified — or sets a first one for an account that has none.
   *
   * The current password is checked here rather than trusted from the session:
   * a browser left open is not the same as knowing the password, and this is
   * the one change a session can make that outlives it. A wrong or missing one
   * is a field error, not a 401 — the caller is signed in, and the answer
   * belongs under the input they typed into.
   *
   * An account a GitHub or Google sign-in created has no hash (design §5.5)
   * and nothing to verify against, so the session is the proof: the same
   * session can already mint a personal access token that outlives it, so it
   * is the trust boundary for this account already. A current password sent
   * anyway is ignored rather than refused — there is nothing it could be
   * wrong about. Once the account has one, the next change asks for it.
   */
  async changePassword(userId: string, current: string | undefined, next: string): Promise<void> {
    const user = await this.users.findById(userId).exec()
    // The session outlived the account: the answer `auth/me` gives.
    if (!user) throw new UnauthorizedException(NOT_SIGNED_IN)
    if (user.passwordHash) {
      if (current === undefined) {
        throw new FieldValidationException(
          { currentPassword: 'Enter your current password.' },
          'Could not change the password.',
        )
      }
      const ok = await argon2.verify(user.passwordHash, current).catch(() => false)
      if (!ok) {
        throw new FieldValidationException(
          { currentPassword: NOT_YOUR_PASSWORD },
          'Could not change the password.',
        )
      }
    }
    user.passwordHash = await argon2.hash(next, HASH_OPTIONS)
    await user.save()
  }

  /**
   * Sets the password of the account at `email`, with no current password
   * asked for, and ends every session that account has. The operator's
   * recovery path: it has no route, and only someone who can run a command
   * inside the API's container can reach it. `null` when no account has the
   * address, looked up as `login` looks it up.
   *
   * Saved first and the sessions ended second, so a sign-in that races this
   * is one that already needed the new password. The other order would leave
   * a moment in which the old password could still open a session that the
   * sweep had already gone past. A sweep that fails after the save throws
   * `SessionsNotEndedError`, since the password has changed by then.
   */
  async setPassword(
    email: string,
    password: string,
  ): Promise<{ email: string; sessionsEnded: number } | null> {
    const user = await this.users.findOne({ email: email.trim().toLowerCase() }).exec()
    if (!user) return null
    user.passwordHash = await argon2.hash(password, HASH_OPTIONS)
    await user.save()
    let sessionsEnded: number
    try {
      sessionsEnded = await this.sessions.destroyAllFor(user._id.toString())
    } catch (cause) {
      throw new SessionsNotEndedError(user.email, { cause })
    }
    return { email: user.email, sessionsEnded }
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) await this.sessions.destroy(token)
  }

  /** `null` when the session outlived the account it belongs to. */
  async profile(userId: string): Promise<PersonProfile | null> {
    const user = await this.users.findById(userId).exec()
    return user ? { ...toProfile(user), hasPassword: Boolean(user.passwordHash) } : null
  }

  private decoyHash(): Promise<string> {
    this.decoy ??= argon2.hash(randomBytes(32).toString('hex'), HASH_OPTIONS)
    return this.decoy
  }
}
