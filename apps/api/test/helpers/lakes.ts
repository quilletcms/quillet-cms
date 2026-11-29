import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { contentHash } from '../../src/documents/content-hash'
import { Document, type DocumentDocument } from '../../src/documents/schemas/document.schema'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../../src/documents/schemas/document-version.schema'
import { EnvironmentsService } from '../../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  type DeliveryClient,
  type DocumentsClient,
} from './factory'

// The data-lake fixture the delivery and management suites share.
//
// One builder rather than a copy in each suite, so both read the same lake: a
// suite that adds to it (a draft, a longer copy) does so in its own project on
// top of what this leaves, and never by changing what this writes — the
// delivery suite's assertions are about exactly this state.

/** The design's own lake (§6.2). */
export const CHECKOUT_ERRORS = {
  done: { $ref: 'common/done' },
  cardDeclined: { $ref: 'errors/card-declined' },
  expired: { $ref: 'errors/expired' },
}

/** Two fields filled from one json copy. */
export const LANDING = { hero: { $ref: 'copy/hero' }, again: { $ref: 'copy/hero' } }

/** One project holding the fixture lakes, and the clients a suite reads it through. */
export type LakeFixture = {
  slug: string
  projectId: string
  envId: string
  api: DocumentsClient
  /** A delivery key with `content:read` and nothing else. */
  d: DeliveryClient
}

/**
 * A project in en-US, uk-UA and de-DE with `checkout-errors` and `landing`
 * published, the copies they hold, and a delivery key. `errors/expired` is
 * never written.
 */
export async function seedLakeProject(
  app: INestApplication,
  cookie: string[],
): Promise<LakeFixture> {
  const project = await createProject(app, cookie, {
    defaultLocale: 'en-US',
    locales: ['en-US', 'uk-UA', 'de-DE'],
  })
  const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
  const api = docs(app, cookie, project.slug, 'prod')

  await api.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
  await api.put('common/done', 'uk-UA', { type: 'text', content: 'Готово' }).expect(200)
  await api
    .put('errors/card-declined', 'en-US', { type: 'text', content: 'Card declined' })
    .expect(200)
  await api
    .put('copy/hero', 'en-US', { type: 'json', content: { title: 'Hello', sub: 'Small' } })
    .expect(200)
  await api.put('copy/hero', 'uk-UA', { type: 'json', content: { title: 'Привіт' } }).expect(200)
  await api
    .put('_lakes/checkout-errors', 'en-US', { type: 'json', content: CHECKOUT_ERRORS })
    .expect(200)
  await api.put('_lakes/landing', 'en-US', { type: 'json', content: LANDING }).expect(200)
  await api
    .publish([
      { key: 'common/done', locale: 'en-US' },
      { key: 'common/done', locale: 'uk-UA' },
      { key: 'errors/card-declined', locale: 'en-US' },
      { key: 'copy/hero', locale: 'en-US' },
      { key: 'copy/hero', locale: 'uk-UA' },
      { key: '_lakes/checkout-errors', locale: 'en-US' },
      { key: '_lakes/landing', locale: 'en-US' },
    ])
    .expect(200)

  const key = await createKey(app, cookie, project.slug, {
    kind: 'delivery',
    scopes: ['content:read'],
    env: 'prod',
  })
  const d = delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))
  return { slug: project.slug, projectId: project.id, envId, api, d }
}

/**
 * Many published text copies in one locale, for a suite that needs thousands
 * of them — a full lake is 10,000 — and has no interest in how they got there.
 *
 * The first goes through the API — saved and published — and every other is a
 * clone of its two rows with the key, the body, the hash and the ids changed,
 * written by one `insertMany` per collection. Cloning a row the write path
 * produced, rather than spelling the fields out, is what keeps the rest
 * indistinguishable from it to the resolver: whatever a publish sets (`refs`,
 * `publishedRefs`, the timestamps, fields added after this was written) is
 * carried over as it is. Pushing and publishing them instead costs minutes.
 *
 * Nothing is emitted for the cloned rows, so they are in no search index and
 * no cache was told about them — fine for a fixture read fresh, wrong for a
 * suite about invalidation.
 */
export async function seedPublishedTextCopies(
  app: INestApplication,
  fx: Pick<LakeFixture, 'projectId' | 'envId' | 'api'>,
  copies: readonly (readonly [key: string, content: string])[],
  locale = 'en-US',
): Promise<void> {
  const [first, ...rest] = copies
  if (!first) return
  await fx.api.put(first[0], locale, { type: 'text', content: first[1] }).expect(200)
  await fx.api.publish([{ key: first[0], locale }]).expect(200)
  if (rest.length === 0) return

  const documents = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
  const versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
  const row = await documents
    .findOne({
      projectId: new Types.ObjectId(fx.projectId),
      envId: new Types.ObjectId(fx.envId),
      key: first[0],
      locale,
      deletedAt: null,
    })
    .orFail()
    .lean()
  const version = await versions.findById(row.publishedVersionId).orFail().lean()
  // Every field is carried over as it is except these, so a template with a
  // preview or title derived otherwise, or a draft ahead of what is
  // published, would seed rows the API could not have written.
  if (
    (row.preview !== null && row.preview !== first[1]) ||
    (row.title !== null && row.title !== first[1]) ||
    String(row.currentVersionId) !== String(version._id)
  ) {
    throw new Error(`${first[0]} is not a template seedPublishedTextCopies can clone`)
  }

  const rows = rest.map(([key, content]) => {
    const documentId = new Types.ObjectId()
    const head = new Types.ObjectId()
    return {
      row: {
        ...row,
        _id: documentId,
        key,
        preview: row.preview === null ? null : content,
        title: row.title === null ? null : content,
        currentVersionId: head,
        publishedVersionId: head,
      },
      version: { ...version, _id: head, documentId, content, contentHash: contentHash(content) },
    }
  })
  await versions.insertMany(rows.map((entry) => entry.version))
  await documents.insertMany(rows.map((entry) => entry.row))
}
