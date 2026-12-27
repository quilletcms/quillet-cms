import {
  COMPONENT_KEY,
  type FieldSpec,
  type PrimitiveSpec,
  type Role,
} from '../schema-form/field-spec'
import { placeholderToken } from '../placeholders'
import { rolesIn } from './roles'

/**
 * The filler a body field gets.
 *
 * Long enough to wrap on a narrow frame and to show what a paragraph does to a
 * layout — which is the only thing a body placeholder is for. Latin rather than
 * English so nobody mistakes it for content somebody wrote.
 */
const BODY_TEXT =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor ' +
  'incididunt ut labore et dolore magna aliqua.'

/** A label as a heading reads: "product headline" → "Product Headline". */
function titleCase(label: string): string {
  return label
    .split(/[\s_-]+/)
    .filter((word) => word.length > 0)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * A text holding every declared placeholder, as a translator would write one:
 * the filler first, the names after it — so the preview shows where a client
 * will fill something in, and the text is one the field itself would accept.
 */
function withPlaceholders(text: string, placeholders: readonly string[]): string {
  return [text, ...placeholders.map(placeholderToken)].join(' ')
}

/** Today, as a `date` field stores it. */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** A value of the right shape for one of the three primitive kinds. */
function primitive(spec: PrimitiveSpec, label: string): unknown {
  if (spec.kind === 'number') return spec.minimum ?? (spec.integer ? 3 : 1.5)
  if (spec.kind === 'boolean') return true
  if (spec.enum !== undefined && spec.enum.length > 0) return spec.enum[0]
  return titleCase(label)
}

/**
 * A plausible value for one field, or `undefined` to leave it out.
 *
 * The order is the contract of design §5.5: what the schema itself declares
 * comes before anything invented, so a component that names a default previews
 * with the value its instances will actually start from.
 */
function valueFor(field: FieldSpec, role: Role | null): unknown {
  // Nothing is drawn for it, so nothing is written: a hidden field with filler
  // in it would show up the moment somebody took the role off.
  if (role === 'hidden') return undefined

  switch (field.kind) {
    case 'string': {
      if (field.default !== undefined) return field.default
      if (field.enum !== undefined && field.enum.length > 0) return field.enum[0]
      if (field.format === 'date') return today()
      if (field.format === 'date-time') return `${today()}T09:00:00Z`
      if (field.format === 'email') return 'name@example.com'
      if (field.format === 'uri') return 'https://example.com'
      if (role === 'heading') return titleCase(field.label)
      if (role === 'eyebrow') return field.label.toUpperCase()
      if (role === 'body') return BODY_TEXT
      return titleCase(field.label)
    }
    case 'template':
      return field.default ?? withPlaceholders(titleCase(field.label), field.placeholders)
    // Only `other` is drawn (`render.tsx`), and it is the one form every
    // locale has.
    case 'plural':
      return { other: withPlaceholders(titleCase(field.label), field.placeholders) }
    case 'richtext':
      return `<p>${BODY_TEXT}</p>`
    case 'code':
      return `// ${field.label}`
    case 'number':
      return field.default ?? field.minimum ?? (field.integer ? 3 : 1.5)
    case 'boolean':
      return field.default ?? true
    case 'array':
      return field.default ?? [1, 2, 3].map(() => primitive(field.items, field.label))
    case 'link':
      return { label: field.label, href: 'https://example.com' }
    // No id could point at a real file, and one that pointed at nothing would
    // draw as a broken image. The renderer draws its own box in placeholder
    // mode instead (design §5.5), so the field is simply absent here.
    case 'asset':
      return undefined
    // A reference resolves against an environment this function has never seen.
    // The renderer draws a card naming the target, which needs no value.
    case 'ref':
      return undefined
    case 'group':
    case 'component':
      return placeholderBody(field.fields)
    case 'blocks': {
      // One of each kind the list allows, so an author sees the whole menu
      // rather than only its first entry — bounded by whatever the list says
      // it can hold.
      const allowed = field.maxItems ?? field.blocks.length
      return field.blocks.slice(0, allowed).map((block) => ({
        [COMPONENT_KEY]: block.component,
        ...placeholderBody(block.fields),
      }))
    }
  }

  // The closed union's whole purpose (design §5.1): a `FieldSpec` kind added
  // later must fail to compile here until somebody decides what it fills in
  // with. The switch alone does not do that — this function's return type is
  // `unknown`, which admits `undefined`, so a fallthrough would silently
  // leave the field out of the placeholder body rather than failing to build.
  const unhandled: never = field
  return unhandled
}

/**
 * A body that fills every field of a component, for a preview with no instance
 * to draw (design §5.5).
 *
 * Deterministic: the same specs produce the same body every time. A placeholder
 * that changed between renders would make the preview flicker on every
 * keystroke in the builder, and would make a test of it impossible to write.
 */
export function placeholderBody(fields: FieldSpec[]): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const { field, role } of rolesIn(fields)) {
    const value = valueFor(field, role)
    if (value !== undefined) body[field.name] = value
  }
  return body
}
