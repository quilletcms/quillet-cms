import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useAsset } from '@/api/hooks/assets'
import { isObject } from '@/lib/json-schema-problems'
import { COMPONENT_KEY, type FieldSpec } from '@/lib/schema-form/field-spec'
import { RichText } from './richtext'
import { rolesIn } from './roles'

/**
 * Where the body being drawn came from.
 *
 * `placeholder` is a component with no instance, filled by `placeholderBody`;
 * `content` is a real body. The renderer needs to know because two things
 * differ: an asset is a generated box rather than a request, and an absent
 * field is a marked gap rather than nothing (design §5.3, §5.5).
 */
export type PreviewMode = 'placeholder' | 'content'

export interface RenderedPreviewProps {
  fields: FieldSpec[]
  body: Record<string, unknown>
  mode: PreviewMode
  /** The project an asset is fetched from; unused in placeholder mode. */
  slug: string
}

/** How deep in the component tree a heading sits, which decides its level. */
type Depth = number

/** What a field with no value draws, so a missing one is visible (§5.3). */
function EmptyMark({ field }: { field: FieldSpec }) {
  return (
    <p className="qp-empty" data-testid={`preview-empty-${field.name}`}>
      {field.label}
    </p>
  )
}

/** A grey box standing in for an image nobody has chosen (§5.5). */
function PlaceholderBox({ field }: { field: FieldSpec }) {
  return (
    <div
      className="qp-media qp-media-placeholder"
      data-testid={`preview-placeholder-${field.name}`}
      role="img"
      aria-label={`${field.label} placeholder`}
    />
  )
}

/**
 * A real asset, fetched by id.
 *
 * A component of its own so the hook is called once per asset rather than in a
 * loop — which is the rule React has, and also the shape that lets one missing
 * asset draw as a gap without the rest of the page waiting on it.
 */
function AssetMark({ slug, id, field }: { slug: string; id: string; field: FieldSpec }) {
  const asset = useAsset(slug, id)
  if (asset.data === undefined) return <div className="qp-media qp-media-loading" />
  // `||` rather than `??`: an asset whose alt text was cleared to `''` must
  // still fall back to the field's label, matching the idiom `asset-preview.tsx`
  // uses for the same reason — `??` would leave an empty alt, which announces
  // to a screen reader as decorative.
  return <img className="qp-media" src={asset.data.url} alt={asset.data.alt || field.label} />
}

/** The value at a field, or `undefined` where the body says nothing. */
function valueAt(body: Record<string, unknown>, name: string): unknown {
  const value = body[name]
  return value === null || value === '' ? undefined : value
}

/** One field, drawn as its role says (§5.2). */
function Field({
  field,
  role,
  body,
  mode,
  slug,
  depth,
}: {
  field: FieldSpec
  role: string | null
  body: Record<string, unknown>
  mode: PreviewMode
  slug: string
  depth: Depth
}): ReactNode {
  if (role === 'hidden') return null

  // Structure first: these go *into* something rather than drawing a value.
  if (field.kind === 'group' || field.kind === 'component') {
    const inner = valueAt(body, field.name)
    return (
      <section className="qp-group">
        <Fields
          fields={field.fields}
          body={isObject(inner) ? inner : {}}
          mode={mode}
          slug={slug}
          depth={depth + 1}
        />
      </section>
    )
  }

  if (field.kind === 'blocks') {
    const items = valueAt(body, field.name)
    if (!Array.isArray(items)) return mode === 'content' ? <EmptyMark field={field} /> : null
    return (
      <div className="qp-blocks">
        {items.map((item, index) => {
          const named = isObject(item) ? item[COMPONENT_KEY] : undefined
          const block = field.blocks.find((entry) => entry.component === named)
          if (block === undefined) {
            return (
              <section className="qp-block qp-block-unknown" key={index}>
                <p className="qp-empty">
                  {typeof named === 'string'
                    ? `A ${named} block, which this list no longer allows.`
                    : 'A block that does not say which component it is.'}
                </p>
              </section>
            )
          }
          return (
            <section className="qp-block" key={index} data-block={String(index)}>
              <Fields
                fields={block.fields}
                body={isObject(item) ? item : {}}
                mode={mode}
                slug={slug}
                depth={depth + 1}
              />
            </section>
          )
        })}
      </div>
    )
  }

  if (field.kind === 'ref') {
    const value = valueAt(body, field.name)
    const key = isObject(value) && typeof value.$ref === 'string' ? value.$ref : null
    return <p className="qp-ref">{key === null ? field.label : `→ ${key}`}</p>
  }

  if (field.kind === 'asset') {
    if (mode === 'placeholder') return <PlaceholderBox field={field} />
    const value = valueAt(body, field.name)
    const id = isObject(value) && typeof value.$asset === 'string' ? value.$asset : null
    if (id === null) return <EmptyMark field={field} />
    return <AssetMark slug={slug} id={id} field={field} />
  }

  const value = valueAt(body, field.name)
  if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null

  if (field.kind === 'richtext')
    return (
      <div className="qp-prose">
        <RichText html={String(value)} />
      </div>
    )
  if (field.kind === 'code')
    return (
      <pre className="qp-code">
        <code>{String(value)}</code>
      </pre>
    )
  if (field.kind === 'link') {
    const label = isObject(value) && typeof value.label === 'string' ? value.label : 'Learn more'
    const href = isObject(value) && typeof value.href === 'string' ? value.href : undefined
    return (
      <p className="qp-actions">
        <a className="qp-action" href={href}>
          {label}
        </a>
      </p>
    )
  }
  if (field.kind === 'array') {
    const items = Array.isArray(value) ? value : []
    return (
      <ul className="qp-chips">
        {items.map((item, index) => (
          <li key={index}>{String(item)}</li>
        ))}
      </ul>
    )
  }
  if (field.kind === 'boolean') {
    return (
      <p className="qp-meta">
        <span className="qp-pill">{field.label}</span>
      </p>
    )
  }

  const text = String(value)
  switch (role) {
    case 'heading':
      // `h1` only at the very top: a block's heading is a heading *within* a
      // page, and a document with six `h1`s is one no screen reader can outline.
      return depth === 0 ? <h1 className="qp-h1">{text}</h1> : <h2 className="qp-h2">{text}</h2>
    case 'eyebrow':
      return <p className="qp-eyebrow">{text}</p>
    case 'action':
      return (
        <p className="qp-actions">
          <a className="qp-action" href={text}>
            {text}
          </a>
        </p>
      )
    case 'meta':
      return <p className="qp-meta">{text}</p>
    default:
      // Markdown is the one widget whose body is not the text it stores.
      if (field.kind === 'string' && field.widget === 'markdown') {
        return (
          <div className="qp-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          </div>
        )
      }
      return <p className="qp-body">{text}</p>
  }
}

/** Every field of one object, in the order the form draws them. */
function Fields({
  fields,
  body,
  mode,
  slug,
  depth,
}: {
  fields: FieldSpec[]
  body: Record<string, unknown>
  mode: PreviewMode
  slug: string
  depth: Depth
}): ReactNode {
  return (
    <>
      {rolesIn(fields).map(({ field, role }) => (
        <Field
          key={field.name}
          field={field}
          role={role}
          body={body}
          mode={mode}
          slug={slug}
          depth={depth}
        />
      ))}
    </>
  )
}

/**
 * A component's body, drawn as a page would show it.
 *
 * One function for a component, a block and a page alike: a page is a component
 * whose blocks are components, and the recursion is the whole of the difference
 * between them. Nothing here knows what a page is.
 */
export function RenderedPreview({ fields, body, mode, slug }: RenderedPreviewProps): ReactNode {
  return (
    <article className="qp-root">
      <Fields fields={fields} body={body} mode={mode} slug={slug} depth={0} />
    </article>
  )
}
