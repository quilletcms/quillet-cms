/**
 * The one place a content key is decided to be legal.
 *
 * A key is not just a database field: it becomes a path in the CLI's working
 * copy, a segment of a delivery URL, and part of a cache key. Anything that
 * escapes its folder in *any* of those — `..`, an empty segment, a backslash,
 * a percent-escape — is a security problem rather than a cosmetic one, so the
 * grammar here is an allow-list and every route parses through it.
 */

/**
 * A single path segment: lowercase alphanumerics, dots, dashes and
 * underscores, and it must *start* with an alphanumeric.
 *
 * The leading-character rule is what rejects `.`, `..`, `.hidden` and
 * `_private` without a special case for any of them — traversal cannot be
 * spelled at all, rather than being filtered out after the fact.
 */
const SEGMENT = /^[a-z0-9][a-z0-9._-]*$/

/** The reserved final segment that holds a folder's own settings. */
export const INDEX_SEGMENT = '_index'

/**
 * The reserved top-level folder that holds an environment's schema documents.
 *
 * Named here rather than beside the schema code because it is a hole in the
 * grammar above — `SEGMENT` exists to make a leading underscore unspellable,
 * and the two segments that carry one are both reserved by this file.
 */
export const SCHEMAS_SEGMENT = '_schemas'

/**
 * The reserved top-level folder that holds an environment's singletons.
 *
 * The third hole in `SEGMENT`, and named here for the reason the second one
 * is: the grammar exists to make a leading underscore unspellable, and every
 * segment that carries one is reserved by this file. Unlike `_schemas/`, the
 * folder is **served by delivery** — `GET /d/v1/…/content/_singletons/settings`
 * is how a site reads its settings (§6.6) — so all this file does is let the
 * key exist.
 */
export const SINGLETONS_SEGMENT = '_singletons'

/**
 * The reserved top-level folder that holds an environment's data lakes: json
 * documents mapping field names to the copies a site reads together.
 *
 * The fourth hole in `SEGMENT`, reserved here for the reason the other three
 * are. Like `_singletons/` it is a real folder a site reads from; what a lake
 * may hold is `lake-rules`' business, and all this file does is let the key
 * exist.
 */
export const LAKES_SEGMENT = '_lakes'

/**
 * The reserved root folders, each with what a key that *is* the bare folder is
 * told. A table rather than a chain of ternaries, so a fourth folder is one
 * row; a `Map` rather than an object literal, because `in` on an object would
 * also find `constructor` and `toString` — both segments the grammar accepts.
 */
const RESERVED_ROOT_REFUSALS: ReadonlyMap<string, string> = new Map([
  [SCHEMAS_SEGMENT, '"_schemas" is a folder; a schema lives at _schemas/<name>.'],
  [SINGLETONS_SEGMENT, '"_singletons" is a folder; a singleton lives at _singletons/<name>.'],
  [LAKES_SEGMENT, '"_lakes" is a folder; a data lake lives at _lakes/<name>.'],
])

/**
 * Every key sorts before this, and no key sorts after it: `SEGMENT` restricts
 * keys to lowercase ASCII, so one character above the whole range closes a
 * prefix scan without a regular expression. Here rather than beside either
 * caller because it is a fact about the grammar above, and a second copy would
 * outlive the day somebody widened it.
 */
export const ABOVE_EVERY_KEY = '\uffff'

/**
 * A folder's settings document, at any depth. `parseKey` allows `_index` only
 * as a final segment, so this matches exactly the folder metadata rows.
 *
 * Here rather than beside either query for the reason `ABOVE_EVERY_KEY` is: it
 * is a fact about the grammar above, and the two copies that existed disagreed
 * about nothing only because nobody had touched either of them yet.
 */
export const INDEX_KEY = new RegExp(`(^|/)${INDEX_SEGMENT}$`)

/**
 * `key@locale`, which is what makes a document unique inside an environment.
 *
 * One home, for the reason the two constants above have one: it is the key of
 * every `Map` and `Set` this codebase uses to line documents up against each
 * other — a publish batch against the rows it read, a push against its own
 * entries, `headsOf`'s answer against the entries that asked. Those maps cross
 * module boundaries, and nothing in the type system says two spellings of the
 * format agree; a drift would not crash, it would miss, and a miss reads as
 * "no such document".
 */
export function identityOf(key: string, locale: string): string {
  return `${key}@${locale}`
}

/**
 * The longest key we will store. Keys become file paths in the CLI's working
 * copy, and most filesystems stop somewhere near 1024 bytes for a full path —
 * half of that leaves room for the checkout root and a locale suffix.
 */
export const MAX_KEY_LENGTH = 512

/**
 * The deepest a key may nest. `effectiveSettings` reads one `_index` per
 * ancestor, so depth is also the size of that query; 16 is far past any real
 * content tree and keeps the fan-out bounded.
 */
export const MAX_KEY_DEPTH = 16

/**
 * A key the grammar rejects. Carries a message written for a person, because
 * every caller turns it into a 422 with this text under the `key` field.
 */
export class InvalidKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidKeyError'
  }
}

/** A key broken into the parts every caller needs. */
export type ParsedKey = {
  /**
   * The key itself, having been accepted. Carried on the result so a caller
   * that parsed cannot then store the raw string it was handed — the two are
   * equal today, and a normalising rule added here would silently make them
   * differ everywhere else.
   */
  key: string
  /** The `/`-separated segments, in order. Never empty. */
  segments: string[]
  /** The containing folder, slash-terminated — `''` for a top-level key. */
  folder: string
  /** The final segment. */
  name: string
  /** Whether this key is a folder's settings document. */
  isIndex: boolean
}

/**
 * Validates `raw` and splits it up, or throws `InvalidKeyError`.
 *
 * Throwing rather than returning a result type because there is exactly one
 * thing every caller does with an invalid key — reject the request with the
 * message on the `key` field — and an ignored return value would be a way to
 * let a traversal through.
 */
export function parseKey(raw: string): ParsedKey {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new InvalidKeyError('A key is required.')
  }
  if (raw.startsWith('/') || raw.endsWith('/')) {
    throw new InvalidKeyError('A key must not start or end with a slash.')
  }
  if (raw.length > MAX_KEY_LENGTH) {
    throw new InvalidKeyError(`A key must be at most ${MAX_KEY_LENGTH} characters.`)
  }

  const segments = raw.split('/')
  if (segments.length > MAX_KEY_DEPTH) {
    throw new InvalidKeyError(`A key must be at most ${MAX_KEY_DEPTH} folders deep.`)
  }

  segments.forEach((seg, i) => {
    const last = i === segments.length - 1
    if (seg === INDEX_SEGMENT) {
      if (!last) {
        throw new InvalidKeyError('"_index" is reserved for folder metadata.')
      }
      return
    }
    // Only at the root, and only as a folder: each of these is one place in an
    // environment rather than a name anything may take, and a document *called*
    // `_schemas` would be a schema folder nothing could ever be stored in.
    const refusal = i === 0 ? RESERVED_ROOT_REFUSALS.get(seg) : undefined
    if (refusal !== undefined) {
      if (last) throw new InvalidKeyError(refusal)
      return
    }
    if (!SEGMENT.test(seg)) {
      throw new InvalidKeyError(
        `"${seg}" is not a valid path segment. Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.`,
      )
    }
  })

  const name = segments[segments.length - 1]
  return {
    key: segments.join('/'),
    segments,
    folder: segments
      .slice(0, -1)
      .map((s) => s + '/')
      .join(''),
    name,
    isIndex: name === INDEX_SEGMENT,
  }
}

/**
 * The folder an `_index` key configures, or `null` for any other key.
 *
 * Slash-terminated, and `''` for the project root's own settings — the same
 * shape `ParsedKey.folder` has, so a caller holding either can say the same
 * thing. Here rather than at the two call sites because a write and a push both
 * announce a settings change and must not disagree about which keys are one.
 */
export function indexFolderOf(key: string): string | null {
  if (key === INDEX_SEGMENT) return ''
  const suffix = `/${INDEX_SEGMENT}`
  return key.endsWith(suffix) ? key.slice(0, -INDEX_SEGMENT.length) : null
}

/**
 * Whether `raw` is a key `parseKey` would accept. For the places that only need
 * the answer — a filter that skips unusable rows, a CLI pre-check — and must
 * not be written as a try/catch at every call site.
 */
export function isValidKey(raw: string): boolean {
  try {
    parseKey(raw)
    return true
  } catch {
    return false
  }
}

/**
 * Every folder `key` inherits settings from, outermost first, each
 * slash-terminated. `'docs/guides/intro'` gives `['', 'docs/', 'docs/guides/']`.
 *
 * The root is always first and always present: a root `_index` configures the
 * whole project. Ordering is load-bearing — `FoldersService` walks this list
 * and lets the last one that defines a field win.
 */
export function ancestorFolders(key: string): string[] {
  return ancestorFoldersOf(parseKey(key))
}

/**
 * The same, for a caller that has already parsed the key.
 *
 * `FoldersService` resolves a whole page of keys and needs more of each parse
 * than the folder list — whether the key is an `_index`, for one — so parsing
 * twice per row would be the cost of a convenience.
 */
export function ancestorFoldersOf({ segments }: ParsedKey): string[] {
  const folders = ['']
  for (let i = 0; i < segments.length - 1; i++) {
    folders.push(segments.slice(0, i + 1).join('/') + '/')
  }
  return folders
}
