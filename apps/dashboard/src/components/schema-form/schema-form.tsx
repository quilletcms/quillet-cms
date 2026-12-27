import { useId, useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { isObject } from '@/lib/json-schema-problems'
import { placeProblems } from '@/lib/schema-form/field-problems'
import { BlockListField } from './block-list-field'
import { LeafField } from './leaf-field'
import { SharedNote } from './shared-note'
import type { ComponentSpec, FieldSpec, GroupSpec } from '@/lib/schema-form/simple-schema'
import type { Problem } from '@/lib/json-schema-problems'

/** A body, as the form reads and writes it. */
type Content = Record<string, unknown>

/**
 * A property set, taken off, or left alone.
 *
 * A copy every time rather than a mutation: the object handed in is the parse
 * of the draft the JSON view is showing, and editing it in place would change
 * what that view is holding without anybody re-rendering.
 */
function withProperty(content: Content, name: string, value: unknown): Content {
  const next = { ...content }
  if (value === undefined) delete next[name]
  else next[name] = value
  return next
}

/** An object with something in it, or nothing at all. */
function orNothing(content: Content): Content | undefined {
  return Object.keys(content).length === 0 ? undefined : content
}

/**
 * What every field on the form needs and none of them holds: which
 * environment's documents it may point at, and where a problem about it is.
 *
 * One object threaded down rather than five props re-listed at every level,
 * because the recursion is four callers deep — the root, a group, an embedded
 * component and a block's body — and a prop added to one of them and forgotten
 * in another is a field that works everywhere except inside a block.
 */
export interface FormContext {
  slug: string
  env: string
  /** The locale a reference's candidates are named in. */
  defaultLocale: string
  /** The locale being edited, whose forms a plural field draws. */
  locale: string
  /** The document this body belongs to, which no reference in it may name. */
  documentKey: string
  /** What to say under the control at this dotted path, if anything. */
  errorAt: (path: string) => string | undefined
  /** The dotted paths this component shares across locales (§5). */
  sharedPaths: ReadonlySet<string>
  /**
   * Whether a shared path is drawn at all — false in the default locale, where
   * a shared field is an ordinary field, and true on every translation.
   */
  hideShared: boolean
  /**
   * The block a click in the preview pane last pointed at — keyed by
   * `blockKey(name, index)` (`render.tsx`) so a document with more than one
   * block list still tells them apart. Each `BlockListField` on the form
   * reads its own share of this key and ignores the rest (`block-list-field.tsx`'s
   * `blockIndexIn`). `null` once nothing has been clicked, or there is no
   * preview pane.
   */
  activeBlock: string | null
  /** Told which block, by key, the form is hovering — or `null` on the way out. */
  onHoverBlock: (key: string | null) => void
}

interface SchemaFormProps {
  slug: string
  env: string
  defaultLocale: string
  documentKey: string
  fields: FieldSpec[]
  /** Which locale is being edited, which is what decides a shared field's fate. */
  locale: string
  /** The dotted paths the component shares across locales (§5). */
  sharedPaths: ReadonlySet<string>
  /** The body as JSON — the draft's parse, never a copy the form keeps. */
  value: unknown
  /** The body as it should now be; the draft is the one that re-serialises it. */
  onChange: (next: Content) => void
  /** Everything wrong with the body, from the browser and from the server. */
  problems: Problem[]
  /** The click-through's incoming half — see `FormContext.activeBlock`. */
  activeBlock?: string | null
  /** The click-through's outgoing half — see `FormContext.onHoverBlock`. */
  onHoverBlock?: (key: string | null) => void
}

/**
 * A document's body as a form, generated from its schema (design §6).
 *
 * The form holds nothing. Every control is drawn from the JSON handed in and
 * every edit is handed straight back out, so the JSON view, the dirty flag,
 * Save, the conflict banner and the 422 all go on working exactly as they did —
 * there is one draft and one serialiser, and this is a second way of looking at
 * them rather than a second copy of them. That is also why a property the
 * schema never mentioned survives an edit: the body is spread, not rebuilt.
 */
export function SchemaForm({
  slug,
  env,
  defaultLocale,
  documentKey,
  fields,
  locale,
  sharedPaths,
  value,
  onChange,
  problems,
  activeBlock = null,
  onHoverBlock = () => {},
}: SchemaFormProps) {
  // Memoised so the placement below has a stable dependency: `{}` for a body
  // that is not an object would be a new object on every render, and the
  // placement would be recomputed for every keystroke anywhere on the form.
  const content = useMemo(() => (isObject(value) ? value : {}), [value])
  // The body goes in too, because a block list's slots are a fact about what it
  // is holding: a problem at `sections.1.label` can only find the box the
  // second block drew by looking at which component that block says it is.
  const hideShared = locale !== defaultLocale
  const placed = useMemo(
    () => placeProblems(fields, problems, content, hideShared ? sharedPaths : undefined),
    [fields, problems, content, hideShared, sharedPaths],
  )
  const context = useMemo<FormContext>(
    () => ({
      slug,
      env,
      defaultLocale,
      locale,
      documentKey,
      errorAt: (path) => placed.byField.get(path),
      sharedPaths,
      // The default locale is where a shared field *is* edited, so it is drawn
      // there like any other; everywhere else it belongs to another locale.
      hideShared,
      activeBlock,
      onHoverBlock,
    }),
    [
      slug,
      env,
      defaultLocale,
      locale,
      documentKey,
      placed,
      sharedPaths,
      hideShared,
      activeBlock,
      onHoverBlock,
    ],
  )

  return (
    <FieldGroup>
      <Fields fields={fields} content={content} at="" onChange={onChange} context={context} />
    </FieldGroup>
  )
}

interface FieldsProps {
  fields: FieldSpec[]
  content: Content
  /** The dotted path of the object these fields sit in; `''` at the root. */
  at: string
  onChange: (next: Content) => void
  context: FormContext
}

/**
 * One object's fields, at whatever depth it sits.
 *
 * Recursive, because a component is made of components: a group, an embedded
 * component and one block of a list all hold fields, and the only difference
 * between them on screen is the wrapper around them. The path is carried down
 * rather than recomputed, so a problem the server filed under
 * `content.hero.cta.label` lands under that box and not under the fieldset two
 * levels up.
 */
export function Fields({ fields, content, at, onChange, context }: FieldsProps) {
  const pathOf = (name: string) => (at === '' ? name : `${at}.${name}`)
  // A shared field exists in the default locale only, so on a translation there
  // is no control and no inherited row for it: it is not untranslated, it is
  // somebody else's field (§5).
  const drawn = context.hideShared
    ? fields.filter((field) => !context.sharedPaths.has(pathOf(field.name)))
    : fields

  return (
    <>
      {drawn.map((field) => (
        <FieldNode
          key={field.name}
          spec={field}
          value={content[field.name]}
          at={pathOf(field.name)}
          onChange={(next) => onChange(withProperty(content, field.name, next))}
          context={context}
        />
      ))}
      {/* Once, where the fields would have been, rather than per field: a
          component with six shared fields would otherwise say the same sentence
          six times, and a group holding nothing else collapses to it. */}
      {drawn.length < fields.length ? <SharedNote /> : null}
    </>
  )
}

interface FieldNodeProps {
  spec: FieldSpec
  value: unknown
  /** This field's own dotted path below the body. */
  at: string
  onChange: (next: unknown) => void
  context: FormContext
}

/** The one place a kind becomes a control, so no kind can be drawn twice. */
function FieldNode({ spec, value, at, onChange, context }: FieldNodeProps) {
  if (spec.kind === 'group' || spec.kind === 'component') {
    return (
      <NestedFieldSet spec={spec} at={at} value={value} onChange={onChange} context={context} />
    )
  }

  if (spec.kind === 'blocks') {
    return (
      <BlockListField
        spec={spec}
        value={value}
        onChange={onChange}
        error={context.errorAt(at)}
        activeBlock={context.activeBlock}
        onHoverBlock={context.onHoverBlock}
        renderBlock={({ block, item, index, onChange: onBlockChange }) => (
          <Fields
            fields={block.fields}
            content={item}
            at={`${at}.${index}`}
            onChange={onBlockChange}
            context={context}
          />
        )}
      />
    )
  }

  // A default is the value the field *starts* with, so a body that does not
  // hold the property shows it — and says that it is not saved, because it is
  // not: delivery serves a body as stored and applies no defaults (§3.6). A
  // form that showed the default silently would be a form that lied about what
  // the site will render, and one that wrote it in would be a form that edited
  // the document by being looked at.
  const fallback = 'default' in spec ? spec.default : undefined
  const showingDefault = value === undefined && fallback !== undefined

  const control = (
    <LeafField
      slug={context.slug}
      env={context.env}
      defaultLocale={context.defaultLocale}
      locale={context.locale}
      documentKey={context.documentKey}
      spec={spec}
      value={showingDefault ? fallback : value}
      error={context.errorAt(at)}
      errorBelow={(below) => context.errorAt(`${at}.${below}`)}
      onChange={onChange}
    />
  )

  if (!showingDefault) return control
  return (
    <div className="grid gap-1">
      {control}
      <p className="text-xs text-muted-foreground">Not saved yet</p>
    </div>
  )
}

interface NestedFieldSetProps {
  spec: GroupSpec | ComponentSpec
  /** This object's own dotted path, which its fields hang below. */
  at: string
  value: unknown
  onChange: (next: Content | undefined) => void
  context: FormContext
}

/**
 * One level of nesting, as a `<fieldset>` with a `<legend>`.
 *
 * A fieldset because that is what a group of fields with one name is: the
 * legend is read before each control inside it, so "Title" under "Hero"
 * announces as the hero's title without the label having to repeat the group's
 * name. An embedded component draws the same way for the same reason — what it
 * is made of is somebody else's schema, and that is not a fact a reader of the
 * body has to be told twice. Nothing is referenced and nothing is fetched: the
 * embedded component's fields live directly under this property, so there is no
 * picker here and no "open the other document".
 *
 * Indented by its border rather than by a margin, so the five levels §4.3
 * allows still fit at 1024px.
 */
function NestedFieldSet({ spec, at, value, onChange, context }: NestedFieldSetProps) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const held = isObject(value) ? value : {}
  const error = context.errorAt(at)
  const describedBy = [spec.help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ')

  return (
    <FieldSet
      aria-describedby={describedBy || undefined}
      className="rounded-lg border p-4"
      data-invalid={error ? 'true' : undefined}
    >
      {/* Inside the legend, because a `<legend>` has to be the fieldset's first
          child for the group to be named by it at all — and `aria-hidden`, so
          the name stays the field's own: a group announced as "sections
          Required" is named something the schema does not call it. */}
      <FieldLegend variant="label">
        {spec.label}
        {spec.required ? (
          <Badge aria-hidden="true" variant="secondary" className="ml-2 font-normal">
            Required
          </Badge>
        ) : null}
      </FieldLegend>
      {spec.help ? <FieldDescription id={helpId}>{spec.help}</FieldDescription> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      <Fields
        fields={spec.fields}
        content={held}
        at={at}
        context={context}
        // An object with nothing left in it is a property the document does
        // not have: clearing the last field inside a group should not leave
        // `"hero": {}` behind for the schema to complain about.
        onChange={(next) => onChange(orNothing(next))}
      />
    </FieldSet>
  )
}
