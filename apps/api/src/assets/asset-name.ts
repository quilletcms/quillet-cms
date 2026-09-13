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
 * characters — or `null` when nothing of it survived.
 *
 * Separate from the fallback because the two callers want opposite things: an
 * upload has no name to ask for and takes `upload<ext>`, while a rename came
 * from somebody typing, and the only honest answer to a name that normalises
 * away is to refuse it. Asking the *raw* input whether it was empty is not the
 * same question — `a/` is not empty and normalises to nothing.
 */
export function normalisedNameOrNull(raw: string | undefined): string | null {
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
  return cleaned === '' ? null : cleaned
}

/** The same, with `upload<ext>` for an upload whose filename said nothing. */
export function normaliseAssetName(raw: string | undefined, mime: string): string {
  return normalisedNameOrNull(raw) ?? `upload${extensionFor(mime)}`
}

/**
 * The name the bytes are *delivered* under (§6.1).
 *
 * The upload's own filename, which never changes, and `name` only for a row
 * written before that was recorded. Never `name` otherwise: the bytes URL is
 * `immutable` for a year and its `ETag` is the sha256 of the bytes, so a
 * mutable field inside that answer is one no cache and no revalidation can
 * ever correct.
 */
export const deliveredFilename = (asset: { filename?: string | null; name: string }): string =>
  asset.filename ?? asset.name
