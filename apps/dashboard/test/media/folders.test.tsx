import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { api } from '@/api/client'
import { useUploadAsset } from '@/api/hooks/assets'
import { useCreateFolder, useDeleteFolder, useFolders, useUpdateFolder } from '@/api/hooks/folders'
import { fx, type FolderView } from '../msw/fixtures'
import { renderHookWithProviders, renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

/**
 * The API's own sentences, spelled out here rather than imported.
 *
 * They live in `apps/api/src/assets/folders/inputs.ts`, `folder-name.ts` and
 * `assets/inputs.ts`, which the dashboard cannot import from; and importing
 * the *double's* copies would make every assertion below circular — an edit to
 * the constant would move both sides at once and the test would still pass.
 * The reason to pin a sentence at all is that Tasks 7 and 8 render it to a
 * person, so the test has to hold its own copy of what the server says.
 */
const NO_SUCH_FOLDER = 'No such folder.'
const DUPLICATE_NAME = 'A folder of that name is already here.'
const TOO_DEEP = 'Folders cannot nest more than 5 deep.'
const WOULD_CYCLE = 'A folder cannot be moved inside itself.'
const NOT_EMPTY = 'This folder is not empty.'
const NAME_HAS_SLASH = 'A folder name cannot contain a slash.'
const NAME_REQUIRED = 'Enter a name.'
const NAME_TOO_LONG = 'Use at most 200 characters.'
const UNKNOWN_FIELD = 'Unknown field.'
const COULD_NOT_CREATE_FOLDER = 'Could not create the folder.'
const COULD_NOT_SAVE_FOLDER = 'Could not save the folder.'
const COULD_NOT_UPLOAD = 'Could not upload the file.'
const COULD_NOT_LIST_ASSETS = 'Could not list the files.'
const COULD_NOT_SAVE_ASSET = 'Could not save the file.'

/** A folder id of the shape the API mints that nothing in the state holds. */
const MISSING_FOLDER = 'deadbeefdeadbeefdeadbeef'

const FOLDERS = '/api/v1/projects/{project}/folders' as const
const ASSETS = '/api/v1/projects/{project}/assets' as const
const ASSET = '/api/v1/projects/{project}/assets/{id}' as const
const acme = { project: 'acme' }

const folderNamed = (name: string): FolderView => state.folders.find((f) => f.name === name)!

/**
 * Seeds a chain of folders, each inside the one before, and hands them back
 * top-down. Written into the state rather than created through the API: a test
 * about the move rule should not also be a test of the create rule.
 */
function chain(names: string[], parentId: string | null = null): FolderView[] {
  const made: FolderView[] = []
  let at = parentId
  for (const name of names) {
    const folder = fx.folderView({ name, parentId: at })
    state.folders.push(folder)
    made.push(folder)
    at = folder.id
  }
  return made
}

/**
 * A folder DELETE read as the wire answers it.
 *
 * The hooks throw an `ApiError`, which carries `fields` but not the `contains`
 * counts a folder's 409 arrives with — and those counts are the only thing
 * that says *which* half of the emptiness check refused. So this one reads the
 * body itself, the way `assets.test.ts` reads a refused upload.
 */
async function deleteFolder(id: string) {
  const response = await fetch(`${window.location.origin}/api/v1/projects/acme/folders/${id}`, {
    method: 'DELETE',
  })
  return {
    status: response.status,
    body: response.status === 204 ? null : ((await response.json()) as unknown),
  }
}

/** The file names one `?folder=` spelling returns, sorted, with the status. */
async function listedWith(query: string) {
  const response = await fetch(`${window.location.origin}/api/v1/projects/acme/assets${query}`)
  // `items` optional, and the status returned beside the names: a refusal has
  // no items at all, and a listing test whose helper threw on one would report
  // a `TypeError` where it means to report the status the double answered.
  const page = (await response.json()) as { items?: { name: string }[] }
  return { status: response.status, names: (page.items ?? []).map((asset) => asset.name).sort() }
}

/**
 * Open the upload dialog from the page's button, add files, and confirm.
 *
 * The page has no file input of its own: an upload is started deliberately,
 * inside the dialog.
 */
/** A folder's row in the shell's left panel, which is where folders live now. */
const folderRow = (name: string) => screen.getByRole('treeitem', { name })

async function uploadThrough(...files: File[]) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload files' }))
  const dialog = await screen.findByRole('dialog', { name: 'Upload files' })
  await userEvent.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, files)
  await userEvent.click(within(dialog).getByRole('button', { name: /^Upload \d+ file/ }))
}

describe('the folders double', () => {
  it('lists the seeded folders', async () => {
    const { result } = renderHookWithProviders(() => useFolders('acme'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items.map((f) => f.name)).toContain('Brand')
  })

  it('refuses a duplicate name in one place', async () => {
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    await expect(
      act(() => result.current.mutateAsync({ name: 'Brand', parentId: null })),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_CREATE_FOLDER,
      fields: { name: DUPLICATE_NAME },
    })
  })

  it('allows the same name under a different parent', async () => {
    const brand = folderNamed('Brand')
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    const created = await act(() =>
      result.current.mutateAsync({ name: 'Brand', parentId: brand.id }),
    )
    expect(created).toMatchObject({ name: 'Brand', parentId: brand.id })
  })

  it('refuses a name with a slash, an empty one, and one past the cap', async () => {
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    const refusal = { status: 422, code: 'validation_failed', message: COULD_NOT_CREATE_FOLDER }

    await expect(
      act(() => result.current.mutateAsync({ name: 'Brand/Logos' })),
    ).rejects.toMatchObject({ ...refusal, fields: { name: NAME_HAS_SLASH } })

    await expect(act(() => result.current.mutateAsync({ name: '   ' }))).rejects.toMatchObject({
      ...refusal,
      fields: { name: NAME_REQUIRED },
    })

    await expect(
      act(() => result.current.mutateAsync({ name: 'x'.repeat(201) })),
    ).rejects.toMatchObject({ ...refusal, fields: { name: NAME_TOO_LONG } })

    // 200 exactly is the cap, not one past it: a check written with the wrong
    // comparison would refuse this one too.
    await expect(
      act(() => result.current.mutateAsync({ name: 'x'.repeat(200) })),
    ).resolves.toMatchObject({ name: 'x'.repeat(200) })
  })

  // Both schemas are `z.strictObject`, so a field the API has no place for is
  // a 422 at the controller, before any rule of the service has run.
  it('refuses a body field it has no place for, on create and on patch', async () => {
    await expect(
      api.POST(FOLDERS, {
        params: { path: acme },
        body: { name: 'Swatches', parentId: null, colour: 'red' } as never,
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_CREATE_FOLDER,
      fields: { colour: UNKNOWN_FIELD },
    })

    await expect(
      api.PATCH('/api/v1/projects/{project}/folders/{folderId}', {
        params: { path: { ...acme, folderId: folderNamed('Brand').id } },
        body: { name: 'Branding', colour: 'red' } as never,
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_SAVE_FOLDER,
      fields: { colour: UNKNOWN_FIELD },
    })
    expect(folderNamed('Brand')).toBeDefined()
  })

  // The subtlest rule in the double, and the easiest to regress into a check
  // on the target's depth alone: what a move has to fit is the target's depth
  // *plus the height of the subtree coming with it*. Both sides of the
  // boundary, because a double that refused every move would pass the first
  // half on its own.
  it('measures a move by the height of what moves, not the target depth alone', async () => {
    const [tall] = chain(['Tall', 'Taller', 'Tallest']) // three levels, at the root
    const logos = folderNamed('Logos') // depth 2, under Brand
    const [deep] = chain(['Deep'], logos.id) // depth 3

    const { result } = renderHookWithProviders(() => useUpdateFolder('acme'))

    // depth 3 + height 3 = 6, one past the cap.
    await expect(
      act(() => result.current.mutateAsync({ id: tall.id, body: { parentId: deep.id } })),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_SAVE_FOLDER,
      fields: { parentId: TOO_DEEP },
    })
    expect(folderNamed('Tall').parentId).toBeNull()

    // depth 2 + height 3 = 5, exactly the cap, and allowed.
    await expect(
      act(() => result.current.mutateAsync({ id: tall.id, body: { parentId: logos.id } })),
    ).resolves.toMatchObject({ id: tall.id, parentId: logos.id })
  })

  it('refuses moving a folder inside itself or inside its own descendant', async () => {
    const brand = folderNamed('Brand')
    const logos = folderNamed('Logos')
    const { result } = renderHookWithProviders(() => useUpdateFolder('acme'))
    const refusal = {
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_SAVE_FOLDER,
      fields: { parentId: WOULD_CYCLE },
    }

    await expect(
      act(() => result.current.mutateAsync({ id: brand.id, body: { parentId: brand.id } })),
    ).rejects.toMatchObject(refusal)

    await expect(
      act(() => result.current.mutateAsync({ id: brand.id, body: { parentId: logos.id } })),
    ).rejects.toMatchObject(refusal)
    expect(folderNamed('Brand').parentId).toBeNull()
  })

  // The two halves of the emptiness check, pinned one at a time — and only the
  // counts can tell them apart. `Logos` has no child folder, so a refusal there
  // can only be the file; `Brand` holds no file, so a refusal there can only be
  // the child folder.
  it('refuses deleting a folder that still holds a file, and counts the file', async () => {
    const logos = folderNamed('Logos')
    state.assets[0].folderId = logos.id

    const refused = await deleteFolder(logos.id)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({
      error: 'in_use',
      message: NOT_EMPTY,
      contains: { files: 1, folders: 0 },
    })
    expect(state.folders).toContain(logos)
  })

  it('refuses deleting a folder that still holds a folder, and counts the folder', async () => {
    const refused = await deleteFolder(folderNamed('Brand').id)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({
      error: 'in_use',
      message: NOT_EMPTY,
      contains: { files: 0, folders: 1 },
    })
  })

  // So that neither refusal above can be passing because the double refuses
  // every delete.
  it('lets an empty folder go', async () => {
    const { result } = renderHookWithProviders(() => useDeleteFolder('acme'))
    await act(() => result.current.mutateAsync(folderNamed('Logos').id))
    expect(state.folders.map((f) => f.name)).toEqual(['Brand'])
  })

  // `?folder=` three ways. The absent case names both files rather than
  // asserting that one is missing: an exclusion-only assertion passes against
  // an empty page, which is a defect this branch has shipped twice.
  it('takes ?folder= as one folder, as the root, and — absent or empty — as no filter', async () => {
    state.assets[0].folderId = folderNamed('Brand').id // dot.png filed; note.pdf not

    expect(await listedWith(`?folder=${folderNamed('Brand').id}`)).toEqual({
      status: 200,
      names: ['dot.png'],
    })
    expect(await listedWith('?folder=root')).toEqual({ status: 200, names: ['note.pdf'] })
    expect(await listedWith('')).toEqual({ status: 200, names: ['dot.png', 'note.pdf'] })
    // Empty is absent, not `root` — only fixed in abf31f5, so a live regression risk.
    expect(await listedWith('?folder=')).toEqual({ status: 200, names: ['dot.png', 'note.pdf'] })
  })

  // A folder id nothing holds is an *input* the asset routes refuse, not a
  // missing resource: 422 with the field named, never the 404 the folder routes
  // themselves answer. The status is the point of this one.
  it('answers 422 rather than 404 for an unknown folder on the asset routes', async () => {
    await expect(
      api.GET(ASSETS, { params: { path: acme, query: { folder: MISSING_FOLDER } } }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_LIST_ASSETS,
      fields: { folder: NO_SUCH_FOLDER },
    })

    await expect(
      api.PATCH(ASSET, {
        params: { path: { ...acme, id: state.assets[0].id } },
        body: { folderId: MISSING_FOLDER },
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_SAVE_ASSET,
      fields: { folderId: NO_SUCH_FOLDER },
    })

    const { result } = renderHookWithProviders(() => useUploadAsset('acme'))
    await expect(
      act(() =>
        result.current.mutateAsync({
          file: new File([fx.pngBytes], 'dot.png', { type: 'image/png' }),
          folderId: MISSING_FOLDER,
        }),
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: COULD_NOT_UPLOAD,
      fields: { folder: NO_SUCH_FOLDER },
    })
  })
})

describe('browsing folders', () => {
  it('shows the structure in the left panel and navigates into a folder', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))

    // The row marks where you are, and the breadcrumb still offers the way back.
    expect(folderRow('Brand')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'All files' })).toBeInTheDocument()

    // The child is in the tree, folded away until Brand is unfolded — the
    // structure is on screen whether or not you have walked into it.
    fireEvent.keyDown(folderRow('Brand'), { key: 'ArrowRight' })
    expect(folderRow('Logos')).toBeInTheDocument()
  })

  it('uploads into the folder being viewed', async () => {
    const seen: (string | null)[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('folder') as string | null)
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))
    await uploadThrough(new File([fx.pngBytes], 'in-folder.png', { type: 'image/png' }))
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() => expect(seen).toEqual([brand.id]))
  })

  it('creates a folder inside the folder being viewed', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'New folder' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Icons')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() =>
      expect(state.folders.some((f) => f.name === 'Icons' && f.parentId === brand.id)).toBe(true),
    )
  })

  // The API's `?folder=` has no filter at all when it is left off, and only
  // the literal `root` narrows to the unfoldered files (see `AssetFilters` in
  // `api/hooks/assets.ts`). "All files" is this page's own promise — the copy
  // under the heading says so — so the top of the breadcrumb must not send
  // `root` on its own: doing that would hide a file the moment it was filed
  // into a folder, from the one view whose name claims otherwise.
  it('shows a file even after it is filed into a folder, while "All files" is showing', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(within(list).getByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'note.pdf' })).toBeInTheDocument()
  })

  it('narrows the file list to what is directly inside the folder being viewed', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(await within(list).findByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: 'note.pdf' })).not.toBeInTheDocument()
  })

  /**
   * A queued upload lands where it was dropped, not where the person has since
   * navigated to (`UploadRow.folderId`). Nothing pinned that rule: mutating
   * `send()` to read the *current* `folderId` left all 103 `test/media` tests
   * green.
   *
   * Pinned through Retry because that is the one path that sends an
   * already-enqueued row from a later render. The scheduler's other callers
   * re-enter through `pump()` captured in the `.then` of the request that
   * freed the slot — the closure of the render the row was queued in — so a
   * send-time read would still see the old folder there and pass by accident.
   * Retry is handed to the panel fresh on every render, so it is the one call
   * that genuinely arrives with the new folder in scope.
   */
  it('uploads a retried row into the folder it was dropped into, not the one now open', async () => {
    const seen: (string | null)[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('folder') as string | null)
        // The first try fails in a way `refusal()` calls retryable; the second
        // is the one this test is about.
        return seen.length === 1
          ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
          : HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))
    await uploadThrough(new File([fx.pngBytes], 'late.png', { type: 'image/png' }))
    const retry = await screen.findByRole('button', { name: 'Retry late.png' })

    // Away from Brand, and only then the second attempt.
    await userEvent.click(screen.getByRole('button', { name: 'All files' }))
    await userEvent.click(retry)

    const brand = folderNamed('Brand')
    await waitFor(() => expect(seen).toEqual([brand.id, brand.id]))
  })

  // Spec §8: a project that has never made a folder gets the page it had
  // before folders existed — no "Folder path" landmark for a screen reader to
  // find, and no crumb saying "All files" about the only view there is.
  it('shows no breadcrumb at all while the project has no folders', async () => {
    state.folders = []
    await renderRoute('/p/acme/media')
    // The listing is what says the page has finished arriving; the folders
    // query went out with it.
    await screen.findByRole('list', { name: 'Files' })
    expect(screen.queryByRole('navigation', { name: 'Folder path' })).toBeNull()
  })

  // The other half, so the test above cannot be passing because the breadcrumb
  // never renders at all: the condition is on the project's folders, not on the
  // current position, which is what makes the crumb a way back rather than
  // something that only appears once you are already lost.
  it('shows the breadcrumb on a project that has folders, even at "All files"', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('treeitem', { name: 'Brand' })
    const path = screen.getByRole('navigation', { name: 'Folder path' })
    expect(within(path).getByText('All files')).toHaveAttribute('aria-current', 'page')
  })

  // Spec §8: an empty folder gets its own sentence, and the upload offered.
  // "No files yet" here would be a statement about the whole project, which
  // holds two files elsewhere — and the branch that says it also took the
  // search box, the Type, the layout and the Upload off the screen on the way
  // in, so the upload the spec asks to be offered was the thing that vanished.
  it('says the folder is empty rather than the project, and keeps the controls', async () => {
    chain(['Empty'])
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Empty' }))

    expect(await screen.findByText('Nothing in this folder')).toBeInTheDocument()
    expect(screen.queryByText('No files yet')).toBeNull()

    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search by name' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Type' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Layout' })).toBeInTheDocument()

    // And the way out still lists what the project does have.
    await userEvent.click(screen.getByRole('button', { name: 'All files' }))
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(within(list).getByRole('button', { name: 'dot.png' })).toBeInTheDocument()
  })

  // The half `asset-picker.test.tsx` pairs with: the affordance is gated off
  // in the picker, and the Media page — the screen a folder is actually
  // managed from — is where it stays. Without this, "no delete in the picker"
  // would also pass against a tile that had lost the affordance everywhere.
  it('offers a delete affordance on the folder tiles of the Media page', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Brand' }))
    expect(await screen.findByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })

  // Task 8, spec §8: a refused delete says what is inside rather than a bare
  // "not empty" — the counts are already in the envelope (`contains`), and
  // "empty it first" means nothing until you know what to empty. `1 file`
  // rather than an exclusion-only assertion, so this cannot be passing
  // because the sentence is generic and happens to contain a digit.
  it('says what is inside when a folder will not delete', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Brand' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 file/)
  })
})
