import { MAX_NAME_LENGTH } from '../asset-name'

/**
 * How deep folders nest. A root-level folder is depth 1.
 *
 * Bounded for the reason this codebase bounds its other recursions —
 * `MAX_REF_DEPTH` is 5, a publish follows two referrer hops and no further.
 * An unbounded tree makes every breadcrumb, move and emptiness check
 * unbounded with it.
 */
export const MAX_FOLDER_DEPTH = 5

export const NAME_REQUIRED = 'Enter a name.'
export const NAME_HAS_SLASH = 'A folder name cannot contain a slash.'
export const nameTooLong = (max: number): string => `Use at most ${max} characters.`

/**
 * Everything Unicode calls a control character.
 *
 * `\p{Cc}` rather than a hand-written range: the category is the definition,
 * and a range copied by hand is one that eventually disagrees with it.
 */
const CONTROL = /\p{Cc}/gu

/**
 * A folder's name as it is stored, or `null` when nothing usable survives.
 *
 * `null` rather than a thrown error, so the caller decides which sentence the
 * failure earns — the service turns it into a field message, and a test can
 * ask the question without a try/catch.
 *
 * A slash refuses rather than strips, which is the one place this differs from
 * `normaliseAssetName`: that one takes the basename over a slash because an
 * upload's filename legitimately carries a path, while a folder name carrying
 * one is somebody expecting a tree this model does not build.
 */
export function normaliseFolderName(raw: string): string | null {
  if (typeof raw !== 'string') return null
  if (raw.includes('/') || raw.includes('\\')) return null
  const cleaned = raw.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim()
  if (cleaned === '') return null
  if (cleaned.length > MAX_NAME_LENGTH) return null
  return cleaned
}
