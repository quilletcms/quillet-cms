/**
 * The merge half of `apps/api/src/documents/merge.ts`, for the double's PUT.
 *
 * A translation is measured against the body a reader will get — this
 * locale's fields over the default locale's — so the double has to build that
 * body the way delivery does before it can refuse it the way the API does.
 * Kept to the rules that decide the answer: plain objects merge key by key,
 * anything else is the override's outright, and only an absent key counts as
 * missing — `null` and `''` are decisions a translator made.
 *
 * Task 2 builds the dashboard's own `src/lib/merge.ts` for client-side
 * validation; when it lands, this file goes and the handlers import that.
 */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** The override's fields, with the base filling in whatever it does not say. */
export function deepMerge(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? base : override
  }
  const merged: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
    const value = deepMerge(
      Object.hasOwn(base, key) ? base[key] : undefined,
      Object.hasOwn(override, key) ? override[key] : undefined,
    )
    // `defineProperty` rather than assignment, for the one key — `__proto__` —
    // that a plain assignment would route through `Object.prototype`.
    Object.defineProperty(merged, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return merged
}

/**
 * Whether the override actually holds this dotted path — `Object.hasOwn` at
 * every step, so a field a translator deliberately blanked is theirs, and a
 * refusal of it is not attributed to another locale.
 */
export function presentIn(override: unknown, path: string): boolean {
  let node = override
  for (const segment of path.split('.')) {
    if (Array.isArray(node)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= node.length) return false
      node = node[index]
      continue
    }
    if (!isPlainObject(node) || !Object.hasOwn(node, segment)) return false
    node = node[segment]
  }
  return true
}
