import { INDEX_SEGMENT, LAKES_SEGMENT, isValidKey } from './key.util'

/**
 * The reserved folder every data lake lives directly inside.
 *
 * The key half of the lake rules, kept apart from `lake-rules` and importing
 * nothing but the grammar: `schemas/references` has to ask "is this a lake" of
 * every reference it reads, and the body rules import the reference reader, so
 * one module holding both would be an import cycle.
 */
export const LAKES_PREFIX = `${LAKES_SEGMENT}/`

/** Whether `key` lives under the reserved folder, valid name or not. */
export function isLakeKey(key: string): boolean {
  return key.startsWith(LAKES_PREFIX)
}

/**
 * Whether `name` can be a lake's name: one segment the key grammar accepts,
 * and not the folder's own `_index`, which is settings rather than a lake.
 */
export function isValidLakeName(name: string): boolean {
  return !name.includes('/') && name !== INDEX_SEGMENT && isValidKey(LAKES_PREFIX + name)
}

/**
 * The lake's name for `_lakes/<name>`; `null` for anything else under the
 * folder — a nested key, a bad name, or the folder's own `_index`.
 */
export function lakeNameOf(key: string): string | null {
  if (!isLakeKey(key)) return null
  const name = key.slice(LAKES_PREFIX.length)
  return isValidLakeName(name) ? name : null
}

/** Where the lake called `name` lives. */
export const lakeKeyOf = (name: string): string => LAKES_PREFIX + name
