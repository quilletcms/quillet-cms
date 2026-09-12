import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import {
  DocumentVersion as DocumentVersionSchemaClass,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import {
  Document as DocumentSchemaClass,
  type DocumentDocument,
} from '../src/documents/schemas/document.schema'
import { Environment as EnvironmentSchemaClass } from '../src/environments/schemas/environment.schema'
import { ApiKey as ApiKeySchemaClass } from '../src/keys/schemas/api-key.schema'
import { Membership as MembershipSchemaClass } from '../src/projects/schemas/membership.schema'
import { withTestApp, type TestApp } from './setup'

/** Every path the models declare as an id, by the class that declares it. */
const ID_PATHS: [string, string[]][] = [
  [DocumentSchemaClass.name, ['projectId', 'envId', 'currentVersionId', 'publishedVersionId']],
  [DocumentVersionSchemaClass.name, ['documentId', 'projectId', 'envId']],
  [EnvironmentSchemaClass.name, ['projectId']],
  [ApiKeySchemaClass.name, ['projectId', 'envId']],
  [MembershipSchemaClass.name, ['userId', 'projectId']],
]

describe('id paths are declared as ObjectId, not Mixed', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  // `Types.ObjectId` is the BSON class and `SchemaTypes.ObjectId` is the schema
  // type; mongoose reads the first as `Mixed`, which casts nothing. A filter
  // built from a string id then compares text to a stored `ObjectId` and
  // matches no row — with no error, so the read simply answers empty.
  it.each(ID_PATHS)('declares %s’s ids as ObjectId', (name, paths) => {
    const model = app.get<Model<unknown>>(getModelToken(name))
    for (const path of paths) {
      expect([name, path, model.schema.path(path).instance]).toEqual([name, path, 'ObjectId'])
    }
  })

  it('matches a stored row through a filter built from string ids', async () => {
    const documents = app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))
    const versions = app.get<Model<DocumentVersionDocument>>(
      getModelToken(DocumentVersionSchemaClass.name),
    )
    const projectId = new Types.ObjectId()
    const envId = new Types.ObjectId()
    const created = await documents.create({
      projectId,
      envId,
      key: '_schemas/product',
      locale: 'en-US',
      type: 'json',
      createdBy: 'user:000000000000000000000000',
    })
    await versions.create({
      documentId: created._id,
      projectId,
      envId,
      number: 1,
      content: { type: 'object' },
      contentHash: 'a'.repeat(64),
      createdBy: created.createdBy,
    })

    // No cast at the call site: this is what every read built from an `IdLike`
    // looks like, and delivery carries its ids as text because they double as
    // cache keys.
    const found = await documents
      .findOne({
        projectId: projectId.toString(),
        envId: envId.toString(),
        key: '_schemas/product',
        locale: 'en-US',
        deletedAt: null,
      })
      .lean()
      .exec()
    expect(found?.key).toBe('_schemas/product')

    const version = await versions
      .findOne({ documentId: created._id.toString(), projectId: projectId.toString() })
      .lean()
      .exec()
    expect(version?.number).toBe(1)
  })
})
