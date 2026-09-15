import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { cn } from 'cn'

interface DropZoneProps {
  onFiles: (files: File[]) => void
  children: ReactNode
  className?: string
  /** On the element that takes the events, so a test drags what a person does. */
  'data-testid'?: string
}

/**
 * Whether a drag carries files from outside the page, rather than text, a
 * link, or one of this page's own tiles.
 *
 * `Files` is the browser's own entry and nothing but an OS drag has it: a tile
 * picked up by `use-drag-move.ts` carries `application/x-quillet-asset` or
 * `application/x-quillet-folder` and nothing else, so dragging a file across
 * the page never raises this overlay.
 */
function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Its children as a drop target (spec §9.1): the whole page, or the whole
 * picker. A counter rather than a flag, because `dragleave` fires on every
 * child the pointer crosses and a flag would flicker the overlay off over
 * every tile.
 *
 * Purely additive: nothing here is the only way to upload, so the overlay
 * is `aria-hidden` and a keyboard user is served by the button beside it.
 */
export function DropZone({ onFiles, children, className, 'data-testid': testId }: DropZoneProps) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  return (
    <div
      data-testid={testId}
      className={cn('relative', className)}
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return
        depth.current += 1
        setOver(true)
      }}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return
        // Without this the browser opens the file instead of dropping it.
        event.preventDefault()
      }}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setOver(false)
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length > 0) onFiles(files)
      }}
    >
      {children}
      {over ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-ring bg-background/85 text-lg font-medium"
        >
          Drop files to upload
        </div>
      ) : null}
    </div>
  )
}
