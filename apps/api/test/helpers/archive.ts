import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { originalKey, ASSET_STORE, type AssetStore } from '../../src/assets/store/asset-store'
import { ancestorFolders, INDEX_SEGMENT } from '../../src/documents/key.util'
import type { TestAuth } from './factory'

/**
 * The archive `quillet backup` writes, built by walking this API.
 *
 * Written here rather than imported from the CLI because the CLI is a separate
 * repository: what this suite has to prove is that the *format* round-trips, so
 * the fixture is assembled from the same routes and in the same order the CLI's
 * design (§8.2) specifies, and the naming is asserted against `documentPath`
 * below. If this and the CLI ever disagree, the disagreement is in one small
 * file rather than spread through a suite.
 *
 * The one deliberate difference is the bytes: the CLI fetches each file through
 * the URL the asset view carries, and this reads the same object out of the
 * store the API is configured with. The bytes are identical either way — the
 * delivery route streams that object — and a store read needs no signed URL for
 * a private file and no second HTTP server.
 */

/** `envs/<env>/documents/<key>.<locale>.json`, as format 1 names it. */
export function documentPath(env: string, key: string, locale: string): string {
  return `envs/${env}/documents/${key}.${locale}.json`
}

export type ArchivedVersion = {
  number: number
  contentHash: string
  message: string | null
  createdBy: string
  createdAt: string
  publishedAt: string | null
  unpublishedAt: string | null
  body: unknown
}

export type ArchivedDocument = {
  document: Record<string, unknown>
  published: number | null
  versions: ArchivedVersion[]
}

export type Archive = {
  manifest: Record<string, unknown>
  environments: Record<string, unknown>[]
  folders: Record<string, unknown>[]
  assets: Record<string, unknown>[]
  documents: Record<string, ArchivedDocument[]>
  /** `assets/<id>` — the bytes, which never travel in the staging body. */
  bytes: Map<string, Buffer>
}

type Page<T> = { items: T[]; nextCursor: string | null }

/** Every page of a listing, in order, following `nextCursor` as the CLI does. */
async function pages<T>(
  app: INestApplication,
  auth: TestAuth,
  path: string,
  query: Record<string, string>,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  do {
    const search = new URLSearchParams({ ...query, ...(cursor ? { cursor } : {}) })
    const req = request(app.getHttpServer()).get(`${path}?${search.toString()}`)
    const answer = await (Array.isArray(auth)
      ? req.set('Cookie', auth)
      : req.set('Authorization', auth))
    if (answer.status !== 200) {
      throw new Error(`archive: ${path} answered ${answer.status} ${JSON.stringify(answer.body)}`)
    }
    const page = answer.body as Page<T>
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return items
}

/** One request, or `null` for the 404 a missing `_index` answers. */
async function maybe(
  app: INestApplication,
  auth: TestAuth,
  path: string,
): Promise<Record<string, unknown> | null> {
  const req = request(app.getHttpServer()).get(path)
  const answer = await (Array.isArray(auth)
    ? req.set('Cookie', auth)
    : req.set('Authorization', auth))
  if (answer.status === 404) return null
  if (answer.status !== 200) {
    throw new Error(`archive: ${path} answered ${answer.status} ${JSON.stringify(answer.body)}`)
  }
  return answer.body as Record<string, unknown>
}

export type BackupOptions = {
  slug: string
  projectId: string
  locales: string[]
  environments: string[]
}

/**
 * A whole project, read back as format 1.
 *
 * Deterministic: environments in the order given, documents by key then locale,
 * assets by id, versions newest first — so two backups of an unchanged project
 * differ only in the manifest's `createdAt`, which is the property §8.2 asks
 * for and the one that makes a diff of two archives readable.
 */
export async function backup(
  app: INestApplication,
  auth: TestAuth,
  options: BackupOptions,
): Promise<Archive> {
  const base = `/api/v1/projects/${options.slug}`
  const environments = await listOf(app, auth, `${base}/environments`)
  const folders = (await maybe(app, auth, `${base}/folders`))?.items as
    Record<string, unknown>[] | undefined
  const assets = await pages<Record<string, unknown>>(app, auth, `${base}/assets`, { limit: '100' })
  assets.sort((a, b) => String(a.id).localeCompare(String(b.id)))

  const store = app.get<AssetStore>(ASSET_STORE)
  const bytes = new Map<string, Buffer>()
  for (const asset of assets) {
    const object = await store.get(originalKey(options.projectId, String(asset.id)))
    if (!object) throw new Error(`archive: no bytes for asset ${String(asset.id)}`)
    const chunks: Buffer[] = []
    for await (const chunk of object.stream) chunks.push(chunk as Buffer)
    bytes.set(String(asset.id), Buffer.concat(chunks))
  }

  const documents: Record<string, ArchivedDocument[]> = {}
  for (const env of options.environments) {
    const envBase = `${base}/envs/${env}`
    const found = new Map<string, Record<string, unknown>>()
    for (const locale of options.locales) {
      for (const view of await pages<Record<string, unknown>>(app, auth, `${envBase}/documents`, {
        locale,
        limit: '100',
      })) {
        found.set(`${String(view.key)}|${String(view.locale)}`, view)
      }
    }
    // The listing hides a folder's `_index` (design §3.1), so each one is
    // fetched by key for every folder the keys imply — the project root
    // included — and a 404 is tolerated, exactly as §8.2 specifies.
    const folderPaths = new Set<string>([''])
    for (const view of found.values()) {
      for (const folder of ancestorFolders(String(view.key))) folderPaths.add(folder)
    }
    for (const folder of folderPaths) {
      for (const locale of options.locales) {
        const index = await maybe(
          app,
          auth,
          `${envBase}/documents/${folder}${INDEX_SEGMENT}?locale=${locale}`,
        )
        if (index) found.set(`${String(index.key)}|${String(index.locale)}`, index)
      }
    }

    const entries: ArchivedDocument[] = []
    for (const view of [...found.values()].sort(
      (a, b) =>
        String(a.key).localeCompare(String(b.key)) ||
        String(a.locale).localeCompare(String(b.locale)),
    )) {
      const versions = await pages<Record<string, unknown>>(
        app,
        auth,
        `${envBase}/versions/${String(view.key)}`,
        { locale: String(view.locale), bodies: '1', limit: '100' },
      )
      entries.push({
        // The view as the API answered it, minus the body a single read adds:
        // a `DocumentView` in a listing carries no `content`, and the bodies
        // live in `versions`.
        document: withoutContent(view),
        published: (view.publishedVersion as number | null) ?? null,
        versions: versions.map((version) => ({
          number: version.number as number,
          contentHash: version.contentHash as string,
          message: (version.message as string | null) ?? null,
          createdBy: version.createdBy as string,
          createdAt: version.createdAt as string,
          publishedAt: (version.publishedAt as string | null) ?? null,
          unpublishedAt: (version.unpublishedAt as string | null) ?? null,
          // `content` on the wire, `body` in the archive (§8.1).
          body: version.content,
        })),
      })
    }
    documents[env] = entries
  }

  return {
    manifest: {
      format: 1,
      cli: '0.0.0-test',
      apiUrl: 'http://localhost',
      project: options.slug,
      createdAt: new Date().toISOString(),
      counts: {
        environments: options.environments.length,
        documents: Object.values(documents).reduce((total, list) => total + list.length, 0),
        versions: Object.values(documents).reduce(
          (total, list) => total + list.reduce((n, entry) => n + entry.versions.length, 0),
          0,
        ),
        assets: assets.length,
        bytes: [...bytes.values()].reduce((total, buffer) => total + buffer.length, 0),
      },
      skipped: [],
    },
    environments,
    folders: folders ?? [],
    // `url` is removed: it is built from this deployment's `BASE_URL` and means
    // nothing to the instance the archive is restored into.
    assets: assets.map((asset) => without(asset, 'url')),
    documents,
    bytes,
  }
}

/** The staging body: the archive minus the bytes. */
export function stageBody(archive: Archive): Record<string, unknown> {
  return {
    manifest: archive.manifest,
    environments: archive.environments,
    folders: archive.folders,
    assets: archive.assets,
    documents: archive.documents,
  }
}

/** The same record without one field — what `url` and `content` both need. */
function without(value: Record<string, unknown>, field: string): Record<string, unknown> {
  const copy = { ...value }
  delete copy[field]
  return copy
}

async function listOf(
  app: INestApplication,
  auth: TestAuth,
  path: string,
): Promise<Record<string, unknown>[]> {
  const req = request(app.getHttpServer()).get(path)
  const answer = await (Array.isArray(auth)
    ? req.set('Cookie', auth)
    : req.set('Authorization', auth))
  if (answer.status !== 200) {
    throw new Error(`archive: ${path} answered ${answer.status} ${JSON.stringify(answer.body)}`)
  }
  return answer.body as Record<string, unknown>[]
}

function withoutContent(view: Record<string, unknown>): Record<string, unknown> {
  return without(view, 'content')
}
