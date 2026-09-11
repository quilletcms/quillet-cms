import { Injectable } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { User, type UserDocument } from '../auth/schemas/user.schema'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { type Role } from './roles'
import { Membership, type MembershipDocument } from './schemas/membership.schema'
import { Project, type ProjectDocument } from './schemas/project.schema'
import type { MemberView } from './views'

/** Shown whenever a member change is refused, above the per-field messages. */
const COULD_NOT_CHANGE = 'Could not change the project members.'

const LAST_OWNER = 'A project must keep at least one owner. Add another owner first.'

@Injectable()
export class MembershipsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Membership.name) private readonly memberships: Model<MembershipDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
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

  /**
   * This person's memberships, oldest first.
   *
   * The rows rather than the project ids they point at: the role is on the row,
   * and a caller that had only the ids would have to ask again for the one fact
   * it was missing.
   */
  async forUser(userId: string): Promise<MembershipDocument[]> {
    // A path segment reaches here as an arbitrary string, and Mongoose throws a
    // `CastError` — a 500 — on anything that is not a valid id.
    if (!Types.ObjectId.isValid(userId)) return []
    return this.memberships
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: 1 })
      .exec()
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
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(projectId)) return false
    const project = new Types.ObjectId(projectId)
    const member = new Types.ObjectId(userId)

    const session = await this.connection.startSession()
    try {
      let removed = false
      await session.withTransaction(async () => {
        // Reset per attempt: `withTransaction` re-runs this whole callback when
        // it retries, and a value left over from the aborted attempt would be
        // reported as the outcome of one that never happened.
        removed = false

        const membership = await this.memberships
          .findOne({ userId: member, projectId: project }, null, { session })
          .exec()
        if (!membership) return

        if (membership.role === 'owner') {
          // The serialising write, and the whole reason this is a transaction.
          //
          // Counting owners and then deleting one is a read-then-write: two
          // simultaneous removals both read two owners, both delete, and the
          // project is left with none — unchangeable by anyone, with no repair
          // path through the API. A transaction alone does not fix it, because
          // MongoDB gives snapshot isolation and detects write-write conflicts
          // only: the two deletes touch different membership rows, so neither
          // transaction ever sees the other, and re-counting after the delete
          // would still read the stale snapshot.
          //
          // Touching the project row is what makes them collide. Every owner
          // removal writes this one document, so the second transaction to
          // reach it gets a `WriteConflict` — labelled transient, so
          // `withTransaction` retries the callback against a fresh snapshot,
          // where the first removal has committed and the count is now 1.
          //
          // `$inc` on a counter nobody reads, rather than touching a timestamp:
          // a `$currentDate` write can land on the same millisecond the
          // document already holds, and MongoDB may then treat the update as a
          // no-op that takes no lock and conflicts with nothing — so three
          // simultaneous removals could all still pass. An increment always
          // changes the document, so the conflict is guaranteed.
          await this.projects
            .updateOne({ _id: project }, { $inc: { membersVersion: 1 } }, { session })
            .exec()

          const owners = await this.memberships
            .countDocuments({ projectId: project, role: 'owner' }, { session })
            .exec()
          if (owners <= 1)
            throw new FieldValidationException({ userId: LAST_OWNER }, COULD_NOT_CHANGE)
        }

        await this.memberships.deleteOne({ _id: membership._id }, { session }).exec()
        removed = true
      })
      return removed
    } finally {
      await session.endSession()
    }
  }
}
