import { useCallback, useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useUpdateAsset } from '@/api/hooks/assets'
import { useUpdateFolder, type FolderView } from '@/api/hooks/folders'
import { moveRefusal } from './folder-rules'
import type { DragPayload } from './use-drag-move'

/**
 * Filing something by dragging it (spec §6.4, §7) — the page's own alert
 * (`MoveAlert`) reports what this hook's `refusal` holds.
 *
 * The "Move to…" menu item does *not* reach this code: `MoveFolderDialog`
 * holds its own `useUpdateFolder` and reports through its own `Banner`,
 * because spec §7.4 wants the refusal sentence inside the dialog rather than
 * on the page behind it. The two surfaces read alike because both format
 * their message with the same `errorMessage` and refuse the same client-side
 * cases through the same `folder-rules` — not because they share one mutation
 * path. The paths genuinely differ: this hook returns early, doing nothing,
 * when a folder is dropped on the parent it is already in; `MoveFolderDialog`
 * has no such shortcut and sends the no-op PATCH anyway.
 *
 * Nothing is optimistic. Both mutations invalidate their query and the grid
 * redraws from the server's answer: a move is one small request, and a tile
 * that springs back is worse than a tile that waits a beat.
 *
 * `assetFolderId` is how the caller answers "where is this file now?", so a
 * file dropped on the folder it already lives in costs no request. Optional,
 * because a caller that cannot answer is only giving up an optimisation: the
 * API takes a patch that changes nothing perfectly happily.
 */
export function useMoveInto(
  slug: string,
  folders: FolderView[],
  assetFolderId?: (id: string) => string | null | undefined,
) {
  const patchAsset = useUpdateAsset(slug)
  const patchFolder = useUpdateFolder(slug)
  const [refusal, setRefusal] = useState<string | null>(null)
  const clearRefusal = useCallback(() => setRefusal(null), [])

  /**
   * Whether this drop is one the client already knows is legal.
   *
   * What a target asks before lighting up. A cycle and an over-deep move are
   * *prevented* rather than reported (spec §7.1, §7.2): a target that cannot
   * take a folder never offers to, so nobody ever lets go over one and nobody
   * is ever told off for trying. An asset goes anywhere — including the folder
   * it is already in, where the drop is simply nothing to do.
   */
  const canMoveInto = useCallback(
    (payload: DragPayload, into: string | null) => {
      if (payload.kind === 'asset') return true
      const moved = folders.find((folder) => folder.id === payload.id)
      return moved !== undefined && moveRefusal(moved, into, folders) === null
    },
    [folders],
  )

  const moveInto = useCallback(
    (payload: DragPayload, into: string | null) => {
      setRefusal(null)
      if (payload.kind === 'asset') {
        const already = assetFolderId?.(payload.id)
        if (already !== undefined && already === into) return
        patchAsset.mutate(
          { id: payload.id, body: { folderId: into } },
          { onError: (error) => setRefusal(errorMessage(error)) },
        )
        return
      }
      const moved = folders.find((folder) => folder.id === payload.id)
      if (moved === undefined) return
      // Nothing to do, rather than a refusal: the thing is already there.
      if (moved.parentId === into) return
      patchFolder.mutate(
        { id: payload.id, body: { parentId: into } },
        { onError: (error) => setRefusal(errorMessage(error)) },
      )
    },
    [assetFolderId, folders, patchAsset, patchFolder],
  )

  return { moveInto, canMoveInto, refusal, clearRefusal }
}
