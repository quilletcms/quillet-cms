import { formatBytes } from './format-bytes'

/** The five families the Media page filters by, and "all". */
export type TypeFilter = 'all' | 'image' | 'document' | 'video' | 'audio' | 'font'

/**
 * The Type select's options (spec §9.1), in the order they are offered. `mime`
 * is what goes on the wire as the listing's `mime=` — a family, so the API's
 * own filter does the work and a page never has to be filtered twice.
 */
export const TYPE_FILTERS: readonly {
  value: TypeFilter
  label: string
  mime: string | undefined
}[] = [
  { value: 'all', label: 'All types', mime: undefined },
  { value: 'image', label: 'Images', mime: 'image/*' },
  { value: 'document', label: 'Documents', mime: 'application/*' },
  { value: 'video', label: 'Video', mime: 'video/*' },
  { value: 'audio', label: 'Audio', mime: 'audio/*' },
  { value: 'font', label: 'Fonts', mime: 'font/*' },
]

/** Which family a type belongs to; `all` for one the page has no bucket for. */
export function familyOf(mime: string): TypeFilter {
  const top = mime.split('/')[0]
  if (top === 'image' || top === 'video' || top === 'audio' || top === 'font') return top
  return top === 'application' ? 'document' : 'all'
}

/**
 * What to print on a tile that has no picture: the file's extension, or the
 * mime subtype where the name has none. Upper-case because it is a label, not
 * a word — `PDF`, not `pdf`.
 */
export function extensionOf(asset: { name: string; mime: string }): string {
  const dot = asset.name.lastIndexOf('.')
  if (dot > 0 && dot < asset.name.length - 1) return asset.name.slice(dot + 1).toUpperCase()
  return subtypeWord(asset.mime).toUpperCase()
}

/** `image/svg+xml` → `svg`, `application/pdf` → `pdf`, `font/woff2` → `woff2`. */
function subtypeWord(mime: string): string {
  const subtype = mime.split('/')[1] ?? mime
  return subtype
    .replace(/\+.*$/, '')
    .replace(/^x-/, '')
    .replace(/^vnd\./, '')
}

/** The plain-words name of a type or a family, for a sentence. */
function typeWord(type: string): string {
  if (type.endsWith('/*')) {
    const family = familyOf(type)
    return family === 'all' ? type.slice(0, -2) : family
  }
  return subtypeWord(type).toUpperCase()
}

/** `a`, `a and b`, `a, b and c`. */
function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

/**
 * The sentence under the picker's search box (spec §9.4): what the dialog is
 * showing, because the schema — not the person — decided the filter.
 */
export function describeAccept(
  widget: 'image' | 'file',
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string {
  const what =
    accept === undefined || accept.length === 0
      ? widget === 'image'
        ? 'image files'
        : 'every file in this project'
      : `${listWords(accept.map(typeWord))} files`
  const cap = maxBytes === undefined ? '' : ` up to ${formatBytes(maxBytes)}`
  return `Showing ${what}${cap}.`
}
