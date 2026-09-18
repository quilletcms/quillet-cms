import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import * as argon2 from 'argon2'
import type { Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { ConfigService } from '../config/config.module'
import { User, type UserDocument } from './schemas/user.schema'
import { secureFor } from './session.cookie'
import { SessionStore } from './session.store'
import type { AuthOptionsView } from './views.schema'

const HASH_OPTIONS: argon2.HashOptions = { type: argon2.argon2id }

/** The public view of a user: everything a client may see, and nothing else. */
export type UserProfile = { id: string; email: string; name: string }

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

  async logout(token: string | undefined): Promise<void> {
    if (token) await this.sessions.destroy(token)
  }

  /** `null` when the session outlived the account it belongs to. */
  async profile(userId: string): Promise<UserProfile | null> {
    const user = await this.users.findById(userId).exec()
    return user ? toProfile(user) : null
  }

  private decoyHash(): Promise<string> {
    this.decoy ??= argon2.hash(randomBytes(32).toString('hex'), HASH_OPTIONS)
    return this.decoy
  }
}
