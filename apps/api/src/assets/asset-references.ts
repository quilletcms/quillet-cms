/**
 * Finding the assets a document's body names.
 *
 * Only the walk lives here for now — the schema-side of it (`x-quillet`'s
 * `image`/`file` widgets and the target checks) arrives with the extraction
 * slice, which edits the document write path this branch deliberately leaves
 * alone. The references route needs the walk today, so the walk is here today.
 */

/** `{ "$asset": "<id>" }` and nothing else — the same "nothing else" rule as `$ref` (§6.2). */
export function isAssetReference(value: unknown): value is { $asset: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 1 &&
    keys[0] === '$asset' &&
    typeof (value as { $asset: unknown }).$asset === 'string'
  )
}

export type AssetReference = { path: string; id: string }

/** Every pointer in a body, in walk order — every path, so the references route can name each. */
export function collectAssetReferences(content: unknown): AssetReference[] {
  const found: AssetReference[] = []
  walk(content, [], found)
  return found
}

function walk(node: unknown, path: string[], found: AssetReference[]): void {
  if (isAssetReference(node)) {
    found.push({ path: path.join('.'), id: node.$asset })
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, [...path, String(index)], found))
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    walk(value, [...path, name], found)
  }
}
