import { Injectable } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { EnvironmentsService } from '../environments/environments.service'
import { MembershipsService } from './memberships.service'
import { Project, type ProjectDocument } from './schemas/project.schema'

/** What `POST /projects` accepts, once the controller has parsed it. */
export type CreateProjectInput = {
  slug: string
  name: string
  defaultLocale: string
  locales: string[]
  settings?: Record<string, unknown>
}

/** What `PATCH /projects/:project` accepts. The slug is immutable — it is the URL. */
export type UpdateProjectInput = {
  name?: string
  defaultLocale?: string
  locales?: string[]
  settings?: Record<string, unknown>
}

const COULD_NOT_CREATE = 'Could not create the project.'
const COULD_NOT_UPDATE = 'Could not update the project.'

@Injectable()
export class ProjectsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    private readonly memberships: MembershipsService,
    private readonly environments: EnvironmentsService,
  ) {}

  /**
   * Creates the project, the caller's `owner` membership and the default `main`
   * environment as one atomic unit.
   *
   * All three or none: a project with no membership is invisible to everyone
   * including its creator — `ProjectRoleGuard` answers 404 without one — and it
   * would still hold the slug forever, because the slug index is global. A
   * project with no environment could not hold content. Neither state has a
   * repair path through the API, so neither is allowed to exist.
   */
  async create(userId: string, input: CreateProjectInput): Promise<ProjectDocument> {
    // Checked before the session opens: a rule the caller can fix by editing
    // the form should not cost a transaction.
    this.assertDefaultIsListed(
      input.defaultLocale,
      input.locales,
      'defaultLocale',
      COULD_NOT_CREATE,
    )

    const session = await this.connection.startSession()
    try {
      let created: ProjectDocument | undefined
      // `withTransaction` rather than a manual start/commit/abort: it also
      // retries the whole callback on the transient errors a replica set can
      // raise mid-election, which a hand-rolled version silently would not.
      await session.withTransaction(async () => {
        const [project] = await this.projects.create(
          [
            {
              slug: input.slug,
              name: input.name,
              defaultLocale: input.defaultLocale,
              locales: input.locales,
              settings: input.settings ?? {},
            },
          ],
          { session },
        )
        await this.memberships.grant(project._id, new Types.ObjectId(userId), 'owner', session)
        await this.environments.createDefault(project._id, session)
        created = project
      })
      // Unreachable: `withTransaction` propagates whatever the callback threw.
      // Present so the return type is honest without a non-null assertion.
      if (!created) throw new Error('The project transaction committed nothing.')
      return created
    } catch (err) {
      if (isDuplicateKeyOn(err, 'slug')) {
        throw new FieldValidationException(
          { slug: 'That slug is already taken.' },
          COULD_NOT_CREATE,
        )
      }
      throw err
    } finally {
      await session.endSession()
    }
  }

  /** `null` when there is no such project — the guard turns that into a 404. */
  async bySlug(slug: string): Promise<ProjectDocument | null> {
    return this.projects.findOne({ slug: slug.trim().toLowerCase() }).exec()
  }

  /** The projects the caller is a member of. Membership is the only visibility. */
  async listFor(userId: string): Promise<ProjectDocument[]> {
    const ids = await this.memberships.projectIdsFor(userId)
    if (ids.length === 0) return []
    return this.projects.find({ _id: { $in: ids } }).exec()
  }

  async update(project: ProjectDocument, input: UpdateProjectInput): Promise<ProjectDocument> {
    const locales = input.locales ?? project.locales
    const defaultLocale = input.defaultLocale ?? project.defaultLocale

    // The message goes on the field the caller would have to change, which
    // depends on which of the two they were moving.
    if (input.defaultLocale !== undefined) {
      this.assertDefaultIsListed(defaultLocale, locales, 'defaultLocale', COULD_NOT_UPDATE)
    } else if (!locales.includes(defaultLocale)) {
      throw new FieldValidationException(
        {
          locales: `Keep ${defaultLocale}: it is the project's default locale. Change the default locale first.`,
        },
        COULD_NOT_UPDATE,
      )
    }

    if (input.name !== undefined) project.name = input.name
    if (input.settings !== undefined) project.settings = input.settings
    project.locales = locales
    project.defaultLocale = defaultLocale
    return project.save()
  }

  /**
   * A rule Zod cannot express, because it relates two fields to each other.
   * Raised on `field`, so the form highlights the input the caller must fix.
   */
  private assertDefaultIsListed(
    defaultLocale: string,
    locales: string[],
    field: string,
    message: string,
  ): void {
    if (locales.includes(defaultLocale)) return
    throw new FieldValidationException(
      { [field]: 'Choose one of the project locales as the default.' },
      message,
    )
  }
}
