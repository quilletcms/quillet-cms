import { isObject } from './json-schema-problems'

/** What a file property holds: the id of the asset it points at. */
export const ASSET = '$asset'

/**
 * What *this* use of a file says about it, beside the id.
 *
 * The API's `AssetUse`, read the same way on this side: absent is not empty —
 * an absent `alt` inherits the file's default and an `alt: ''` is a decision
 * this use made — and any key outside these three means the object was never a
 * pointer at all.
 */
export type AssetUseValue = { alt?: string; caption?: string; decorative?: boolean }

/**
 * The three keys off a stored value, each only where it holds the right kind
 * of thing.
 *
 * By type rather than by presence: a key of the wrong kind is one the save
 * refuses, and carrying it through an edit would keep a refusal alive in a body
 * nobody touched.
 */
export function assetUseOf(value: unknown): AssetUseValue {
  const use: AssetUseValue = {}
  if (!isObject(value)) return use
  if (typeof value.alt === 'string') use.alt = value.alt
  if (typeof value.caption === 'string') use.caption = value.caption
  if (typeof value.decorative === 'boolean') use.decorative = value.decorative
  return use
}
