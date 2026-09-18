/**
 * Finding the assets a document's body names, and what the schema says each
 * slot may hold.
 *
 * The twin of `schemas/references.ts` (§8.1): the walk of a *body* is here, and
 * the walk of a *schema* is not — `schemas/schema-paths.ts` makes one descent
 * that answers every question the write path asks of a schema, and the asset
 * half of it is a projection of that descent rather than a second walk. Two
 * walks would eventually disagree about whether a path inside an embedded
 * component counts, which is the same reason references stopped having its own.
 */
import { formatBytes } from '../common/bytes'
import { MAX_ALT_LENGTH } from './asset-name'
import {
  descendSchema,
  matchesIn,
  matchesPattern,
  type BranchCondition,
  type SchemaPath,
  type SchemaResolver,
  type WhenUnnamed,
} from '../schemas/schema-paths'
import { isFileWidget, type FileWidget, type Widget } from '../schemas/x-quillet'

/** The keys a use of a file may carry beside `$asset`. Anything else means it is not a pointer. */
const USE_KEYS = new Set(['alt', 'caption', 'decorative'])

/**
 * What one *use* of a file says about itself, as opposed to what the file says
 * about itself. Absent is not empty: an absent `alt` inherits the file's
 * default and an `alt: ""` is a decision this use made.
 */
export type AssetUse = { alt?: string; caption?: string; decorative?: boolean }

/** A pointer as it stands in the body — what a refusal has to read to name the offending key. */
export type AssetPointer = { $asset: string } & Record<string, unknown>

/**
 * `{ "$asset": "<id>" }`, optionally with `alt`, `caption` and `decorative` —
 * a description of *this* use, which the shared file's own `alt` is only the
 * default for. The "nothing else" rule (§6.2) still holds for every other key:
 * an object that also carries a `width` is content that happens to mention a
 * file, not a pointer, and the walk descends into it as it always has.
 */
export function isAssetReference(value: unknown): value is AssetPointer {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record.$asset !== 'string') return false
  return Object.keys(record).every((key) => key === '$asset' || USE_KEYS.has(key))
}

/**
 * The three keys as they stand, without the ones the pointer left out.
 *
 * Each only where it holds the right *kind* of thing, which is the half a cast
 * would have skipped: the save refuses a wrong-kinded key (`assetUseProblem`),
 * but delivery reads bodies that were stored before this shape existed — where
 * `{ "$asset", "alt": 3 }` was ordinary content and nobody refused it — and an
 * `alt` of `3` inlined as an `alt` of `3` is this API breaking its own view.
 *
 * Presence is tested with `!== undefined` and never for truthiness: `alt: ""`
 * and `decorative: false` are both decisions, and both are falsy.
 */
export function assetUseOf(value: AssetPointer): AssetUse {
  const use: AssetUse = {}
  if (typeof value.alt === 'string') use.alt = value.alt
  if (typeof value.caption === 'string') use.caption = value.caption
  if (typeof value.decorative === 'boolean') use.decorative = value.decorative
  return use
}

/**
 * What a description of the wrong kind is told.
 *
 * Not `inputs.ts`'s `Use at most 500 characters.`: that one sits inside a zod
 * string schema, where the *type* is refused by zod's own message and the
 * sentence only has the length left to say. Here one sentence answers both —
 * an `alt: 3` is not too long — so it says what a description is.
 */
export const BAD_ALT = `Enter a description of up to ${MAX_ALT_LENGTH} characters.`
export const BAD_CAPTION = `Enter a caption of up to ${MAX_ALT_LENGTH} characters.`
export const BAD_DECORATIVE = 'Decorative is either true or false.'

/** The first key of a use holding the wrong kind of value, for the save path to refuse at its path. */
export function assetUseProblem(
  value: AssetPointer,
): { key: 'alt' | 'caption' | 'decorative'; message: string } | null {
  if (
    value.alt !== undefined &&
    !(typeof value.alt === 'string' && value.alt.length <= MAX_ALT_LENGTH)
  ) {
    return { key: 'alt', message: BAD_ALT }
  }
  if (
    value.caption !== undefined &&
    !(typeof value.caption === 'string' && value.caption.length <= MAX_ALT_LENGTH)
  ) {
    return { key: 'caption', message: BAD_CAPTION }
  }
  if (value.decorative !== undefined && typeof value.decorative !== 'boolean') {
    return { key: 'decorative', message: BAD_DECORATIVE }
  }
  return null
}

export type AssetReference = {
  /** Dotted and root-relative — what `_meta.assets` and the references route report. */
  path: string
  /**
   * The same path, as the segments the walk descended — see
   * `ContentReference.segments`. The delivery route writes the resolved asset
   * back by these, never by splitting the dotted form: a body key holding a dot
   * is an ordinary key, and splitting it addresses a different slot.
   */
  segments: readonly string[]
  id: string
  /** What this use says about the file, read by delivery when it inlines it. */
  use: AssetUse
  /**
   * The pointer as it stands, for the save path alone: a refusal has to name
   * the key that is wrong, and `use` has already dropped the values that are
   * not of the right kind to keep.
   */
  raw: AssetPointer
}

/** Every pointer in a body, in walk order — every path, so the references route can name each. */
export function collectAssetReferences(content: unknown): AssetReference[] {
  const found: AssetReference[] = []
  walk(content, [], found)
  return found
}

function walk(node: unknown, path: string[], found: AssetReference[]): void {
  if (isAssetReference(node)) {
    found.push({
      path: path.join('.'),
      segments: path,
      id: node.$asset,
      use: assetUseOf(node),
      raw: node,
    })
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

/** The distinct ids, sorted — what `documents.assets[]` holds (§3.2). */
export const assetIdsOf = (references: readonly AssetReference[]): string[] =>
  [...new Set(references.map((reference) => reference.id))].sort()

/**
 * The widgets whose value is an asset: `image`, `video`, `file` (§8.2).
 *
 * An alias of the schema keyword's own `FileWidget` rather than a list of its
 * own: the gate, the walk and the checks below have to mean the same three
 * widgets, and a second list is how `video` would come to be marked in a schema
 * and unchecked in a body.
 */
export type AssetWidget = FileWidget

/** Whether a path the walk found is one of them. */
export const isAssetWidget = (widget: Widget | undefined): widget is AssetWidget =>
  widget !== undefined && isFileWidget(widget)

/**
 * One place a schema says an asset belongs, and what it may be.
 *
 * `path` is a *pattern*, as a `ReferenceProperty`'s is: a schema describes a
 * shape and the shape of an array says nothing about how many entries a body
 * puts in it. `accept` and `maxBytes` are `null` where the author said nothing,
 * which is not the same as an empty list — the gate refuses that (§8.2).
 */
export type AssetProperty = {
  path: string
  widget: AssetWidget
  accept: string[] | null
  maxBytes: number | null
  /** The block lists this property sits inside — see `BranchCondition`. */
  branches?: readonly BranchCondition[]
}

/** The asset half of a descent that has already been made. */
export function assetPropertiesIn(paths: readonly SchemaPath[]): AssetProperty[] {
  return paths
    .filter((entry): entry is SchemaPath & { widget: AssetWidget } => isAssetWidget(entry.widget))
    .map((entry) => ({
      path: entry.path,
      widget: entry.widget,
      accept: entry.accept ?? null,
      maxBytes: entry.maxBytes ?? null,
      ...(entry.branches ? { branches: entry.branches } : {}),
    }))
}

/**
 * Every image, video or file property of a schema, as patterns into a body.
 *
 * One descent, shared with the reference properties and the widget paths: the
 * two must not disagree about where a body can be addressed, and only what is
 * looked for differs.
 */
export async function assetPropertiesOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<AssetProperty[]> {
  return assetPropertiesIn((await descendSchema(schema, resolve)).paths)
}

/**
 * The rule in force at `path`, or `null` where the schema says nothing — which
 * stays permissive (§8.3).
 *
 * `content` is the body the path came out of, for the reason `referenceNameAt`
 * takes it: two components in one block list describe the same path and may
 * mark it differently, so the block's `_component` is what decides which rule a
 * given pointer is under. A block that names nothing is skipped — an unmarked
 * asset is the permissive case, not a refusal.
 */
export function assetPropertyAt(
  properties: readonly AssetProperty[],
  path: string,
  content?: unknown,
  unnamed: WhenUnnamed = 'skip',
): AssetProperty | null {
  const segments = path === '' ? [] : path.split('.')
  return (
    properties.find((property) =>
      property.branches
        ? matchesIn(property, segments, content, unnamed)
        : matchesPattern(path, property.path),
    ) ?? null
  )
}

/** A full type is an equality; a family (`image/*`) is a prefix. */
export function accepts(accept: readonly string[], mime: string): boolean {
  return accept.some((one) =>
    one.endsWith('/*') ? mime.startsWith(one.slice(0, -1)) : one === mime,
  )
}

/**
 * The MIME family a widget insists on, or `null` for `file`, which takes any
 * type the project allows (§8.2).
 */
const FAMILY_OF: Record<AssetWidget, string | null> = {
  image: 'image/',
  video: 'video/',
  file: null,
}

/** What an asset id the grammar rejects is told, whatever the schema says (§8.1). */
export const NOT_AN_ASSET_ID = 'Not an asset id.'

/** What a `{ "$asset" }` inside a schema document is told (§8.1). */
export const SCHEMA_HOLDS_NO_ASSET = 'A schema cannot hold an asset.'

/** What a pointer at nothing in this project is told. */
export const noAsset = (id: string): string => `No asset "${id}".`

/**
 * What an asset of the wrong family is told.
 *
 * §8.3 words the `image` case; `video` is the same sentence about the other
 * family the component builder shipped a widget for, worded from one rule so
 * the two cannot drift. `file` has no family and so has no sentence here.
 */
export const notOfFamily = (name: string, widget: Exclude<AssetWidget, 'file'>): string =>
  `"${name}" is not ${widget === 'image' ? 'an image' : 'a video'}.`

/** The `image` half of it, spelled out because §8.3 does. */
export const notAnImage = (name: string): string => notOfFamily(name, 'image')

/** What an asset outside a property's `accept` is told. */
export const notAccepted = (name: string, accept: readonly string[]): string =>
  `"${name}" is not one of: ${accept.join(', ')}.`

/** What an asset over a property's `maxBytes` is told. */
export const tooLargeFor = (name: string, size: number, max: number): string =>
  `"${name}" is ${formatBytes(size)}; this field allows at most ${formatBytes(max)}.`

/** The little of an asset row the target checks read. */
export type AssetTarget = { name: string; mime: string; size: number }

/**
 * Why this asset is wrong for this slot, or `null` when it is right (§8.3).
 *
 * One function rather than a chain at the call site, and one sentence rather
 * than a list: the four ways a target can be wrong are one rule read in order,
 * and the order is the point. The family comes before `accept` because "not an
 * image" is what an author can act on where "not one of: image/png" would be
 * read as a near miss, and the size comes last because a file of the right type
 * that is merely too big is the only one of the four they can fix by uploading
 * something else of the same kind.
 *
 * `file` has no family: §8.2 gives it "any allowed type", and what narrows it is
 * the `accept` the author wrote.
 */
export function assetRefusal(
  mark: Pick<AssetProperty, 'widget' | 'accept' | 'maxBytes'>,
  asset: AssetTarget,
): string | null {
  const family = FAMILY_OF[mark.widget]
  if (family !== null && !asset.mime.startsWith(family)) {
    return notOfFamily(asset.name, mark.widget as Exclude<AssetWidget, 'file'>)
  }
  if (mark.accept !== null && !accepts(mark.accept, asset.mime)) {
    return notAccepted(asset.name, mark.accept)
  }
  if (mark.maxBytes !== null && asset.size > mark.maxBytes) {
    return tooLargeFor(asset.name, asset.size, mark.maxBytes)
  }
  return null
}
