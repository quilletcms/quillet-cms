import { isObject } from '../json-schema-problems'
import type { FileWidget } from '../mime'

/**
 * What a generated form draws, one member per shape a control can hold.
 *
 * Split out of `simple-schema.ts` because two things now read it that are not
 * the analysis: the builder emits these shapes and parses them back, and the
 * form renders them. A union in the module that decides membership would make
 * every consumer import the walk to name a type.
 */

/**
 * The reserved property every block of a list carries: which component it is
 * (§4.2).
 *
 * Here rather than beside any one reader, because three of them have to agree
 * about it — the rule that refuses it as an author's field, the form that
 * writes it onto every block it adds, and the placement that reads it to know
 * which component a stored block was drawn as.
 */
export const COMPONENT_KEY = '_component'

/** The four `format`s a control here can hold and put back exactly (§3.7). */
export type StringFormat = 'date' | 'date-time' | 'uri' | 'email'

/** The two widgets a plain string still carries; richtext and code are kinds. */
export type StringWidget = 'textarea' | 'markdown'

/**
 * The widgets whose value is a file in storage.
 *
 * The same three `mime.ts` names, aliased rather than re-listed: the picker,
 * the upload queue and this union have to agree about how many there are, and a
 * second list is exactly how a `video` property once disabled a whole form.
 */
export type MediaWidget = FileWidget

/** The fixed list of §3.5, in the order the Language select offers them. */
export const CODE_LANGUAGES = [
  'plain',
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'html',
  'css',
  'markdown',
  'yaml',
  'python',
  'sql',
  'shell',
] as const
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]

/**
 * What each language is called on screen, which is the language a person reads.
 *
 * Beside the list itself rather than beside the CodeMirror loaders, because
 * both the editor's label and the *builder's* Language select need it and the
 * builder has no business importing thirteen grammar loaders to spell
 * "JavaScript". The builder's select used to list the raw keys — `javascript`,
 * `jsx`, `yaml` — while the form beside it said "JavaScript".
 */
export const LANGUAGE_NAMES: Record<CodeLanguage, string> = {
  plain: 'Plain text',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  markdown: 'Markdown',
  yaml: 'YAML',
  python: 'Python',
  sql: 'SQL',
  shell: 'Shell',
}

/**
 * What a field is *for*, as opposed to what it holds.
 *
 * The same eight the API gates in `apps/api/src/schemas/x-quillet.ts`, and the
 * two lists have to stay equal: a role the API accepts and this does not is a
 * component that saves and then loses its Form view, which is a bug nobody
 * would think to look for under "role".
 *
 * A widget chooses the control that edits a value; a role says what the value
 * means on the page. They are independent — a `textarea` may be a body or an
 * eyebrow — which is why they are two keywords and not one.
 */
export const ROLES = [
  'heading',
  'eyebrow',
  'body',
  'media',
  'action',
  'meta',
  'hidden',
  'seo',
] as const

export type Role = (typeof ROLES)[number]

/**
 * The role a schema node writes, or `undefined` for one that writes none.
 *
 * A value outside the list is dropped rather than refused. The API is the gate
 * — it answers 422 with `Choose one of: …` while the author has the schema open
 * — and a dashboard that refused to draw a form over an unrecognised hint would
 * be a second and stricter opinion about a body the server already accepted.
 */
export function roleOf(schema: Record<string, unknown>): Role | undefined {
  const role = extensionOf(schema).role
  return ROLES.includes(role as Role) ? (role as Role) : undefined
}

/** The three kinds that fit in one control — and so in one chip of a list. */
export type PrimitiveSpec =
  | {
      kind: 'string'
      enum?: string[]
      format?: StringFormat
      widget?: StringWidget
      minLength?: number
      maxLength?: number
      default?: string
    }
  | { kind: 'number'; integer: boolean; minimum?: number; maximum?: number; default?: number }
  | { kind: 'boolean'; default?: boolean }

/** What every field carries, whatever its kind. */
export interface Named {
  /** The property name, which is also how a value is read out of the body. */
  name: string
  /** `x-quillet.label`, then `title`, then the property name itself. */
  label: string
  /** `x-quillet.help`, then `description`. */
  help?: string
  required: boolean
  /**
   * Whether this field is translated per locale, or shared from the default
   * one (§5). `true` unless the schema wrote `x-quillet.translatable: false`,
   * because that is the keyword's own default and a field with no opinion is
   * a field that is translated.
   */
  translatable: boolean
  /**
   * What this field is for, where the schema says (design §3.3).
   *
   * Read by the preview and by nothing else: the form does not change because a
   * field is a heading. `undefined` means the preview infers one (design §5.2),
   * which is the case for almost every field almost always.
   */
  role?: Role
}

/**
 * A field with no field inside it. What a group may be made of.
 *
 * `richtext` and `code` are kinds rather than widgets on `string`, which is
 * how §3.7 names them and the only shape that keeps impossible states out:
 * a code field carries a `language` and no `enum`, a rich text field carries
 * neither, and folding all three into one member would let a renderer read
 * `enum` off an HTML body. `textarea` and `markdown` stay widgets, because
 * they really are the same string in a different box. `template` is a kind for
 * the reason `code` is: it carries a list (`placeholders`) no other string has.
 */
export type LeafSpec = Named &
  (
    | Extract<PrimitiveSpec, { kind: 'string' }>
    | Extract<PrimitiveSpec, { kind: 'number' }>
    | Extract<PrimitiveSpec, { kind: 'boolean' }>
    | { kind: 'richtext'; maxLength?: number }
    | { kind: 'code'; language: CodeLanguage; maxLength?: number }
    /**
     * Text a client fills in: `x-quillet.widget: "template"`, holding exactly
     * the declared `{{ placeholders }}`, in declared order (`[]` for none),
     * and held to a plain text field's length bounds.
     */
    | {
        kind: 'template'
        placeholders: string[]
        minLength?: number
        maxLength?: number
        default?: string
      }
    /**
     * One such text per plural form of the row's locale:
     * `x-quillet.widget: "plural"`. Which forms there are is the locale's, so
     * the spec carries the placeholders and nothing about the forms.
     */
    | { kind: 'plural'; placeholders: string[] }
    | {
        kind: 'array'
        items: PrimitiveSpec
        minItems?: number
        maxItems?: number
        uniqueItems?: boolean
        default?: unknown[]
      }
    /** A pointer at another instance: `x-quillet.ref`, `'*'` for any of them. */
    | { kind: 'ref'; target: string }
    /** An asset: `{ "$asset": id }` (file storage §8.2). */
    | { kind: 'asset'; media: MediaWidget; accept?: string[]; maxBytes?: number }
    /** `{ label?, href }` or `{ label?, ref }` — exactly one of the two. */
    | { kind: 'link' }
  )

/** One inline level and no more, which is a `<fieldset>` and its legend. */
export type GroupSpec = Named & { kind: 'group'; fields: LeafSpec[] }

/** Another component's structure, inline in this one's body (§4.1). */
export type ComponentSpec = Named & { kind: 'component'; component: string; fields: FieldSpec[] }

/** One kind a block may be, with the fields to draw once it is chosen. */
export interface BlockSpec {
  component: string
  /** The target's root `title`, or its name — what the Add block menu says. */
  label: string
  fields: FieldSpec[]
}

/** A list whose items are each one of several components (§4.2). */
export type BlocksSpec = Named & {
  kind: 'blocks'
  blocks: BlockSpec[]
  minItems?: number
  maxItems?: number
}

export type FieldSpec = LeafSpec | GroupSpec | ComponentSpec | BlocksSpec

/** `x-quillet`, where a schema carries one. */
export function extensionOf(schema: Record<string, unknown>): Record<string, unknown> {
  const x = schema['x-quillet']
  return isObject(x) ? x : {}
}

/**
 * What the field is called: the schema's own label, the title it would show in
 * any other tool, and failing both the property name — which is at least what
 * the JSON view calls it.
 */
export function labelOf(name: string, schema: Record<string, unknown>): string {
  const label = extensionOf(schema).label
  if (typeof label === 'string' && label !== '') return label
  return typeof schema.title === 'string' && schema.title !== '' ? schema.title : name
}

export function helpOf(schema: Record<string, unknown>): string | undefined {
  const help = extensionOf(schema).help
  if (typeof help === 'string' && help !== '') return help
  return typeof schema.description === 'string' && schema.description !== ''
    ? schema.description
    : undefined
}

/** A component's own name for a menu: its root `title`, else the name. */
export function titleOf(name: string, schema: unknown): string {
  if (!isObject(schema)) return name
  return typeof schema.title === 'string' && schema.title !== '' ? schema.title : name
}

/**
 * Whether a field holds fields of its own, so a walk knows to go in.
 *
 * A block list contributes none: which block sits at index 2 is a fact about a
 * body rather than about the schema, so a walk over the *schema* stops at the
 * list and whoever holds the body re-places what lands inside it.
 */
export function childrenOf(field: FieldSpec): FieldSpec[] {
  if (field.kind === 'group' || field.kind === 'component') return field.fields
  return []
}
