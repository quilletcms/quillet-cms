import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import {
  DEFAULT_ENVIRONMENT_KEY,
  Environment,
  type EnvironmentDocument,
} from './schemas/environment.schema'

/** The display name the automatically created `main` environment carries. */
const DEFAULT_ENVIRONMENT_NAME = 'Main'

const COULD_NOT_CREATE = 'Could not create the environment.'

@Injectable()
export class EnvironmentsService {
  constructor(
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
  ) {}

  /**
   * The environment a content route is addressing.
   *
   * Throws rather than returning `null` because every caller would otherwise
   * write the same `if` — and an unknown environment key is a 404 in all of
   * them, never a silent fall back to `main`.
   */
  async byKey(projectId: string, key: string): Promise<EnvironmentDocument> {
    const found = Types.ObjectId.isValid(projectId)
      ? await this.environments
          .findOne({ projectId: new Types.ObjectId(projectId), key: key.trim().toLowerCase() })
          .exec()
      : null
    if (!found) throw new NotFoundException('No such environment.')
    return found
  }

  /** Every environment in a project, the default first and the rest by key. */
  async list(projectId: string): Promise<EnvironmentDocument[]> {
    return this.environments
      .find({ projectId: new Types.ObjectId(projectId) })
      .sort({ isDefault: -1, key: 1 })
      .exec()
  }

  /**
   * The `main` every project starts with. Takes the session so it commits with
   * the project itself: a project whose only environment is missing could not
   * hold content at all.
   */
  async createDefault(
    projectId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<EnvironmentDocument> {
    const [created] = await this.environments.create(
      [
        {
          projectId,
          key: DEFAULT_ENVIRONMENT_KEY,
          name: DEFAULT_ENVIRONMENT_NAME,
          isDefault: true,
        },
      ],
      { session },
    )
    return created
  }

  /**
   * An additional environment. Never the default: the default is decided when
   * the project is created, and moving it is a separate operation that would
   * have to say what happens to everything published against the old one.
   */
  async create(projectId: string, key: string, name: string): Promise<EnvironmentDocument> {
    try {
      return await this.environments.create({
        projectId: new Types.ObjectId(projectId),
        key,
        name,
        isDefault: false,
      })
    } catch (err) {
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException(
          { key: 'This project already has an environment with that key.' },
          COULD_NOT_CREATE,
        )
      }
      throw err
    }
  }
}
