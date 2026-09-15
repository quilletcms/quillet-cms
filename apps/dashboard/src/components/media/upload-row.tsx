import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatBytes } from '@/lib/format-bytes'
import { TILE_THUMB, TypeGlyph } from './asset-tile'
import { useFilePreview } from './use-file-preview'

/** The API's own cap, the number `asset-details-form.tsx` already states. */
const MAX_ALT = 500

export interface UploadRowProps {
  file: File
  /** The name as §3.1 will leave it — never the raw one, never empty. */
  name: string
  /** Why this file cannot go up, or `null`. */
  refusal: string | null
  alt: string
  onAlt: (next: string) => void
  onRemove: () => void
}

/**
 * One file waiting to be uploaded: what it looks like, what it is called, how
 * big it is, and what to say about it.
 *
 * Both controls are named by their file. Ten rows mean ten alt boxes and ten
 * Remove buttons, and a list of identically named controls is a list nobody
 * can navigate by name — the same trade `upload-panel.tsx` already makes.
 *
 * A refused row keeps its preview and its name and loses its alt box: there is
 * nothing to describe, because nothing is going anywhere. The sentence is
 * `role="alert"` so it is heard once, where the file is.
 */
export function UploadRow({ file, name, refusal, alt, onAlt, onRemove }: UploadRowProps) {
  const preview = useFilePreview(file)
  const altId = useId()

  return (
    <li className="flex items-start gap-3 border-b p-3 last:border-b-0">
      <div className="w-20 shrink-0">
        <div className={TILE_THUMB}>
          {preview === null ? (
            <TypeGlyph mime={file.type} name={file.name} />
          ) : (
            // Decorative: the row is already named by the file's name, and
            // reading the picture as well would announce the file twice.
            <img src={preview} alt="" role="presentation" className="size-full object-contain" />
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={name}>
            {name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatBytes(file.size)}
          </span>
        </div>
        {refusal === null ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={altId} className="text-xs font-medium text-muted-foreground">
              {`Alt text for ${name}`}
            </label>
            <Input
              id={altId}
              value={alt}
              maxLength={MAX_ALT}
              onChange={(event) => onAlt(event.target.value)}
            />
          </div>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            {refusal}
          </p>
        )}
      </div>
      <Button size="sm" variant="ghost" aria-label={`Remove ${name}`} onClick={onRemove}>
        Remove
      </Button>
    </li>
  )
}
