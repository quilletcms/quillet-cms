import { formatBytes } from '@/lib/format-bytes'
import { WIDGET_FAMILY, WIDGET_NOUN, type FileWidget } from '@/lib/mime'

/**
 * What a row is called when its file is not.
 *
 * A file can reach a drop target with nothing usable for a name — empty, or
 * whitespace and control characters that §3.1 cleans away to nothing — and the
 * API is what names it on the way in (`upload.jpg`). That name does not exist
 * yet while the row is waiting, and a blank row label is a row a screen reader
 * cannot announce and a Dismiss button cannot be told apart by, so the panel
 * says this until the grid says the real one.
 */
export const UNNAMED = 'Unnamed file'

/**
 * What the panel calls a file: its own name as §3.1 will leave it.
 *
 * The cleaning half of the API's normalisation and no more — the panel is
 * showing a name, not minting one, so the extension a nameless upload ends up
 * with stays the API's business. What it buys is that a row never shows
 * characters the stored name will not have, and never shows nothing at all.
 */
export function rowName(file: File): string {
  return (
    file.name
      .replace(/\p{Cc}/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || UNNAMED
  )
}

/** What a file over the cap is refused with, before any request (spec §9.2). */
export function overCapMessage(maxBytes: number): string {
  return `Files may be at most ${formatBytes(maxBytes)}.`
}

/** Whether a declared type answers one entry of an `accept` list: `image/*` or `image/png`. */
function matches(type: string, pattern: string): boolean {
  return pattern.endsWith('/*') ? type.startsWith(pattern.slice(0, -1)) : type === pattern
}

/**
 * What the field itself would refuse, in the API's own sentences (§8.3).
 *
 * The picker checks this before a byte goes up, so nobody uploads a file into
 * a project only to be told by the next save that the field cannot hold it —
 * and the wording is the server's, so the two answers never read as two
 * different problems.
 *
 * The file's declared type is a courtesy: a browser guesses it from the
 * extension, and the server's sniff is what actually decides. An unnamed type
 * is therefore let through rather than refused on a guess nobody made.
 */
function fieldRefusal(
  file: File,
  name: string,
  widget: FileWidget | undefined,
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string | null {
  const declared = file.type
  const pinned = accept !== undefined && accept.length > 0
  if (declared !== '') {
    if (pinned && !accept.some((type) => matches(declared, type))) {
      return `"${name}" is not one of: ${accept.join(', ')}.`
    }
    if (!pinned && widget !== undefined) {
      // The family the widget pins, where it pins one: `image` and `video`
      // both do, and the API words those two refusals from one rule (§8.3),
      // so this words them from one too.
      const family = WIDGET_FAMILY[widget]
      if (family !== undefined && !declared.startsWith(family)) {
        return `"${name}" is not ${WIDGET_NOUN[widget]}.`
      }
    }
  }
  if (maxBytes !== undefined && file.size > maxBytes) {
    return `"${name}" is ${formatBytes(file.size)}; this field allows at most ${formatBytes(maxBytes)}.`
  }
  return null
}

/** What a check has to know to refuse a file, and every part of it optional. */
export interface CheckOptions {
  /** The deployment's cap, from `useAssetMaxBytes`. Undefined until the project loads. */
  cap?: number
  /** The field's own type list (§8.2), where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound (§8.2), which is never the deployment's cap. */
  maxBytes?: number
  /** Which widget is asking, for the sentence when a type is refused with no `accept`. */
  widget?: FileWidget
}

/**
 * Why this file cannot go up, in the API's own words — or `null`.
 *
 * The deployment's cap comes first: it is the one refusal that is true of the
 * whole project, so a file over it is over it whichever field asked. The
 * field's own rules follow.
 */
export function refuseUpload(file: File, name: string, options: CheckOptions): string | null {
  const { cap, accept, maxBytes, widget } = options
  if (cap !== undefined && file.size > cap) return overCapMessage(cap)
  return fieldRefusal(file, name, widget, accept, maxBytes)
}
