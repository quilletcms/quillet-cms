export const MAX_NAME_LENGTH = 200
export const MAX_ALT_LENGTH = 500

/**
 * The extension a type is written with here.
 *
 * One spelling per type — `.jpg` and never `.jpeg` — because this is what a
 * name falls back to when the client sent none, and two spellings would make
 * two different names for the same upload. A type with no entry gets no
 * extension at all rather than a guess.
 */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'font/woff2': '.woff2',
}

export const extensionFor = (mime: string): string => EXTENSIONS[mime] ?? ''

/**
 * A display name a header and a filesystem can both hold (§3.1, §10): NFC, no
 * path, no control characters, one space between words, at most 200
 * characters, and `upload<ext>` when nothing is left.
 */
export function normaliseAssetName(raw: string | undefined, mime: string): string {
  const base = (raw ?? '').normalize('NFC').split(/[/\\]/).pop() ?? ''
  const cleaned = Array.from(
    base
      .replace(/\p{Cc}/gu, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, MAX_NAME_LENGTH)
    .join('')
    .trim()
  return cleaned === '' ? `upload${extensionFor(mime)}` : cleaned
}
