import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Model } from 'mongoose'
import { User, type UserDocument } from '../auth/schemas/user.schema'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { type Role } from './roles'
import { Membership, type MembershipDocument } from './schemas/membership.schema'
import type { MemberView } from './views'

/** Shown whenever a member change is refused, above the per-field messages. */
const COULD_NOT_CHANGE = 'Could not change the project members.'

@Injectable()
export class MembershipsService {
  constructor(
    @InjectModel(Membership.name) private readonly memberships: Model<MembershipDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
  ) {}

  /**
   * The caller's role in the project, or `null` if they are not a member.
   *
   * `ProjectRoleGuard` calls this on every project-scoped request, which is why
   * `{ userId, projectId }` is indexed.
   */
  async roleFor(userId: string, projectId: string): Promise<Role | null> {
    const membership = await this.find(userId, projectId)
    return membership?.role ?? null
  }

  /** The membership row itself, for callers that need more than the role. */
  async find(userId: string, projectId: string): Promise<MembershipDocument | null> {
    // A path segment reaches here as an arbitrary string, and Mongoose throws a
    // `CastError` — a 500 — on anything that is not a valid id. An id that
    // cannot exist simply has no membership.
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(projectId)) return null
    return this.memberships
      .findOne({ userId: new Types.ObjectId(userId), projectId: new Types.ObjectId(projectId) })
      .exec()
  }

  /** The projects this person can see, oldest membership first. */
  async projectIdsFor(userId: string): Promise<Types.ObjectId[]> {
    if (!Types.ObjectId.isValid(userId)) return []
    const rows = await this.memberships
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: 1 })
      .exec()
    return rows.map((row) => row.projectId)
  }

  /**
   * The member list, joined with the people it names.
   *
   * Two queries rather than an aggregation `$lookup`: a project has a handful
   * of members, and two readable finds beat a pipeline nobody can debug.
   */
  async list(projectId: string): Promise<MemberView[]> {
    const rows = await this.memberships
      .find({ projectId: new Types.ObjectId(projectId) })
      .sort({ createdAt: 1 })
      .exec()
    const users = await this.users.find({ _id: { $in: rows.map((row) => row.userId) } }).exec()
    const byId = new Map(users.map((user) => [user._id.toString(), user]))

    return rows.flatMap((row) => {
      const user = byId.get(row.userId.toString())
      // A membership whose user has been deleted names nobody; it is dropped
      // rather than rendered with blanks.
      return user
        ? [{ userId: user._id.toString(), email: user.email, name: user.name, role: row.role }]
        : []
    })
  }

  /**
   * The low-level write, so the project-creation transaction can pass its
   * session. Duplicates surface as the raw Mongo error — `add` below is what
   * turns them into something a person can read.
   */
  async grant(
    projectId: Types.ObjectId,
    userId: Types.ObjectId,
    role: Role,
    session?: ClientSession,
  ): Promise<void> {
    await this.memberships.create([{ projectId, userId, role }], { session })
  }

  /** Adds a member by email, the way the dashboard's invite form does. */
  async add(projectId: string, email: string, role: Role): Promise<MemberView> {
    const user = await this.users.findOne({ email: email.trim().toLowerCase() }).exec()
    // Invitations for people with no account are a separate feature with its
    // own token and email; until it exists, saying so is better than creating
    // a membership pointing at nobody.
    if (!user) {
      throw new FieldValidationException(
        { email: 'Nobody with that email has an account here yet.' },
        COULD_NOT_CHANGE,
      )
    }

    try {
      await this.grant(new Types.ObjectId(projectId), user._id, role)
    } catch (err) {
      if (isDuplicateKeyOn(err, 'userId')) {
        throw new FieldValidationException(
          { email: 'That person is already a member of this project.' },
          COULD_NOT_CHANGE,
        )
      }
      throw err
    }
    return { userId: user._id.toString(), email: user.email, name: user.name, role }
  }

  /**
   * Removes a member. `false` means there was no such membership to remove.
   *
   * Refuses to remove the last owner: a project with no owner can never be
   * changed again, by anyone, including the person who just locked themselves
   * out of it.
   */
  async remove(projectId: string, userId: string): Promise<boolean> {
    const membership = await this.find(userId, projectId)
    if (!membership) return false

    if (membership.role === 'owner') {
      const owners = await this.memberships
        .countDocuments({ projectId: new Types.ObjectId(projectId), role: 'owner' })
        .exec()
      if (owners <= 1) {
        throw new FieldValidationException(
          { userId: 'A project must keep at least one owner. Add another owner first.' },
          COULD_NOT_CHANGE,
        )
      }
    }

    await this.memberships.deleteOne({ _id: membership._id }).exec()
    return true
  }
}
