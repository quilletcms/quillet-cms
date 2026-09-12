import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { ApiKey, type ApiKeyDocument } from '../keys/schemas/api-key.schema'
import { type EnvironmentDocument } from './schemas/environment.schema'
import type { EnvironmentCounts } from './views'

/**
 * Taking an environment away, with everything addressed to it.
 *
 * Its own service rather than a method on `EnvironmentsService`, because it
 * is the one thing in the projects module that writes content: documents and
 * versions are deleted here, keys are revoked here. Keeping that in a class
 * whose whole name says so is what lets the rest of the module go on knowing
 * nothing about content.
 */
@Injectable()
export class EnvironmentDeletionService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
  ) {}

  /** What a person is about to lose, in the two numbers they will recognise. */
  async counts(environment: EnvironmentDocument): Promise<EnvironmentCounts> {
    const scope = { projectId: environment.projectId, envId: environment._id }
    const [documents, keys] = await Promise.all([
      this.documents.countDocuments({ ...scope, deletedAt: null }).exec(),
      this.keys.countDocuments({ ...scope, revokedAt: null }).exec(),
    ])
    return { documents, keys }
  }
}
