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
 * The widgets whose value is a file in storage.
 *
 * Three, the same three the API's own `FILE_WIDGETS` has: `image` and `file`
 * arrived with file storage (§8.2) and `video` with the component builder
 * (that design's §8.1). One name for the set, so the picker, the field, the
 * upload queue and `simple-schema` cannot each know a different number of
 * them — which is exactly how a `video` property came to disable a whole form.
 */
export const FILE_WIDGETS = ['image', 'video', 'file'] as const

export type FileWidget = (typeof FILE_WIDGETS)[number]

/** The family a widget pins on its own, for the two that pin one. */
export const WIDGET_FAMILY: Record<FileWidget, string | undefined> = {
  image: 'image/',
  video: 'video/',
  file: undefined,
}

/** What the dialog and the field call a file of this widget's family. */
export const WIDGET_NOUN: Record<FileWidget, string> = {
  image: 'an image',
  video: 'a video',
  file: 'a file',
}

/**
 * The sentence under the picker's search box (spec §9.4): what the dialog is
 * showing, because the schema — not the person — decided the filter.
 */
export function describeAccept(
  widget: FileWidget,
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string {
  const what =
    accept === undefined || accept.length === 0
      ? widget === 'image'
        ? 'image files'
        : widget === 'video'
          ? 'video files'
          : 'every file in this project'
      : `${listWords(accept.map(typeWord))} files`
  const cap = maxBytes === undefined ? '' : ` up to ${formatBytes(maxBytes)}`
  return `Showing ${what}${cap}.`
}
