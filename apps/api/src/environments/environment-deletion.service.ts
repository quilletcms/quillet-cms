import { Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import type { Connection, Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { INDEX_KEY } from '../documents/key.util'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { ApiKey, type ApiKeyDocument } from '../keys/schemas/api-key.schema'
import { Promotion, type PromotionDocument } from '../promotion/schemas/promotion.schema'
import { WebhooksOutbox } from '../webhooks/outbox'
import { ENVIRONMENT_DELETED, type EnvironmentDeletedEvent } from './environments.events'
import { Environment, type EnvironmentDocument } from './schemas/environment.schema'
import type { DeletedCounts, EnvironmentCounts } from './views'

export const COULD_NOT_DELETE = 'Could not delete the environment.'
/**
 * Named for the flag rather than for a key. The default environment used to be
 * `main` for every project, so the sentence could name it; now a project is
 * created with whichever environments its owner asked for, and any of them may
 * be the default. The guard has always been `isDefault`.
 */
export const DEFAULT_CANNOT_BE_DELETED = 'The default environment cannot be deleted.'
const NO_SUCH_ENVIRONMENT = 'No such environment.'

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
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * What a person is about to lose, in the two numbers they will recognise.
   *
   * `documents` counts what this API elsewhere calls a document, and nothing
   * else: live rows, and no folder `_index`. Folder metadata is excluded by
   * the same rule the management listing applies (`DocumentsQueryService`), so
   * the sentence in a confirmation dialog agrees with the tree the person is
   * looking at while they read it. `deleted.documents` on the way out counts
   * rows instead, and says so — the two numbers answer different questions.
   */
  async counts(environment: EnvironmentDocument): Promise<EnvironmentCounts> {
    const scope = { projectId: environment.projectId, envId: environment._id }
    const [documents, keys] = await Promise.all([
      this.documents.countDocuments({ ...scope, deletedAt: null, key: { $not: INDEX_KEY } }).exec(),
      this.keys.countDocuments({ ...scope, revokedAt: null }).exec(),
    ])
    return { documents, keys }
  }

  /**
   * Removes the environment row, every document and version in it, and
   * revokes every key bound to it — all or nothing.
   *
   * One transaction, because every partial outcome is a broken project: an
   * environment with no row but with documents is content nothing can list,
   * and a row with no documents but live keys is a credential that opens an
   * empty door. Keys are revoked rather than deleted, exactly as `DELETE
   * /keys/{keyId}` does it: a revoked key is evidence, and its `keyId` must
   * not be free to be minted again. Hard-deletes for the content, unlike a
   * document's own soft delete: there is no environment left to revive
   * anything into.
   *
   * One transaction with no ceiling on it, which bounds what this can delete:
   * an environment with tens of thousands of versions will outrun Mongo's
   * `transactionLifetimeLimitSeconds` (60s by default), and `withTransaction`
   * will retry the transient error up to its own 120-second limit before
   * giving up — a request that hangs and then fails, with the environment
   * still there. Atomicity is what the design asks for at this size; deleting
   * in chunks behind a marked-for-deletion flag on the environment row is the
   * follow-up, and it is a different operation rather than a tuning of this
   * one.
   *
   * The event is raised after the commit and awaited, so the 200 is evidence
   * the purge was attempted. What makes a missed purge harmless — the listener
   * swallows its failures on purpose — is that every key which could reach
   * those entries has just been revoked.
   */
  async remove(environment: EnvironmentDocument): Promise<DeletedCounts> {
    if (environment.isDefault) {
      throw new FieldValidationException({ env: DEFAULT_CANNOT_BE_DELETED }, COULD_NOT_DELETE)
    }
    const scope = { projectId: environment.projectId, envId: environment._id }

    const session = await this.connection.startSession()
    let deleted: DeletedCounts | undefined
    try {
      // `withTransaction` rather than a manual start/commit/abort: it retries
      // the whole callback on the transient errors a replica set raises.
      await session.withTransaction(async () => {
        const documents = await this.documents.deleteMany(scope, { session })
        const versions = await this.versions.deleteMany(scope, { session })
        // Records of a promotion **into** this environment are records of
        // content that no longer exists, so those go (R11) — in the same
        // transaction that takes the environment, so a refused delete leaves
        // the audit trail whole. A record of a promotion **out of** it is
        // kept: its source is gone, but `fromKey` is stored as a string and
        // the audit routes render it without a lookup, so it still answers
        // "from staging" after staging is gone.
        const promotions = await this.promotions.deleteMany(
          { toEnvId: environment._id },
          { session },
        )
        const keys = await this.keys.updateMany(
          { ...scope, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session },
        )
        const row = await this.environments.deleteOne({ _id: environment._id }, { session })
        // Somebody deleted it between the guard's lookup and this write. The
        // transaction aborts and the caller hears what a second attempt hears.
        if (row.deletedCount === 0) throw new NotFoundException(NO_SUCH_ENVIRONMENT)
        // Whatever was still queued for this environment can never be
        // delivered as anything but a cancellation — §6.3 would look the
        // environment up and find nothing — so it is closed here rather than
        // hours later when the schedule brings it round.
        const now = new Date()
        await this.outbox.cancelForEnvironment(session, environment._id, now)
        // After the last write of the transaction (§5), and after that
        // cancellation so it is not caught by it: the environment going and
        // the row saying so commit together, and the default's refusal above
        // means a refused delete leaves no row at all.
        await this.outbox.enqueue(session, {
          projectId: environment.projectId,
          envId: environment._id,
          type: 'environment.deleted',
          occurredAt: now,
          data: { environment: { key: environment.key } },
        })
        deleted = {
          documents: documents.deletedCount,
          versions: versions.deletedCount,
          keys: keys.modifiedCount,
          promotions: promotions.deletedCount,
        }
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!deleted) throw new Error('The environment transaction committed nothing.')

    this.outbox.wake()
    const event: EnvironmentDeletedEvent = {
      projectId: environment.projectId.toString(),
      envId: environment._id.toString(),
      key: environment.key,
    }
    await this.events.emitAsync(ENVIRONMENT_DELETED, event)
    return deleted
  }
}
