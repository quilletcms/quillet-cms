import { isObject } from '@/lib/json-schema-problems'

/** The other half of §3.4's mitigation: what the seed gives for free, said aloud. */
const NO_SEO =
  'This page has no SEO fields. Add a group and set its role to SEO, or make a new page ' +
  'component to start from the usual five.'
const NO_BLOCKS =
  'This page has no blocks. Add a block list to choose which components it can hold.'

/** Whether any property of this object carries `x-quillet.role: "seo"`. */
function hasSeoRole(properties: Record<string, unknown>): boolean {
  return Object.values(properties).some((property) => {
    if (!isObject(property)) return false
    const extension = property['x-quillet']
    return isObject(extension) && extension.role === 'seo'
  })
}

/** Whether any property of this object is a block list: an array of `oneOf`. */
function hasBlockList(properties: Record<string, unknown>): boolean {
  return Object.values(properties).some((property) => {
    if (!isObject(property) || property.type !== 'array') return false
    const items = property.items
    return isObject(items) && Array.isArray(items.oneOf)
  })
}

/**
 * What to tell somebody building a page component whose SEO or blocks are
 * missing, or `null` for a component that either is not a page or has both.
 *
 * A notice, never a blocked save (design §3.4): a page of pure SEO with no
 * blocks is legitimate, and so is a page whose SEO a framework supplies
 * elsewhere. Read straight off the root schema — the body a save would
 * send — rather than off the builder's own model, because the model has no
 * control for `x-quillet.role` and would lose one a hand-written schema
 * already carried (`schema-builder.ts` has no notion of `role` at all); the
 * schema is the one place the answer cannot go stale under an edit that
 * changed nothing about SEO or blocks.
 */
export function pageComponentNotice(body: Record<string, unknown> | null): string | null {
  if (body === null) return null
  const extension = body['x-quillet']
  if (!isObject(extension) || extension.page !== true) return null
  const properties = isObject(body.properties) ? body.properties : {}
  const missingSeo = !hasSeoRole(properties)
  const missingBlocks = !hasBlockList(properties)
  if (!missingSeo && !missingBlocks) return null
  if (missingSeo && missingBlocks) return `${NO_SEO} ${NO_BLOCKS}`
  return missingSeo ? NO_SEO : NO_BLOCKS
}
