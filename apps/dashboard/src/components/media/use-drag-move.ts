import { useRef, useState, type DragEvent } from 'react'

export const ASSET_TYPE = 'application/x-quillet-asset'
export const FOLDER_TYPE = 'application/x-quillet-folder'

export interface DragPayload {
  kind: 'asset' | 'folder'
  id: string
}

/**
 * The drag this document started, or `null`.
 *
 * `dataTransfer.getData` answers `''` anywhere but a `drop` handler — by
 * design, so a page cannot read what is merely passing over it — while
 * `types` stays readable throughout. That gives a target the drag's *kind* on
 * `dragover` but never its *id*, and "this folder cannot go inside itself"
 * needs the id to decide how the target should look before anybody lets go.
 *
 * Every same-document drag passes through `useDragSource` below, so this is
 * always populated for exactly the drags whose id we want. The `drop` handler
 * still re-reads `dataTransfer` and trusts that: this is for appearances.
 */
let dragging: DragPayload | null = null

export function draggingNow(): DragPayload | null {
  return dragging
}

/**
 * What an element spreads to be picked up, plus whether it is the thing being
 * dragged right now (spec §6.5: `opacity-50` on the drag source).
 *
 * A hook rather than a plain function, because "is this the element being
 * dragged" is state a component has to render from — `dragging` above is a
 * module-level variable precisely so a *target* can read it without a
 * re-render, but a *source* fading itself needs the opposite: a render each
 * time the answer changes. `onDragStart`/`onDragEnd` still own the module
 * variable exactly as before; this only adds the local state a caller's
 * `className` can key off.
 */
export function useDragSource(payload: DragPayload) {
  const [active, setActive] = useState(false)
  return {
    /** True from `dragstart` on this element until its `dragend`. */
    active,
    props: {
      draggable: true as const,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        dragging = payload
        setActive(true)
        const type = payload.kind === 'asset' ? ASSET_TYPE : FOLDER_TYPE
        // Safari refuses to start a drag that sets nothing, and the type is
        // what every target reads to tell our drags from an OS file drop.
        event.dataTransfer.setData(type, payload.id)
        event.dataTransfer.effectAllowed = 'move'
      },
      onDragEnd: () => {
        dragging = null
        setActive(false)
      },
    },
  }
}

/** Whether a drag carries files from outside the page. */
const carriesFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files')

/** The payload a drop actually carried, read the one moment it can be. */
function readPayload(event: DragEvent): DragPayload | null {
  const asset = event.dataTransfer?.getData(ASSET_TYPE)
  if (asset) return { kind: 'asset', id: asset }
  const folder = event.dataTransfer?.getData(FOLDER_TYPE)
  if (folder) return { kind: 'folder', id: folder }
  return null
}

export interface DropTargetOptions {
  /** Whether this target takes the drag now in progress. */
  accepts: (payload: DragPayload) => boolean
  /** Something from this page landed here. */
  onMove: (payload: DragPayload) => void
  /** Files from outside landed here. Absent means this target ignores them. */
  onFiles?: (files: File[]) => void
}

/**
 * An element that things can be dropped onto (spec §6).
 *
 * Every handler stops propagation. These targets sit inside the page's own
 * `DropZone`, and without it a file dropped on the Logos tile would open the
 * dialog twice — once for the tile, once for the page behind it — and the
 * page's overlay would stay up over the tile that is trying to highlight
 * itself. Stopping `dragenter` and `dragleave` in the same breath keeps the
 * page's depth counter balanced: crossing into a tile reads as leaving the
 * page, and crossing out reads as entering it again.
 *
 * `over` is a counter rather than a flag for the reason `drop-zone.tsx` gives:
 * `dragleave` fires on every child the pointer crosses.
 */
export function useDropTarget({ accepts, onMove, onFiles }: DropTargetOptions) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  /** Whether this target would take what is being dragged right now. */
  const welcome = (event: DragEvent) => {
    if (carriesFiles(event)) return onFiles !== undefined
    const payload = draggingNow()
    return payload !== null && accepts(payload)
  }

  const leave = () => {
    depth.current = 0
    setOver(false)
  }

  return {
    over,
    props: {
      onDragEnter: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        depth.current += 1
        setOver(true)
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        // Without this the drop never fires and the browser opens the file.
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        event.preventDefault()
        leave()
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length > 0) {
          onFiles?.(files)
          return
        }
        const payload = readPayload(event)
        if (payload !== null) onMove(payload)
      },
    },
  }
}

/** What a target looks like while something it takes is over it. */
export const DROP_OVER = 'border-primary bg-primary/5'
