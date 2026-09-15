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

/** Either a usable name, or which of the three rules refused it. */
type FolderNameCheck = { ok: true; name: string } | { ok: false; problem: string }

/**
 * The one place a raw name is cleaned and judged. Both public functions below
 * are thin views onto this, so the cleaning logic — and the order the three
 * rules are checked in — exists exactly once.
 *
 * A slash refuses rather than strips, which is the one place this differs from
 * `normaliseAssetName`: that one takes the basename over a slash because an
 * upload's filename legitimately carries a path, while a folder name carrying
 * one is somebody expecting a tree this model does not build.
 */
function checkFolderName(raw: string): FolderNameCheck {
  if (typeof raw !== 'string') return { ok: false, problem: NAME_REQUIRED }
  if (raw.includes('/') || raw.includes('\\')) return { ok: false, problem: NAME_HAS_SLASH }
  const cleaned = raw.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim()
  if (cleaned === '') return { ok: false, problem: NAME_REQUIRED }
  if (cleaned.length > MAX_NAME_LENGTH) {
    return { ok: false, problem: nameTooLong(MAX_NAME_LENGTH) }
  }
  return { ok: true, name: cleaned }
}

/**
 * A folder's name as it is stored, or `null` when nothing usable survives.
 *
 * `null` rather than a thrown error, so the caller decides which sentence the
 * failure earns — the service turns it into a field message, and a test can
 * ask the question without a try/catch.
 */
export function normaliseFolderName(raw: string): string | null {
  const checked = checkFolderName(raw)
  return checked.ok ? checked.name : null
}

/**
 * Why a raw name was refused: a slash, nothing usable left over, or a length
 * past the bound — checked in that order, so a slash is never reported as
 * anything else, and a name that cleans away to nothing is "Enter a name."
 * even when the raw string was also far past the length bound. For a name
 * that is both blank and overlong, "Enter a name." is the more useful of the
 * two sentences: it names the thing the caller has to do something about.
 */
export function folderNameProblem(raw: string): string {
  const checked = checkFolderName(raw)
  return checked.ok ? NAME_REQUIRED : checked.problem
}
