import {
  BUILDER_TYPES,
  emitField,
  newField,
  type BuilderComponent,
  type BuilderField,
  type BuilderType,
} from '@/lib/schema-builder'
import { CONTENT, type Problem } from '@/lib/json-schema-problems'
import { placeholderProblem } from '@/lib/placeholders'
import { NAME, NAME_MESSAGE, RESERVED } from '@/components/components/component-name'

/**
 * The rules the builder's screens share, as data rather than as markup.
 *
 * Here rather than beside whichever component first needed one: a sentence two
 * controls have to agree on — what a removal costs, why a minimum is refused,
 * where a 422 lands — is a rule about the component, and a file that also
 * exports a React component cannot export one without `react-refresh`
 * complaining about it (and `npm run lint` has to be warning-free).
 */

/** The `Type` select's own label for a type, which the collapsed row repeats. */
export function typeLabel(type: BuilderType): string {
  return BUILDER_TYPES.find((entry) => entry.value === type)?.label ?? type
}

/**
 * What a type change keeps (§3.4).
 *
 * A fresh field with the five carried facts copied over, rather than the old
 * field with keys deleted: the second is a list of what to remove, which grows
 * silently wrong every time a type gains a setting.
 *
 * The id comes over too, because the row on screen is the same row — keying it
 * anew would remount it and take the focus out of whatever was just used.
 *
 * Between a template and a plural the placeholders come over as well: they
 * mean the same thing in both, the names the text must hold.
 *
 * Translatable is carried except onto a plural, which is always translatable:
 * its forms are the grammar of the locale that writes them, and the API
 * refuses one shared across locales.
 */
const HOLDS_PLACEHOLDERS: ReadonlySet<BuilderType> = new Set<BuilderType>(['template', 'plural'])

export function retype(field: BuilderField, type: BuilderType): BuilderField {
  const { id, name, label, help, required, translatable } = field
  const fresh = {
    ...newField(),
    id,
    name,
    label,
    help,
    required,
    translatable: type === 'plural' ? true : translatable,
    type,
  }
  return HOLDS_PLACEHOLDERS.has(field.type) && HOLDS_PLACEHOLDERS.has(type)
    ? { ...fresh, placeholders: [...field.placeholders] }
    : fresh
}

/** What to say on a minimum that exceeds its maximum (§3.4). */
export const MIN_OVER_MAX = 'Use a minimum no greater than the maximum.'

export function boundsProblem(min: number | undefined, max: number | undefined): string | null {
  return min !== undefined && max !== undefined && min > max ? MIN_OVER_MAX : null
}

/** What to say instead of adding another field (§3.3). */
export const AT_ROOT_BOUND = 'This component has the most fields the builder supports.'
export const AT_GROUP_BOUND = 'This group has the most fields the builder supports.'

/** The Select field's two refusals (§3.5). */
export const NO_OPTIONS = 'Add at least one option.'
export const repeatedOption = (option: string) =>
  `Options must be different: \`${option}\` is repeated.`

/** What a default outside its own field's rules is told (§3.6). */
export const DEFAULT_OUTSIDE_RULES = "The default must satisfy the field's own rules."

/** What a Block list says instead of offering a Translatable checkbox (§3.4). */
export const BLOCKS_TRANSLATE_WHOLE = 'Inside a block list, blocks are translated whole.'

/** What Plural text says instead of offering a Translatable checkbox. */
export const PLURAL_TRANSLATES_EACH_LOCALE =
  'Plural text is written in each locale, in its own forms.'

/** The same, for an embedded component: its own fields carry the flags (§3.4). */
export const COMPONENT_TRANSLATES_ITSELF =
  "The embedded component's own fields decide what is translated."

/**
 * What a removal costs, said with the number the library already knows (§3.3).
 *
 * **Instances are not migrated.** A removal changes what a save will accept,
 * not what is stored — so every instance keeps the field until somebody saves
 * it, and that save is the one that refuses it. The count comes from the
 * library row; where the listing has not arrived or failed, the sentence drops
 * the number rather than guessing at it.
 */
export function removalWarning(instances: number | null): string {
  const tail = 'keep it until they are saved; a save will then refuse the unknown field.'
  if (instances === null) return `Instances that have this field ${tail}`
  const subject =
    instances === 1
      ? '1 instance has this field. They'
      : `${instances} instances have this field. They`
  return `${subject} ${tail}`
}

/**
 * What a type change is about to throw away, or `null` (§3.4).
 *
 * The carry rule is right — a fresh field plus the five facts is the better
 * construction, and §3.4 defines it — but §3.4 never said the change had to be
 * unconfirmed, and removing the same field has always been confirmed with a
 * costed sentence. Retyping a Group discarded fifty sub-fields and retyping a
 * Block list discarded twenty allowed components on one mis-click, in silence,
 * from a control in the same row as the one that asks.
 *
 * Only the three that are lists of content somebody typed or chose. A bound,
 * an accept list or a target is one setting, visible in the row, and a dialog
 * per setting would be a dialog nobody reads.
 */
const RETYPE_TAIL =
  'A type change keeps the name, label, help, Required and Translatable, and nothing else.'

export function retypeWarning(field: BuilderField): string | null {
  const plural = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many} ${count === 1 ? 'is' : 'are'} discarded. ${RETYPE_TAIL}`
  if (field.type === 'group' && field.fields.length > 0)
    return plural(field.fields.length, 'sub-field', 'sub-fields')
  if (field.type === 'blocks' && field.blocks.length > 0)
    return plural(field.blocks.length, 'allowed component', 'allowed components')
  if (field.type === 'select' && field.options.length > 0)
    return plural(field.options.length, 'option', 'options')
  return null
}

/**
 * Whether this field's emission is a `type: "string"`, which is the API's own
 * rule for a preview (`checkPreview` in `apps/api/src/schemas/meta-validation.ts`).
 *
 * Read off the type rather than off `emitField`, because the select is drawn
 * while somebody is typing a name and emitting twenty properties per keystroke
 * to answer one question is work for nothing. The two lists are the same list.
 */
const TEXT_TYPES: ReadonlySet<BuilderType> = new Set<BuilderType>([
  'text',
  'longtext',
  'markdown',
  'richtext',
  'code',
  'template',
  'select',
  'date',
  'datetime',
  'url',
  'email',
])

export function holdsText(field: BuilderField): boolean {
  return TEXT_TYPES.has(field.type)
}

/** What a name this environment already holds is told, before the request. */
const NAME_TAKEN = 'A component with this name already exists in this environment.'

/**
 * What is wrong with a new component's name, or `null` (§3.9).
 *
 * The same grammar and the same reserved words the library's New component
 * dialog checks, from the same module, so being told twice is not being told
 * two different things. The casing rule is deliberately left to the API: only
 * the server knows for certain that `faq-item` and `faqItem` generate the same
 * interface, and its 422 lands under this box.
 */
export function componentNameProblem(name: string, taken: readonly string[]): string | null {
  if (name === '') return null
  if (!NAME.test(name)) return NAME_MESSAGE
  if (RESERVED[name]) return RESERVED[name]
  return taken.includes(name) ? NAME_TAKEN : null
}

/**
 * The validator's shape, without importing it.
 *
 * `typeof import(…)` is a type and emits nothing, which is the whole point:
 * `@cfworker/json-schema` is a third of a route's weight and is fetched on
 * demand (`eslint.config.mjs` makes a static import an error). The caller hands
 * the loaded module in.
 */
type ValidateModule = typeof import('@/lib/schema-validate')

/**
 * Whether the default satisfies the field's own rules, which is the one thing
 * the control cannot prevent by being the right control (§3.6).
 *
 * Through the emitter and the same validator the form view uses, rather than a
 * second reading of `minLength` and friends: the field's schema is exactly what
 * `emitField` writes, so checking a default against it is checking it against
 * what the server will check it against (§8.1).
 */
export function defaultProblem(
  field: BuilderField,
  validate: ValidateModule | null,
): string | null {
  if (field.default === undefined || validate === null) return null
  // Without the `default` in it: leaving it in would make the check read as if
  // the value were being validated against itself.
  const schema = emitField(field)
  delete schema.default
  try {
    const compiled = validate.compileSchema(schema)
    return validate.validate(compiled, field.default).length === 0 ? null : DEFAULT_OUTSIDE_RULES
  } catch {
    // A schema the validator will not compile is not a verdict about the
    // default: the server is the authority either way (§8.1).
    return null
  }
}

/**
 * Whether a template's default holds exactly its placeholders, which the API
 * checks when the schema is saved (`checkDefault`) — said here first, in the
 * same sentence, under the Default box.
 */
export function templateDefaultProblem(field: BuilderField): string | null {
  if (field.type !== 'template' || typeof field.default !== 'string') return null
  return placeholderProblem(field.default, field.placeholders)
}

/** What is wrong with the options as they stand, or `null` (§3.5). */
export function optionsProblem(options: readonly string[]): string | null {
  if (options.length === 0) return NO_OPTIONS
  const seen = new Set<string>()
  for (const option of options) {
    if (seen.has(option)) return repeatedOption(option)
    seen.add(option)
  }
  return null
}

// ── where a 422 goes ────────────────────────────────────────────────────────

/**
 * The paths a field of this type has a control for, relative to its property.
 *
 * The mirror of what `FieldEditor` draws, and the reason a message with no
 * control still has a home: everything under a field's path that is *not* one
 * of these is drawn on the row itself rather than silently dropped (§3.9).
 */
function controlPathsOf(field: BuilderField): string[] {
  const shared =
    field.type === 'component'
      ? ['$ref']
      : field.type === 'plural'
        ? ['x-quillet.label', 'x-quillet.help']
        : ['x-quillet.label', 'x-quillet.help', 'x-quillet.translatable']
  switch (field.type) {
    case 'text':
    case 'longtext':
    case 'markdown':
      return [...shared, 'minLength', 'maxLength', 'default']
    case 'richtext':
      return [...shared, 'maxLength']
    case 'code':
      return [...shared, 'x-quillet.language', 'maxLength', 'default']
    case 'template':
      return [...shared, 'minLength', 'maxLength', 'x-quillet.placeholders', 'default']
    case 'plural':
      return [...shared, 'x-quillet.placeholders']
    case 'number':
    case 'integer':
      return [...shared, 'minimum', 'maximum', 'default']
    case 'boolean':
    case 'date':
    case 'datetime':
    case 'url':
    case 'email':
      return [...shared, 'default', 'format']
    case 'select':
      return [...shared, 'enum', 'default']
    case 'image':
    case 'video':
    case 'file':
      return [...shared, 'x-quillet.accept', 'x-quillet.maxBytes']
    case 'link':
      return shared
    case 'reference':
      return [...shared, 'x-quillet.ref']
    case 'list':
      return [...shared, 'items', 'items.type', 'minItems', 'maxItems', 'uniqueItems', 'default']
    case 'group':
      return [...shared, 'x-quillet.order']
    case 'component':
      return shared
    case 'blocks':
      return [...shared, 'items', 'minItems', 'maxItems']
  }
}

/**
 * The paths a field of this type has no control for, and whose message is
 * drawn on the row itself, relative to its property.
 *
 * A plural's two locale refusals: Plural text offers no Translatable checkbox,
 * and the refusal of a plural inside a shared group is about the plural being
 * there rather than about its type, so neither has a control to sit under —
 * and the banner would send somebody to the JSON tab for a field the builder
 * shows.
 */
function rowPathsOf(field: BuilderField): string[] {
  return field.type === 'plural' ? ['x-quillet.translatable', 'x-quillet.widget'] : []
}

/** Where every message the server sent lands, and what is left over (§3.9). */
export interface BuilderProblems {
  /** The message for one control, by its path under the body. */
  at: (path: string) => string | undefined
  /** Everything under this field that no control on it draws. */
  restOf: (base: string) => string[]
  /**
   * Whether anything at all was refused under this field.
   *
   * What makes a refused row open itself: a message under a control nobody can
   * see is a message nobody can act on (§9.2), and the control it is about may
   * be several settings down inside the row.
   */
  under: (base: string) => boolean
  /** Paths with no control at all, for the Banner. */
  unplaced: Problem[]
  /** What the server said about the name, which is keyed `key` rather than `content.*`. */
  name?: string
  /** What the server said about the document's title. */
  title?: string
}

/** The `content.` a body refusal is keyed under (§9.3). */
const PREFIX = `${CONTENT}.`

/**
 * Where a 422's paths go, which is the whole of §3.9.
 *
 * The API keys a body refusal `content.<path>` and the builder's controls are
 * named by the same paths, so placing one is a lookup rather than a mapping
 * table. A path with no control is the one case that needs a home: it is
 * reachable only through the JSON tab, so it goes in the Banner as
 * `path — message` and the person is sent to the text that has it.
 */
export function placeBuilderProblems(
  fields: Record<string, string>,
  component: BuilderComponent,
): BuilderProblems {
  const byPath = new Map<string, string>()
  const unplaced: Problem[] = []
  let name: string | undefined
  let title: string | undefined

  /** Every path a control on this component draws, base included. */
  const drawn = new Set<string>([
    'title',
    'description',
    'x-quillet.preview',
    'x-quillet.singleton',
    'x-quillet.order',
  ])
  /** A path drawn on a row rather than under a control, and that row's base. */
  const onRow = new Map<string, string>()
  const collect = (list: readonly BuilderField[], prefix: string): void => {
    for (const field of list) {
      const base = `${prefix}properties.${field.name}`
      drawn.add(base)
      for (const path of controlPathsOf(field)) drawn.add(`${base}.${path}`)
      for (const path of rowPathsOf(field)) {
        drawn.add(`${base}.${path}`)
        onRow.set(`${base}.${path}`, base)
      }
      if (field.type === 'blocks') {
        field.blocks.forEach((_, index) => drawn.add(`${base}.items.oneOf.${index}.$ref`))
      }
      if (field.type === 'group') collect(field.fields, `${base}.`)
    }
  }
  collect(component.fields, '')

  for (const [path, message] of Object.entries(fields)) {
    if (path === 'key') {
      name = message
      continue
    }
    if (!path.startsWith(PREFIX)) {
      // `title`, `schema`, `message` — the document's own inputs. Only the
      // title has a control here, and it is the same box the body's title is
      // typed in (§2.1), so the two messages land in one place.
      if (path === 'title') title = message
      else unplaced.push({ path, message })
      continue
    }
    const inner = path.slice(PREFIX.length)
    // `x-quillet.order.2` is about the list rather than about entry 2: the
    // builder writes the order from the rows, so there is no control for one
    // entry of it.
    // And `….x-quillet.placeholders.2` is about the field's one Placeholders
    // control, for the same reason: the entries are chips, not boxes.
    const placed = inner.startsWith('x-quillet.order')
      ? 'x-quillet.order'
      : inner.replace(/\.x-quillet\.placeholders\.\d+$/, '.x-quillet.placeholders')
    if (drawn.has(placed)) byPath.set(placed, message)
    else unplaced.push({ path: inner, message })
  }

  return {
    at: (path) => byPath.get(path),
    restOf: (base) =>
      [...byPath]
        .filter(([path]) => path === base || onRow.get(path) === base)
        .map(([, message]) => message),
    under: (base) =>
      [...byPath.keys()].some((path) => path === base || path.startsWith(`${base}.`)),
    unplaced,
    name,
    title,
  }
}

/**
 * The same refusal, for a save made from the **JSON** tab (§3.9).
 *
 * `placeBuilderProblems` puts each message under the control its path names —
 * which is right when the builder is what was saved and wrong when the text
 * was: the builder's model is whatever it held when somebody last left it, and
 * a message placed against it lands on a control that has nothing to do with
 * the line that was refused. Worse, the builder panel is not even on screen.
 *
 * So nothing is placed. Every message goes to the banner as `path — message`,
 * which is exactly where the JSON tab's own list reads them from, and the
 * person is sent to the text that has the problem in it.
 */
export function textTabProblems(fields: Record<string, string>): BuilderProblems {
  return {
    ...NO_PROBLEMS,
    unplaced: Object.entries(fields).map(([path, message]) => ({
      path: path.startsWith(PREFIX) ? path.slice(PREFIX.length) : path,
      message,
    })),
  }
}

/** Nothing refused, for a screen that has not saved yet. */
export const NO_PROBLEMS: BuilderProblems = {
  at: () => undefined,
  restOf: () => [],
  under: () => false,
  unplaced: [],
}
