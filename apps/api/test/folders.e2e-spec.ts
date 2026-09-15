import { getModelToken } from '@nestjs/mongoose'
import type { Model, Types } from 'mongoose'
import request from 'supertest'
import { MAX_NAME_LENGTH } from '../src/assets/asset-name'
import { AssetFoldersService } from '../src/assets/folders/asset-folders.service'
import {
  AssetFolder,
  type AssetFolderDocument,
} from '../src/assets/folders/schemas/asset-folder.schema'
import { createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A view of the service that names its private whole-tree read.
 *
 * The rollback test below has to land a write inside the window between that
 * read and the post-write re-read, and that window has no seam a test can
 * reach from outside. Typed as `unknown` in and out: this suite only has to
 * pass the tree through untouched, never to look at it.
 */
type WithTreeOf = { treeOf: (projectId: Types.ObjectId) => Promise<unknown> }

/**
 * The same trick for the delete's own window.
 *
 * `remove` counts what a folder holds, deletes it, then counts again. The
 * thing worth landing a competing write on is the gap between the first count
 * and the delete, and `contentsOf` is the only seam either side of it.
 */
type WithContentsOf = {
  contentsOf: (
    projectId: Types.ObjectId,
    folderId: Types.ObjectId,
  ) => Promise<{ files: number; folders: number }>
}

describe('asset folders', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  const base = () => `/api/v1/projects/${slug}/folders`
  const create = (body: unknown) =>
    request(ctx.app.getHttpServer()).post(base()).set('Cookie', cookie).send(body)
  const patch = (id: string, body: unknown) =>
    request(ctx.app.getHttpServer()).patch(`${base()}/${id}`).set('Cookie', cookie).send(body)
  const remove = (id: string) =>
    request(ctx.app.getHttpServer()).delete(`${base()}/${id}`).set('Cookie', cookie)
  const list = () => request(ctx.app.getHttpServer()).get(base()).set('Cookie', cookie)

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('creates at the root and nested, and lists them flat', async () => {
    const brand = await create({ name: 'Brand' }).expect(201)
    expect(brand.body.parentId).toBeNull()

    const logos = await create({ name: 'Logos', parentId: brand.body.id }).expect(201)
    expect(logos.body.parentId).toBe(brand.body.id)

    const all = await list().expect(200)
    const ids = all.body.items.map((f: { id: string }) => f.id)
    expect(ids).toContain(brand.body.id)
    expect(ids).toContain(logos.body.id)
  })

  it('refuses a name that is only a slash away from a path', async () => {
    const refused = await create({ name: 'brand/logos' }).expect(422)
    expect(refused.body.fields.name).toBe('A folder name cannot contain a slash.')
  })

  it('refuses two folders sharing a name in one place, and allows it in two', async () => {
    const press = await create({ name: 'Press' }).expect(201)
    await create({ name: 'Press' }).expect(422)

    // The same name under a different parent is a different folder.
    await create({ name: 'Shared', parentId: press.body.id }).expect(201)
    await create({ name: 'Shared' }).expect(201)
  })

  it('renames and reparents in one write', async () => {
    const home = await create({ name: 'Home' }).expect(201)
    const child = await create({ name: 'Child', parentId: home.body.id }).expect(201)
    const other = await create({ name: 'Other' }).expect(201)

    const moved = await patch(child.body.id, {
      name: 'Renamed',
      parentId: other.body.id,
    }).expect(200)
    expect(moved.body.name).toBe('Renamed')
    expect(moved.body.parentId).toBe(other.body.id)
  })

  it('refuses a folder moved into itself or into its own descendant', async () => {
    const a = await create({ name: 'A' }).expect(201)
    const b = await create({ name: 'B', parentId: a.body.id }).expect(201)

    const intoSelf = await patch(a.body.id, { parentId: a.body.id }).expect(422)
    expect(intoSelf.body.fields.parentId).toBe('A folder cannot be moved inside itself.')
    await patch(a.body.id, { parentId: b.body.id }).expect(422)
  })

  it('refuses a move into itself even when the id is spelled in a different case', async () => {
    // Mongoose accepts an ObjectId hex string in either case, so the
    // self/ancestor check has to compare against the canonical id the
    // document was resolved to — not the raw string the caller sent.
    const a = await create({ name: 'CaseA' }).expect(201)
    const upper = (a.body.id as string).toUpperCase()
    const intoSelf = await patch(a.body.id, { parentId: upper }).expect(422)
    expect(intoSelf.body.fields.parentId).toBe('A folder cannot be moved inside itself.')
  })

  it('refuses a name past the length bound with its own message, not "Enter a name."', async () => {
    const tooLong = await create({ name: 'a'.repeat(MAX_NAME_LENGTH + 1) }).expect(422)
    expect(tooLong.body.fields.name).toBe(`Use at most ${MAX_NAME_LENGTH} characters.`)
  })

  it('refuses past the depth cap, on create and on move', async () => {
    let parentId: string | null = null
    const chain: string[] = []
    for (let level = 1; level <= 5; level++) {
      const made = await create({ name: `L${level}`, parentId }).expect(201)
      parentId = made.body.id as string
      chain.push(parentId)
    }
    const refused = await create({ name: 'L6', parentId }).expect(422)
    expect(refused.body.fields.parentId).toBe('Folders cannot nest more than 5 deep.')

    // And a move whose SUBTREE would breach it: a two-deep pair cannot go
    // under the fourth level, because its child would land at six.
    const pair = await create({ name: 'Pair' }).expect(201)
    await create({ name: 'PairChild', parentId: pair.body.id }).expect(201)
    await patch(pair.body.id, { parentId: chain[3] }).expect(422)
  })

  it('deletes an empty folder, and refuses one that is not', async () => {
    const holder = await create({ name: 'Holder' }).expect(201)
    const held = await create({ name: 'Held', parentId: holder.body.id }).expect(201)

    const refused = await remove(holder.body.id).expect(409)
    expect(refused.body.error).toBe('in_use')
    expect(refused.body.contains).toEqual({ files: 0, folders: 1 })

    await remove(held.body.id).expect(204)
    await remove(holder.body.id).expect(204)
    // The name is free again once the folder is gone.
    await create({ name: 'Holder' }).expect(201)
  })

  it('answers 404 for a folder of another project, not 403', async () => {
    const other = (await createProject(ctx.app, cookie)).slug
    const mine = await create({ name: 'Mine' }).expect(201)
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/projects/${other}/folders/${mine.body.id}`)
      .set('Cookie', cookie)
      .send({ name: 'Theirs' })
      .expect(404)
  })

  it('never leaves a cycle behind two moves racing to land on each other', async () => {
    const x = await create({ name: 'RaceX' }).expect(201)
    const y = await create({ name: 'RaceY' }).expect(201)

    // Dispatched together so their reads are likely to interleave: each may
    // see the other still at the root and pass its own pre-write ancestry
    // check before either write commits. Whatever order the two writes and
    // the two post-write checks actually land in, neither request may finish
    // having produced a cycle — the one thing this pair of moves would
    // otherwise do silently.
    const [toY, toX] = await Promise.all([
      patch(x.body.id, { parentId: y.body.id }),
      patch(y.body.id, { parentId: x.body.id }),
    ])
    for (const res of [toY, toX]) expect([200, 422]).toContain(res.status)

    // Whatever the outcome, walking up from either one must reach a folder
    // with no parent — the property a cycle would break.
    const all = await list().expect(200)
    const byParentId = new Map<string, string | null>(
      all.body.items.map((f: { id: string; parentId: string | null }) => [f.id, f.parentId]),
    )
    const reachesRoot = (start: string): boolean => {
      let at: string | null = start
      for (let steps = 0; steps < 10 && at !== null; steps++) at = byParentId.get(at) ?? null
      return at === null
    }
    expect(reachesRoot(x.body.id)).toBe(true)
    expect(reachesRoot(y.body.id)).toBe(true)
  })

  it('undoes the name as well as the parent when the post-write guard fires', async () => {
    // The race above is the real thing but cannot be aimed: on most runs the
    // two writes do not interleave and no rollback happens at all. This drives
    // the same window deterministically instead, by landing the competing move
    // between the two whole-tree reads of one request — which is exactly where
    // a concurrent writer would have landed it.
    const service = ctx.app.get(AssetFoldersService)
    const folders = ctx.app.get<Model<AssetFolderDocument>>(getModelToken(AssetFolder.name))
    const x = await create({ name: 'UndoX' }).expect(201)
    const y = await create({ name: 'UndoY' }).expect(201)

    const view = service as unknown as WithTreeOf
    const realTreeOf = view.treeOf
    let reads = 0
    view.treeOf = async (projectId: Types.ObjectId) => {
      const tree = await realTreeOf.call(service, projectId)
      // After the pre-write ancestry read has already passed — it saw UndoY at
      // the root — and before the post-write re-read, which will not.
      if (++reads === 1) {
        await folders.updateOne({ _id: y.body.id }, { $set: { parentId: x.body.id } }).exec()
      }
      return tree
    }

    try {
      const refused = await patch(x.body.id, {
        name: 'UndoRenamed',
        parentId: y.body.id,
      }).expect(422)
      expect(refused.body.fields.parentId).toBe('A folder cannot be moved inside itself.')
      // Both reads happened, so the refusal is the post-write guard's and not
      // some earlier check that never reached the rollback.
      expect(reads).toBe(2)
    } finally {
      delete (view as Partial<WithTreeOf>).treeOf
    }

    // The whole write is undone, not half of it. A refusal that restored the
    // parent and kept the new name would tell the caller the call was rejected
    // while the rename stuck.
    const after = await folders.findById(x.body.id).exec()
    expect(after?.name).toBe('UndoX')
    expect(after?.parentId).toBeNull()
  })

  /**
   * The rollback's own failure path, driven without a mocked throw.
   *
   * Two competing writes, one per whole-tree read. The first lands the cycle
   * the post-write guard will find; the second takes the root name slot the
   * undo has to put this folder back into, so the restoring `save()` meets the
   * real unique index. Nothing here is stubbed to throw — the index throws.
   *
   * What it pins is that the API does not report the tidy 422 in this case. A
   * cycle is committed and this process could not undo it; answering "a folder
   * cannot be moved inside itself" would tell the caller the call was rejected
   * while a broken tree stayed behind.
   */
  it('fails loudly when the undo itself cannot be written', async () => {
    const service = ctx.app.get(AssetFoldersService)
    const folders = ctx.app.get<Model<AssetFolderDocument>>(getModelToken(AssetFolder.name))
    const x = await create({ name: 'LoudX' }).expect(201)
    const y = await create({ name: 'LoudY' }).expect(201)

    const view = service as unknown as WithTreeOf
    const realTreeOf = view.treeOf
    let reads = 0
    let squatter: Types.ObjectId | null = null
    view.treeOf = async (projectId: Types.ObjectId) => {
      const tree = await realTreeOf.call(service, projectId)
      if (++reads === 1) {
        // After the pre-write ancestry read has passed, so the move commits.
        await folders.updateOne({ _id: y.body.id }, { $set: { parentId: x.body.id } }).exec()
      } else if (reads === 2) {
        // Read after the write, undo about to run: `LoudX` at the root is
        // where this folder is going back to, and it is taken now.
        const made = await folders.create({
          projectId,
          name: 'LoudX',
          parentId: null,
          createdBy: 'user:squatter',
        })
        squatter = made._id
      }
      return tree
    }

    try {
      const failed = await patch(x.body.id, { parentId: y.body.id }).expect(500)
      expect(failed.body.message).toBe('Could not undo the move. Check the folder tree.')
      expect(reads).toBe(2)
    } finally {
      delete (view as Partial<WithTreeOf>).treeOf
      // The cycle really is left behind — that is what the 500 says — so this
      // suite's remaining state has to be put right by hand rather than by the
      // API, which is the point.
      if (squatter) await folders.deleteOne({ _id: squatter }).exec()
      await folders.deleteMany({ _id: { $in: [x.body.id, y.body.id] } }).exec()
    }
  })

  /**
   * Item A4: two concurrent moves can each pass the depth check and together
   * produce a tree deeper than the cap. Driven deterministically through the
   * same seam as the cycle case: the pre-write check sees a one-deep subtree
   * and allows the move, and by the post-write read the subtree is two deep
   * and the chain is six.
   */
  it('undoes a move another write made too deep between the two reads', async () => {
    const service = ctx.app.get(AssetFoldersService)
    const folders = ctx.app.get<Model<AssetFolderDocument>>(getModelToken(AssetFolder.name))

    // A legal chain of four — the deepest thing a one-folder subtree may join.
    let deepest: string | null = null
    for (const name of ['Deep1', 'Deep2', 'Deep3', 'Deep4']) {
      const made = await create({ name, parentId: deepest }).expect(201)
      deepest = made.body.id as string
    }
    const mover = await create({ name: 'DeepMover' }).expect(201)

    const view = service as unknown as WithTreeOf
    const realTreeOf = view.treeOf
    let reads = 0
    view.treeOf = async (projectId: Types.ObjectId) => {
      const tree = await realTreeOf.call(service, projectId)
      if (++reads === 1) {
        // Legal where it is written — `DeepMover` is at the root, so this
        // child is at depth 2 — and illegal the moment the move lands.
        await folders.create({
          projectId,
          name: 'DeepRider',
          parentId: mover.body.id,
          createdBy: 'user:racer',
        })
      }
      return tree
    }

    try {
      const refused = await patch(mover.body.id, { parentId: deepest }).expect(422)
      expect(refused.body.fields.parentId).toBe('Folders cannot nest more than 5 deep.')
      // Both reads happened, so this is the post-write check and not the
      // pre-write one, which saw a subtree of height 1 and allowed the move.
      expect(reads).toBe(2)
    } finally {
      delete (view as Partial<WithTreeOf>).treeOf
    }

    const after = await folders.findById(mover.body.id).exec()
    expect(after?.parentId).toBeNull()
  })

  /**
   * Item A3: `remove` counts, deletes, and counts again.
   *
   * A folder created under this one between the first count and the delete
   * would otherwise survive as an orphan — holding a `parentId` that names no
   * row, so invisible on every screen that computes children by `parentId`,
   * and still occupying a sibling-name slot under the unique index. A
   * transaction does not close it: the delete and the competing insert touch
   * different documents and conflict over nothing.
   */
  it('puts a folder back when a child lands between the emptiness check and the delete', async () => {
    const service = ctx.app.get(AssetFoldersService)
    const folders = ctx.app.get<Model<AssetFolderDocument>>(getModelToken(AssetFolder.name))
    const doomed = await create({ name: 'RaceDelete' }).expect(201)
    const original = await folders.findById(doomed.body.id).exec()

    const view = service as unknown as WithContentsOf
    const realContentsOf = view.contentsOf
    let reads = 0
    view.contentsOf = async (projectId: Types.ObjectId, folderId: Types.ObjectId) => {
      const counts = await realContentsOf.call(service, projectId, folderId)
      // After the emptiness check has already passed — it saw nothing inside —
      // and before the delete, which is where a concurrent writer would land.
      if (++reads === 1) {
        await folders.create({
          projectId,
          name: 'Smuggled',
          parentId: doomed.body.id,
          createdBy: 'user:racer',
        })
      }
      return counts
    }

    try {
      const refused = await remove(doomed.body.id).expect(409)
      expect(refused.body.message).toBe('This folder is not empty.')
      // The counts the post-write check found, not the empty ones the first
      // check saw: a refusal reporting `{files: 0, folders: 0}` would be
      // telling the caller to empty a folder it had just called empty.
      expect(refused.body.contains).toEqual({ files: 0, folders: 1 })
      expect(reads).toBe(2)
    } finally {
      delete (view as Partial<WithContentsOf>).contentsOf
    }

    // The same document back, id included — the child's `parentId` names it,
    // and a folder restored under a fresh id would leave that child orphaned
    // exactly as the delete did.
    const after = await folders.findById(doomed.body.id).exec()
    expect(after?.name).toBe('RaceDelete')
    expect(after?.parentId).toBeNull()
    // Restored, not re-made: putting a row back is not an edit of it, and a
    // refreshed `updatedAt` would say somebody changed this folder when what
    // happened is that nothing did.
    expect(after?.createdAt).toEqual(original?.createdAt)
    expect(after?.updatedAt).toEqual(original?.updatedAt)

    // And it is reachable the way every screen reaches it: as the parent of
    // the row that survived the window.
    const child = await folders.findOne({ name: 'Smuggled' }).exec()
    expect(String(child?.parentId)).toBe(doomed.body.id)

    // It is genuinely still deletable, which an orphan's parent would not be.
    await folders.deleteOne({ _id: child?._id }).exec()
    await remove(doomed.body.id).expect(204)
  })
})
