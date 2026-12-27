import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model, type QueryFilter } from 'mongoose'
import { escapeRegExp } from '../assets/inputs'
import { FORM_FIELD, FieldValidationException } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import { ApiKey, type ApiKeyDocument } from '../keys/schemas/api-key.schema'
import { NO_SUCH_PROJECT } from '../projects/guards/authorise'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { MAX_GROUPS, MAX_LIMITS, limitsOf, nestingProblem } from './access'
import { GroupInUseException } from './group-in-use'
import {
  COULD_NOT_CREATE_GROUP,
  COULD_NOT_RENAME_GROUP,
  COULD_NOT_SET_LIMIT,
  GROUP_NAME_TAKEN,
  LIST_THE_GROUPS,
  PUBLIC_TAKES_NO_GROUPS,
  TOO_MANY_GROUPS,
  TOO_MANY_LIMITS,
  noSuchGroup,
  pathProblem,
  type SetLimitInput,
} from './inputs'
import { toAccessGroupView, toAccessView, type AccessGroupView, type AccessView } from './views'

/** What a write that lost its race twice is told. */
export const ACCESS_RACE_LOST =
  'Somebody changed this project’s access at the same moment. Read it again and retry.'

/**
 * A project's access groups and limits, stored on the project row.
 *
 * Every write is one `findOneAndUpdate` on that row, conditioned on what its
 * rule read — the name still free, the count still under the cap, the groups
 * still there, no limit nesting with the new one — so two owners changing
 * access at once cannot leave a state either rule would have refused. A write
 * whose condition no longer holds reads the row again and is judged afresh:
 * a rule that now refuses it answers as it would have, and a second lost race
 * answers `conflict`.
 *
 * The rules themselves are `access.ts`'s, which the delivery API shares.
 */
@Injectable()
export class AccessService {
  constructor(
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
  ) {}

  view(project: ProjectDocument): AccessView {
    return toAccessView(project)
  }

  async createGroup(project: ProjectDocument, name: string): Promise<AccessGroupView> {
    return this.write(project, async (current) => {
      const groups = current.accessGroups ?? []
      if (groups.some((group) => group.name === name)) {
        throw new FieldValidationException({ name: GROUP_NAME_TAKEN }, COULD_NOT_CREATE_GROUP)
      }
      if (groups.length >= MAX_GROUPS) {
        throw new FieldValidationException(
          { [FORM_FIELD]: TOO_MANY_GROUPS },
          COULD_NOT_CREATE_GROUP,
        )
      }
      const group = { _id: new Types.ObjectId(), name, createdAt: new Date() }
      const updated = await this.projects
        .findOneAndUpdate(
          {
            _id: current._id,
            'accessGroups.name': { $ne: name },
            [`accessGroups.${MAX_GROUPS - 1}`]: { $exists: false },
          },
          { $push: { accessGroups: group } },
          { returnDocument: 'after' },
        )
        .exec()
      return updated ? toAccessGroupView(group) : null
    })
  }

  async renameGroup(
    project: ProjectDocument,
    currentName: string,
    name: string,
  ): Promise<AccessGroupView> {
    return this.write(project, async (current) => {
      const group = groupNamed(current, currentName)
      if (currentName === name) return toAccessGroupView(group)
      if ((current.accessGroups ?? []).some((other) => other.name === name)) {
        throw new FieldValidationException({ name: GROUP_NAME_TAKEN }, COULD_NOT_RENAME_GROUP)
      }
      const updated = await this.projects
        .findOneAndUpdate(
          {
            _id: current._id,
            accessGroups: { $elemMatch: { _id: group._id, name: currentName } },
            'accessGroups.name': { $ne: name },
          },
          { $set: { 'accessGroups.$[group].name': name } },
          { returnDocument: 'after', arrayFilters: [{ 'group._id': group._id }] },
        )
        .exec()
      return updated ? { ...toAccessGroupView(group), name } : null
    })
  }

  /**
   * Deletes a group no live key belongs to and no limit names.
   *
   * The limit half is in the write's condition. The key half is a read of
   * another collection, so a key moved into the group, or minted with it, in
   * the same moment can outlive it; such a key reads public content only, as
   * a key with no group does, because no limit names a group that is gone.
   */
  async deleteGroup(project: ProjectDocument, name: string): Promise<void> {
    await this.write(project, async (current) => {
      const group = groupNamed(current, name)
      const id = group._id
      const named = (current.accessLimits ?? []).some((limit) =>
        limit.groupIds.some((groupId) => groupId.equals(id)),
      )
      if (named) throw new GroupInUseException()
      const keyed = await this.keys
        .exists({ projectId: current._id, groupId: id, revokedAt: null })
        .exec()
      if (keyed) throw new GroupInUseException()

      const updated = await this.projects
        .findOneAndUpdate(
          { _id: current._id, 'accessGroups._id': id, 'accessLimits.groupIds': { $ne: id } },
          { $pull: { accessGroups: { _id: id } } },
          { returnDocument: 'after' },
        )
        .exec()
      return updated ? true : null
    })
  }

  /**
   * Makes a folder or a lake public, or limits it to some groups.
   *
   * Public removes the limit and is idempotent. Limited with no groups keeps
   * the limit and shuts every key out: a limit never becomes public by losing
   * its groups, only by being set public.
   */
  async setLimit(
    project: ProjectDocument,
    input: SetLimitInput,
    actor: string,
  ): Promise<AccessView> {
    const { kind, path } = input
    const problem = pathProblem(kind, path)
    if (problem) throw new FieldValidationException({ path: problem }, COULD_NOT_SET_LIMIT)

    if (input.access === 'public') {
      if (input.groups && input.groups.length > 0) {
        throw new FieldValidationException({ groups: PUBLIC_TAKES_NO_GROUPS }, COULD_NOT_SET_LIMIT)
      }
      const updated = await this.projects
        .findOneAndUpdate(
          { _id: project._id },
          { $pull: { accessLimits: { kind, path } } },
          { returnDocument: 'after' },
        )
        .exec()
      if (!updated) throw new NotFoundException(NO_SUCH_PROJECT)
      return toAccessView(updated)
    }

    const names = input.groups
    if (!names) throw new FieldValidationException({ groups: LIST_THE_GROUPS }, COULD_NOT_SET_LIMIT)

    return this.write(project, async (current) => {
      const groupIds = names.map((name) => {
        const group = (current.accessGroups ?? []).find((one) => one.name === name)
        if (!group) {
          throw new FieldValidationException({ groups: noSuchGroup(name) }, COULD_NOT_SET_LIMIT)
        }
        return group._id
      })
      const limits = limitsOf(current)
      const exists = limits.some((limit) => limit.kind === kind && limit.path === path)
      if (kind === 'folder') {
        const nested = nestingProblem(limits, path)
        if (nested) throw new FieldValidationException({ path: nested }, COULD_NOT_SET_LIMIT)
      }
      if (!exists && limits.length >= MAX_LIMITS) {
        throw new FieldValidationException({ [FORM_FIELD]: TOO_MANY_LIMITS }, COULD_NOT_SET_LIMIT)
      }

      const filter: QueryFilter<ProjectDocument> = { _id: current._id }
      // `$all: []` matches nothing, so a limit to no group asks nothing of them.
      if (groupIds.length > 0) filter['accessGroups._id'] = { $all: groupIds }
      const stamp = { updatedAt: new Date(), updatedBy: actor }

      const updated = exists
        ? await this.projects
            .findOneAndUpdate(
              { ...filter, accessLimits: { $elemMatch: { kind, path } } },
              {
                $set: {
                  'accessLimits.$[limit].groupIds': groupIds,
                  'accessLimits.$[limit].updatedAt': stamp.updatedAt,
                  'accessLimits.$[limit].updatedBy': stamp.updatedBy,
                },
              },
              {
                returnDocument: 'after',
                arrayFilters: [{ 'limit.kind': kind, 'limit.path': path }],
              },
            )
            .exec()
        : await this.projects
            .findOneAndUpdate(
              {
                ...filter,
                [`accessLimits.${MAX_LIMITS - 1}`]: { $exists: false },
                $nor: [
                  { accessLimits: { $elemMatch: { kind, path } } },
                  ...(kind === 'folder'
                    ? [{ accessLimits: { $elemMatch: nestingWith(path) } }]
                    : []),
                ],
              },
              { $push: { accessLimits: { kind, path, groupIds, ...stamp } } },
              { returnDocument: 'after' },
            )
            .exec()
      return updated ? toAccessView(updated) : null
    })
  }

  /**
   * Runs `attempt` against the row the guard read, then once more against a
   * fresh read if its condition missed. `attempt` throws for a rule that
   * refuses and answers `null` for a condition that no longer held.
   */
  private async write<T>(
    project: ProjectDocument,
    attempt: (current: ProjectDocument) => Promise<T | null>,
  ): Promise<T> {
    const first = await attempt(project)
    if (first !== null) return first
    const fresh = await this.projects.findById(project._id).exec()
    if (!fresh) throw new NotFoundException(NO_SUCH_PROJECT)
    const second = await attempt(fresh)
    if (second !== null) return second
    throw new WriteConflictException(ACCESS_RACE_LOST)
  }
}

/** The group a path names, or a 404 saying so. */
function groupNamed(project: ProjectDocument, name: string) {
  const group = (project.accessGroups ?? []).find((one) => one.name === name)
  if (!group) throw new NotFoundException(noSuchGroup(name))
  return group
}

/**
 * A stored folder limit that would nest with one on `folder`: one of its
 * ancestors, or anything inside it. The query's half of `nestingProblem`.
 */
function nestingWith(folder: string): Record<string, unknown> {
  const segments = folder.slice(0, -1).split('/')
  const ancestors = segments.slice(0, -1).map((_, at) => `${segments.slice(0, at + 1).join('/')}/`)
  return {
    kind: 'folder',
    $or: [{ path: { $in: ancestors } }, { path: { $regex: `^${escapeRegExp(folder)}` } }],
  }
}
