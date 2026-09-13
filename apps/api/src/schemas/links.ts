import type { FieldErrors } from '../common/errors/field-error'
import { referenceField, refusedReference, type ContentReference } from './references'
import { valuesAt, type PatternLike } from './schema-paths'

/** The schemes an outbound link may use. */
export const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const

/** The longest a link label may be. */
export const MAX_LINK_LABEL = 200

export const LINK_NEEDS_ONE = 'A link needs either `href` or `ref`.'
export const BAD_LINK_SCHEME = 'Use an http, https, mailto or tel address.'
export const LINK_LABEL_TOO_LONG = `Use at most ${MAX_LINK_LABEL} characters in a link label.`
export const LINK_SHAPE = 'A link is an object with a label and either an href or a ref.'

/** One link value, whichever of its two forms it is in. */
type LinkValue = { label?: unknown; href?: unknown; ref?: unknown }

/**
 * Every link in a body, checked after ajv has agreed it is an object.
 *
 * Here rather than in the schema because "exactly one of two properties" is a
 * `oneOf`, and a `oneOf` in property position is not form-editable (§3.7): the
 * widget is the declaration and this is the rule it stands for. Checked in the
 * same place a reference target is, for the same reason — both are a value the
 * schema marked whose meaning is a pointer.
 *
 * A `ref` goes through `refusedReference` on the link's own path: a link
 * pointing at its own document, at an `_index` or at a schema is the same
 * mistake a `{ "$ref": … }` there would be, and the sentence is the one the
 * author has already seen elsewhere. Whether the target *exists* is the
 * caller's next step, through the same query the typed references use.
 */
export function validateLinks(
  content: unknown,
  patterns: readonly PatternLike[],
  own: string,
): FieldErrors | null {
  const fields: FieldErrors = {}
  for (const { path, value } of valuesAt(content, patterns)) {
    const at = referenceField(path)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      fields[at] ??= LINK_SHAPE
      continue
    }
    const link = value as LinkValue
    if (Object.keys(link).some((key) => key !== 'label' && key !== 'href' && key !== 'ref')) {
      fields[at] ??= LINK_SHAPE
      continue
    }
    if (link.label !== undefined) {
      if (typeof link.label !== 'string') {
        fields[at] ??= LINK_SHAPE
        continue
      }
      if (link.label.length > MAX_LINK_LABEL) {
        fields[at] ??= LINK_LABEL_TOO_LONG
        continue
      }
    }

    const hasHref = link.href !== undefined
    const hasRef = link.ref !== undefined
    // Both or neither is one sentence, because it is one rule: exactly one.
    if (hasHref === hasRef) {
      fields[at] ??= LINK_NEEDS_ONE
      continue
    }
    if (hasHref) {
      if (typeof link.href !== 'string' || !isAllowedUrl(link.href)) fields[at] ??= BAD_LINK_SCHEME
      continue
    }
    if (typeof link.ref !== 'string' || link.ref === '') {
      fields[at] ??= LINK_SHAPE
      continue
    }
    const refused = refusedReference(link.ref, own)
    if (refused) fields[at] ??= refused
  }
  return Object.keys(fields).length > 0 ? fields : null
}

/**
 * Every link that points at a document, as a reference.
 *
 * What puts a link's target in `refs[]` (§8.4), which is what makes the delete
 * guard and the references route cover it. The path is the link's own, so the
 * references route can say where the link sits.
 */
export function linkRefsOf(content: unknown, patterns: readonly PatternLike[]): ContentReference[] {
  const found: ContentReference[] = []
  for (const { path, segments, value } of valuesAt(content, patterns)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const ref = (value as LinkValue).ref
    if (typeof ref === 'string' && ref !== '') found.push({ path, segments, key: ref })
  }
  return found
}

/** `http`, `https`, `mailto` or `tel`, and something `URL` will parse. */
function isAllowedUrl(href: string): boolean {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  return LINK_SCHEMES.some((scheme) => url.protocol === `${scheme}:`)
}
