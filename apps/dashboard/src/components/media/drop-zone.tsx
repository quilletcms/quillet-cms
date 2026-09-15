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
 * Whether a drag carries files from outside the browser, rather than text, a
 * link, or one of the library's own tiles.
 *
 * `Files` is the browser's own entry and nothing but an OS drag has it: a tile
 * picked up by `use-drag-move.ts` carries `application/x-quillet-asset` or
 * `application/x-quillet-folder` and nothing else. Those drags are moves
 * within the library and have nothing to say to this component.
 */
function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Its children as a drop target for files from outside the browser.
 *
 * One consumer: the upload dialog's body. The Media page and the picker each
 * had one of these and no longer do — dropping a file on a listing started an
 * upload nobody had asked for, so starting one is now a deliberate act and
 * this is the only surface that takes a dropped file.
 *
 * A counter rather than a flag, because `dragleave` fires on every child the
 * pointer crosses and a flag would flicker the overlay off over every row.
 *
 * The overlay is `aria-hidden`: it is a hint for a gesture only a pointer can
 * make, and the Add files button beside it is what serves everybody else.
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
          Drop files here
        </div>
      ) : null}
    </div>
  )
}
