import { isObject } from './json-schema-problems'
import { SINGLETONS_SEGMENT, singletonKeyOf } from './key'
import { refTargetsIn } from './schema-refs'
import { extensionOf } from './schema-form/field-spec'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

/**
 * What the library says about a component, as rules rather than as markup.
 *
 * Here rather than beside the table and the dialogs that first needed them:
 * every one is a sentence more than one screen has to agree on — a row heading
 * "Hero" whose Delete confirmation names `hero` is two things as far as the
 * reader is concerned — and a picker importing a rule should not import a
 * table with it.
 */

/**
 * A component's name on screen: its title where it has one, else its name
 * (§8.3).
 *
 * One place, because the library, the pickers and every dialog have to agree
 * about what a component is called — a row headed "Hero" whose Delete
 * confirmation names `hero` is two things as far as the reader is concerned.
 * */
export function componentLabel(item: Pick<SchemaSummary, 'name' | 'title'>): string {
  return item.title ?? item.name
}

/**
 * An instance's label, everywhere the dashboard draws one (§8.3).
 *
 * The preview field is what a person called the thing, the title is what they
 * called the document, and the key is what the system calls it — in that order,
 * because that is the order of how much the reader chose.
 *
 * A caller that has no title for the row passes `null` and gets the other two:
 * `POST …/schemas/<name>/validate` answers `preview` and no title, so the
 * Instances sheet is exactly that caller.
 */
export function instanceLabel(row: {
  preview: string | null
  title: string | null
  key: string
}): string {
  return row.preview ?? row.title ?? row.key
}

/**
 * The key a title suggests: lowercase, a dash for each run of anything else.
 *
 * A suggestion and not a rule — the box is editable and the key grammar is
 * checked on what is in it — because a title is prose and a key is an address,
 * and the person is the only one who knows which part of the prose matters.
 */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

/**
 * What a new instance's `schema` should be (§6.2).
 *
 * The component's name — except where the folder it is going into already
 * defaults to *this* component, in which case `null`, so the instance inherits.
 * The difference is not cosmetic: a document that names its own component goes
 * on naming it after the folder's default changes, which is how a folder
 * somebody re-bound leaves one page behind.
 */
export function bindingFor(component: string, folderDefault: string | null): string | null {
  return folderDefault === component ? null : component
}

/**
 * What a copy is and is not (§6.3).
 *
 * Said rather than discovered: a duplicate is a *draft*, with no published
 * version and nothing bound to it, and somebody who expected a working copy of
 * a live component would find that out from a publish that refused. A
 * singleton's copy is a singleton with a key of its own, which is the one extra
 * fact worth a clause.
 */
export function copyDescription(singleton: boolean, name: string): string {
  const base = 'The copy has no published version and no instances.'
  return singleton
    ? `${base} Its one instance will live at \`${SINGLETONS_SEGMENT}/${name}\`.`
    : base
}

/**
 * Why this component cannot be deleted, or `null` while it can (§6.5).
 *
 * Three reasons in the order they are cheapest to be sure of, all read from
 * what is already on screen: the instance count the API computed — a
 * singleton's own instance is in it, so "the singleton exists" needs no rule of
 * its own — the `embeds` arrays of every other row, and a reference in any
 * component body that happens to be in the cache. That last one needs bodies
 * the library does not fetch, so a reference is reported only when something
 * has already loaded the component that makes it.
 *
 * A courtesy, not a gate: the API's 409 is the rule either way, made against
 * the environment at the moment of the write, where this is a count that
 * arrived a second ago.
 */
export function deletionBlockedBy(
  item: SchemaSummary,
  items: readonly SchemaSummary[],
  bodies: Record<string, unknown>,
): string | null {
  if (item.documents > 0) {
    return item.documents === 1 ? 'Used by 1 instance' : `Used by ${item.documents} instances`
  }
  const embedder = items.find(
    (other) => other.name !== item.name && other.embeds.includes(item.name),
  )
  if (embedder !== undefined) return `Embedded by ${componentLabel(embedder)}`
  const referrer = items.find(
    (other) => other.name !== item.name && refTargetsIn(bodies[other.name]).includes(item.name),
  )
  if (referrer !== undefined) return `Referenced by ${componentLabel(referrer)}`
  return null
}

/**
 * Whether a component body declares itself a singleton (§6.6).
 *
 * Read off the body rather than off `SchemaSummary.singleton` because the two
 * callers that need it have a body and no summary: the seed a new document
 * starts from, and the builder's own draft.
 */
export function isSingletonSchema(body: unknown): boolean {
  return isObject(body) && extensionOf(body).singleton === true
}

/**
 * A singleton has one instance, and it is not here (§6.6).
 *
 * Said before the request, because the refusal is about the *folder* somebody
 * chose rather than about anything they typed — and it is the API's own
 * sentence, which names the key the one instance does belong at.
 */
export function singletonRefusal(component: string): string {
  return `\`${component}\` is a singleton; its one instance is \`${singletonKeyOf(component)}\`.`
}

/**
 * Why a singleton's instance cannot be renamed or deleted from the tree (§6.6).
 *
 * The key is the binding (§8.6): renamed, it is a document naming a component
 * that no longer has an instance at the key the API expects — and a key under
 * `_singletons/` that names no singleton component is refused outright;
 * deleted, the library offers to create it again on the next Open instance,
 * which is not a deletion so much as a round trip. The operation somebody
 * actually wants is on the component, so the sentence points there.
 *
 * Here beside the other singleton sentences rather than in the row menu that
 * first needed it: the menu says it before the attempt, and the rename and
 * delete dialogs F2 and Delete open say it again.
 */
export const SINGLETON_FIXED =
  'A singleton lives at a fixed key; delete its component to remove it.'
