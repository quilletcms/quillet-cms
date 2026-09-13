import { SINGLETONS_SEGMENT } from '../documents/key.util'
import { SCHEMA_NAME_PATTERN } from './schema-key'

/** The reserved folder every singleton instance lives directly inside. */
export const SINGLETONS_PREFIX = `${SINGLETONS_SEGMENT}/`

/** Whether `key` lives under the reserved folder, valid name or not. */
export function isSingletonKey(key: string): boolean {
  return key.startsWith(SINGLETONS_PREFIX)
}

/**
 * The component `_singletons/<name>` is the instance of, or `null` for
 * anything else under the folder — a nested key, a bad name, or the folder's
 * own `_index`.
 */
export function singletonNameOf(key: string): string | null {
  if (!isSingletonKey(key)) return null
  const name = key.slice(SINGLETONS_PREFIX.length)
  return SCHEMA_NAME_PATTERN.test(name) ? name : null
}

/** Where a singleton component's one instance lives. */
export const singletonKeyOf = (name: string): string => SINGLETONS_PREFIX + name

/**
 * Whether the component says it has exactly one instance (§6.6).
 *
 * `unknown` rather than a body type: one of its callers is holding the schema
 * *being written*, straight off the request, and a cast at that call site would
 * be the only place this question was asked of something unchecked.
 *
 * One reader for every surface that has to agree about it: the library row's
 * `singleton` flag, the implicit binding of `_singletons/<name>`, the refusal
 * of a second instance, and the count behind the refusal of the flag itself. A
 * second spelling of "is this a singleton" would eventually answer differently
 * from the binding, and the answer decides which schema a body was measured
 * against.
 */
export function isSingletonSchema(body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  const keyword = (body as Record<string, unknown>)['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return false
  return (keyword as { singleton?: unknown }).singleton === true
}

/**
 * No singleton components, for a caller that has not read the set — or cannot
 * be looking at one.
 *
 * Shared and frozen rather than a fresh `new Set()` per call: it is the answer
 * on every write that is not a json instance, and it must never become
 * something a caller can add to.
 */
export const NO_SINGLETONS: ReadonlySet<string> = Object.freeze(
  new Set<string>(),
) as ReadonlySet<string>

/** What a key under `_singletons/` that names no one component is told. */
export const BAD_SINGLETON_KEY = 'A singleton lives directly under _singletons/, one segment deep.'

/** What a singleton saved as anything but json is told, as a schema is. */
export const SINGLETON_IS_JSON = 'A singleton is a json document.'

/** What a key under `_singletons/` naming no singleton component is told. */
export const needsSingletonComponent = (name: string): string =>
  `\`${singletonKeyOf(name)}\` needs a singleton component called \`${name}\`.`

/** What a singleton's own key is told when it names a schema. */
export const SINGLETON_BOUND = 'A singleton is bound to its component.'

/** What a folder naming a singleton as its `defaultSchema` is told. */
export const folderCannotDefaultTo = (name: string): string =>
  `\`${name}\` is a singleton; a folder cannot default to it.`

/**
 * What turning the flag on while a folder defaults to the component is told.
 *
 * The other half of `folderCannotDefaultTo`, and worded like the instance
 * count beside it: the two writes that would make a folder default and a
 * singleton coexist are refused from both directions, so neither an `_index`
 * nor a component is ever left holding a value the other one forbids.
 */
export const changeFolderDefaults = (count: number): string =>
  `Change the folder defaults first: ${count} folder${count === 1 ? ' defaults' : 's default'} to this component.`

/** What a second instance of a singleton component is told. */
export const singletonLivesAt = (name: string): string =>
  `\`${name}\` is a singleton; its one instance is \`${singletonKeyOf(name)}\`.`

/** What turning the flag on while instances exist elsewhere is told. */
export const deleteOtherInstances = (count: number): string =>
  `Delete the other instances first: ${count} document${count === 1 ? ' uses' : 's use'} this component.`
