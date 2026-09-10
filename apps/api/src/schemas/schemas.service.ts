import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Model } from 'mongoose'
import type { ContentContext } from '../documents/context'
import { ABOVE_EVERY_KEY } from '../documents/key.util'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { SCHEMAS_PREFIX, schemaNameOf } from './schema-key'

/** Everything the rest of the API asks about the schemas of an environment. */
@Injectable()
export class SchemasService {
  constructor(@InjectModel(Document.name) private readonly documents: Model<DocumentDocument>) {}

  /**
   * The names of the schemas that exist in this environment.
   *
   * A range scan over the reserved folder rather than a regular expression, so
   * it uses the same key index every other listing does. Deleted documents are
   * left out: a name freed by a delete is a name the next schema may take.
   *
   * Takes the session because its caller is deciding, mid-transaction, whether
   * the name about to be written is free — read outside it, a schema written
   * moments earlier in the same push would be invisible.
   */
  async namesIn(ctx: ContentContext, session?: ClientSession | null): Promise<Set<string>> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        key: { $gte: SCHEMAS_PREFIX, $lt: SCHEMAS_PREFIX + ABOVE_EVERY_KEY },
      })
      .select({ key: 1 })
      .session(session ?? null)
      .lean<{ key: string }[]>()
      .exec()

    const names = new Set<string>()
    for (const row of rows) {
      // A schema exists in the default locale only, so the same key can arrive
      // once per row and still name one schema; the set collapses that.
      const name = schemaNameOf(row.key)
      if (name !== null) names.add(name)
    }
    return names
  }
}
