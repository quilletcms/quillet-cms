import { Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection } from '@nestjs/mongoose'
import type { Connection, Types } from 'mongoose'
import {
  ENVIRONMENT_DELETED,
  type EnvironmentDeletedEvent,
} from '../environments/environments.events'
import { Environment } from '../environments/schemas/environment.schema'
import { ImportDocument } from '../import/schemas/import-document.schema'
import { ProjectImport } from '../import/schemas/import.schema'
import { PROJECT_DELETED, type ProjectDeletedEvent } from './projects.events'
import { Project, type ProjectDocument } from './schemas/project.schema'

const NO_SUCH_PROJECT = 'No such project.'

/**
 * Taking a project away, with everything in it.
 *
 * Every collection whose schema has a `projectId` is cleared of the project's
 * rows, read off the connection's models rather than listed here: environments,
 * memberships, documents and versions, assets and folders, keys, webhooks and
 * their deliveries, imports, search entries, promotion records — and whatever a
 * later slice adds, without anybody remembering to come back to this file. The
 * one collection that names the project only indirectly, `import_documents`
 * (by its import), is cleared by the imports it belongs to. Keys are deleted
 * rather than revoked, unlike an environment's: there is no project left whose
 * key list a revoked one would be evidence in.
 *
 * One transaction, for the reason an environment's deletion is one: every
 * partial outcome is a broken project. It is bounded the same way too — a
 * project with tens of thousands of versions can outrun Mongo's transaction
 * lifetime, and the request then fails with the project still there.
 *
 * What is not in the database goes after the commit, through events: each
 * environment's `environment.deleted`, which retires its cached delivery
 * answers and its search cache, and `project.deleted`, on which the assets
 * module removes the files under `{projectId}/` — originals, variants and
 * staged imports alike. A listener that fails logs and leaves files nothing can
 * reach any more: every route to them went with the project row.
 */
@Injectable()
export class ProjectDeletionService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly events: EventEmitter2,
  ) {}

  async remove(project: ProjectDocument): Promise<void> {
    const projectId = project._id
    const models = Object.values(this.connection.models)
    const owned = models.filter((model) => model.schema.path('projectId') !== undefined)
    const environments = this.connection.model(Environment.name)
    // Registered by the import module, which this one does not import: read
    // off the connection, and skipped where a test app left that module out.
    const imports = this.connection.models[ProjectImport.name]
    const importDocuments = this.connection.models[ImportDocument.name]

    let envs: { _id: Types.ObjectId; key: string }[] = []
    const session = await this.connection.startSession()
    try {
      await session.withTransaction(async () => {
        envs = await environments
          .find({ projectId })
          .select({ key: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; key: string }[]>()
          .exec()
        if (imports && importDocuments) {
          const staged = await imports
            .find({ projectId })
            .select({ _id: 1 })
            .session(session)
            .lean<{ _id: Types.ObjectId }[]>()
            .exec()
          await importDocuments.deleteMany(
            { importId: { $in: staged.map((row) => row._id) } },
            { session },
          )
        }
        for (const model of owned) await model.deleteMany({ projectId }, { session })
        const row = await this.connection
          .model(Project.name)
          .deleteOne({ _id: projectId }, { session })
        // Somebody deleted it between the guard's lookup and this write.
        if (row.deletedCount === 0) throw new NotFoundException(NO_SUCH_PROJECT)
      })
    } finally {
      await session.endSession()
    }

    for (const environment of envs) {
      const event: EnvironmentDeletedEvent = {
        projectId: projectId.toString(),
        envId: environment._id.toString(),
        key: environment.key,
      }
      await this.events.emitAsync(ENVIRONMENT_DELETED, event)
    }
    const deleted: ProjectDeletedEvent = { projectId: projectId.toString() }
    await this.events.emitAsync(PROJECT_DELETED, deleted)
  }
}
