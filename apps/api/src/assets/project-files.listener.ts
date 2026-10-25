import { Inject, Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { PROJECT_DELETED, type ProjectDeletedEvent } from '../projects/projects.events'
import { ASSET_STORE, type AssetStore } from './store/asset-store'

/**
 * Removes a deleted project's files: everything under `{projectId}/`.
 *
 * Originals, variants and an import's staged bytes all live under that one
 * prefix (§4.2), so one `deletePrefix` is the whole job. Here rather than in
 * the deletion itself because this module imports the projects module, not the
 * other way round. A failure is logged and left: the files are unreachable once
 * the project row is gone, and an operator can remove the prefix by hand.
 */
@Injectable()
export class ProjectFilesListener {
  private readonly logger = new Logger(ProjectFilesListener.name)

  constructor(@Inject(ASSET_STORE) private readonly store: AssetStore) {}

  @OnEvent(PROJECT_DELETED)
  async onProjectDeleted(event: ProjectDeletedEvent): Promise<void> {
    try {
      await this.store.deletePrefix(`${event.projectId}/`)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(`Could not remove the files of project ${event.projectId}: ${reason}`)
    }
  }
}
