import { memo, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { useAsset } from '@/api/hooks/assets'
import { assetUrlTransform } from '@/lib/asset-path'
import { ASSET, assetUseOf, type AssetUseValue } from '@/lib/asset-use'
import { isObject } from '@/lib/json-schema-problems'
import { COMPONENT_KEY, type FieldSpec, type Role } from '@/lib/schema-form/field-spec'
import { keepsThisSite, RichText } from './richtext'
import { rolesIn } from './roles'

/** Whether two JSON-shaped values hold the same content, cheaply enough for one field's slice. */
function sameContent(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Where the body being drawn came from.
 *
 * `placeholder` is a component with no instance, filled by `placeholderBody`;
 * `content` is a real body. The renderer needs to know because two things
 * differ: an asset is a generated box rather than a request, and an absent
 * field is a marked gap rather than nothing (design §5.3, §5.5).
 */
export type PreviewMode = 'placeholder' | 'content'

/**
 * What `RenderedPreview` needs to draw one component's body: the schema to
 * draw it against, the body itself, whether that body is real or a stand-in,
 * and the project an asset request is scoped to.
 *
 * Not exported: nothing outside this module types against this shape today
 * — a caller wanting `RenderedPreview`'s props can already get them from
 * `Parameters<typeof RenderedPreview>[0]`, which cannot drift the way a second,
 * hand-kept copy of this interface could.
 */
interface RenderedPreviewProps {
  fields: FieldSpec[]
  body: Record<string, unknown>
  mode: PreviewMode
  /** The project an asset is fetched from; unused in placeholder mode. */
  slug: string
}

/** How deep in the component tree a heading sits, which decides its level. */
type Depth = number

/** An `asset` field specifically — what `PlaceholderBox` and `AssetMark` draw. */
type AssetField = Extract<FieldSpec, { kind: 'asset' }>

/** What a field with no value draws, so a missing one is visible (§5.3). */
function EmptyMark({ field }: { field: FieldSpec }) {
  return (
    <p className="qp-empty" data-testid={`preview-empty-${field.name}`}>
      {field.label}
    </p>
  )
}

/**
 * What an unchosen asset stands in for (§5.5), shaped like what its kind will
 * actually draw (§5.2): an image and a video are both a 16:9 frame, so a
 * generated box reads as a plausible one of either. A file is not a frame at
 * all — forcing it into 16:9 was drawing mostly empty space around a name —
 * so it gets the same chip its real content mode does.
 */
function PlaceholderBox({ field }: { field: AssetField }) {
  const testId = `preview-placeholder-${field.name}`
  const label = `${field.label} placeholder`
  if (field.media === 'file') {
    return (
      <div className="qp-media qp-file-chip" data-testid={testId} role="img" aria-label={label}>
        {field.label}
      </div>
    )
  }
  const treatment = field.media === 'video' ? 'qp-media-video' : 'qp-media-placeholder'
  return (
    <div className={`qp-media ${treatment}`} data-testid={testId} role="img" aria-label={label} />
  )
}

/**
 * A real asset, fetched by id.
 *
 * A component of its own so the hook is called once per asset rather than in a
 * loop — which is the rule React has, and also the shape that lets one missing
 * asset draw as a gap without the rest of the page waiting on it.
 */
function AssetMark({
  slug,
  id,
  field,
  use,
}: {
  slug: string
  id: string
  field: AssetField
  use: AssetUseValue
}) {
  const asset = useAsset(slug, id)
  // An asset that failed to load — deleted, or no longer in reach — must
  // not sit on the loading hatch forever. That is exactly the gap `EmptyMark`
  // already draws for a field the body names nothing for.
  if (asset.isError) return <EmptyMark field={field} />
  if (asset.data === undefined) return <div className="qp-media qp-media-loading" />
  // Delivery's own precedence (`effectiveAlt`), so what is previewed is what a
  // site will receive: decorative announces nothing whatever the pointer still
  // holds, then this use's own description — read with `!== undefined`, because
  // `''` is a decision it made — and only then the file's.
  //
  // The last step keeps `||` rather than `??`: an asset whose *own* alt text
  // was cleared to `''` still falls back to the field's label, which is the
  // rule this preview has always had and the idiom `asset-preview.tsx` uses.
  const alt =
    use.decorative === true ? '' : use.alt !== undefined ? use.alt : asset.data.alt || field.label
  const caption = typeof use.caption === 'string' && use.caption !== '' ? use.caption : null
  // An asset draws per kind (§5.2). An `<img>` for a video or a file is
  // not a preview of either — it is a broken image, which is a worse lie than
  // no preview at all.
  const mark =
    field.media === 'file' ? (
      <div className="qp-media qp-file-chip" role="img" aria-label={field.label}>
        {field.label}
      </div>
    ) : field.media === 'video' ? (
      // A decorative use announces nothing, so the block is hidden from
      // assistive technology exactly as an `<img alt="">` is. `role="img"`
      // with an empty `aria-label` would be the opposite: an image promised to
      // a screen reader and then left unnamed.
      alt === '' ? (
        <div className="qp-media qp-media-video" aria-hidden="true" />
      ) : (
        <div className="qp-media qp-media-video" role="img" aria-label={alt} />
      )
    ) : (
      <img className="qp-media" src={asset.data.url} alt={alt} />
    )
  // A caption belongs to the use rather than to the file, and it is read by
  // everybody — including somebody who can see the picture — so it is text on
  // the page and not a description of it.
  if (caption === null) return mark
  return (
    <figure className="qp-figure">
      {mark}
      <figcaption className="qp-caption">{caption}</figcaption>
    </figure>
  )
}

/** The value at a field, or `undefined` where the body says nothing. */
function valueAt(body: Record<string, unknown>, name: string): unknown {
  const value = body[name]
  return value === null || value === '' ? undefined : value
}

/**
 * The `data-block` a block list writes for one of its own items: the list's
 * own field name paired with the item's position.
 *
 * A component may declare more than one block list (`simple-schema.ts`
 * permits any number of `blocks` fields at the root), and a bare index cannot
 * tell them apart — clicking block 0 of either would highlight block 0 of
 * both, in both directions. Exported so the form side of the click-through
 * (`block-list-field.tsx`) writes and reads exactly this shape rather than a
 * second format kept in sync by hand.
 */
export function blockKey(name: string, index: number): string {
  return `${name}:${index}`
}

/**
 * The position `key` names within `name`'s own list, or `null` when `key`
 * belongs to a different list — or names none at all.
 */
export function blockIndexIn(name: string, key: string | null): number | null {
  if (key === null) return null
  const [owner, rawIndex] = key.split(':')
  if (owner !== name) return null
  const index = Number(rawIndex)
  return Number.isInteger(index) ? index : null
}

/**
 * A `string` or `number` field with no shape of its own, drawn as its role
 * says (§5.2) — the one dispatch that still turns on inference rather than on
 * the kind alone, because either kind can be a heading, an eyebrow, meta or
 * plain body text depending on where it sits and what the schema says.
 */
function roleText(
  role: Role | null,
  text: string,
  depth: Depth,
  field: Extract<FieldSpec, { kind: 'string' | 'number' | 'template' | 'plural' }>,
): ReactNode {
  switch (role) {
    case 'heading':
      // `h1` only at the very top: a block's heading is a heading *within* a
      // page, and a document with six `h1`s is one no screen reader can outline.
      return depth === 0 ? <h1 className="qp-h1">{text}</h1> : <h2 className="qp-h2">{text}</h2>
    case 'eyebrow':
      return <p className="qp-eyebrow">{text}</p>
    case 'action':
      // The same check a stored link's `href` is drawn through (§5.4) — a
      // `javascript:` draft previews as inert text, not a working button, and
      // that is also the truth: `links.ts` would refuse to store it.
      return (
        <p className="qp-actions">
          <a className="qp-action" href={keepsThisSite(text) ? text : undefined}>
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
          // Sanitised with the default schema, which is the SDK's
          // `renderMarkdown` pipeline and not a precaution: the pane whose job
          // is to say what a reader will see must not be the one place a
          // `javascript:` link works or a `<script>` survives. `urlTransform`
          // is that same gate with the asset-path resolution after it, so a
          // picture stored as `/d/v1/<slug>/assets/<id>` is drawn from the API
          // rather than from whatever origin this pane happens to sit on.
          <div className="qp-prose">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeSanitize]}
              urlTransform={assetUrlTransform}
            >
              {text}
            </ReactMarkdown>
          </div>
        )
      }
      return <p className="qp-body">{text}</p>
  }
}

/**
 * One field, drawn as its kind says it is shaped (§5.1).
 *
 * Takes the value already resolved at this field — rather than the parent's
 * whole body plus a name to look it up by — so that the memoised wrapper below
 * can decide whether to redraw by comparing exactly the slice this field reads
 * and nothing else: a keystroke in one field must not be a reason to
 * compare, let alone redraw, its nineteen siblings.
 *
 * A `switch` over `FieldSpec['kind']` with no `default`: the union is closed
 * on purpose (`field-spec.ts`), and the point of closing it is that a kind
 * added later fails to compile here rather than falling through to whatever
 * the last `case` happened to be. `roles.ts` already draws its dispatch this
 * way; this is the same discipline applied to drawing rather than to naming.
 */
function Field({
  field,
  role,
  value,
  mode,
  slug,
  depth,
}: {
  field: FieldSpec
  role: Role | null
  value: unknown
  mode: PreviewMode
  slug: string
  depth: Depth
}): ReactNode {
  // A group that carries the SEO role is drawn once, as `SeoCards`, by
  // whoever is hosting this preview — never as ordinary body content. Without
  // this a page showed its own title, description and canonical link twice:
  // once as cards at the top, and again as a heading, a paragraph and a button
  // in the middle of the page.
  if (role === 'hidden' || role === 'seo') return null

  switch (field.kind) {
    // Structure first: these go *into* something rather than drawing a value.
    case 'group':
    case 'component':
      return (
        <section className="qp-group">
          <Fields
            fields={field.fields}
            body={isObject(value) ? value : {}}
            mode={mode}
            slug={slug}
            depth={depth + 1}
          />
        </section>
      )

    case 'blocks': {
      const list = Array.isArray(value) ? value : []
      // An empty list is exactly as much a gap as a missing one — an
      // invisible wrapper `<div>` gives nobody a way to tell "no blocks yet"
      // from "the component forgot to draw here".
      if (list.length === 0) return mode === 'content' ? <EmptyMark field={field} /> : null
      return (
        <div className="qp-blocks">
          {list.map((item, index) => {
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
              // Keyed on this field's own name, not the bare index — a
              // component may declare more than one block list
              // (`simple-schema.ts` permits any number at the root), and two
              // lists both starting at block 0 must not answer to the same
              // click or the same highlight.
              <section className="qp-block" key={index} data-block={blockKey(field.name, index)}>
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

    case 'ref': {
      const key = isObject(value) && typeof value.$ref === 'string' ? value.$ref : null
      // No target is a gap in content mode (§5.3), not quiet muted text
      // that reads as though something had been drawn.
      if (key === null) return mode === 'content' ? <EmptyMark field={field} /> : null
      return <p className="qp-ref">→ {key}</p>
    }

    case 'asset': {
      if (mode === 'placeholder') return <PlaceholderBox field={field} />
      const id = isObject(value) && typeof value[ASSET] === 'string' ? value[ASSET] : null
      if (id === null) return <EmptyMark field={field} />
      return <AssetMark slug={slug} id={id} field={field} use={assetUseOf(value)} />
    }

    case 'richtext': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return (
        <div className="qp-prose">
          <RichText html={String(value)} />
        </div>
      )
    }

    case 'code': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return (
        <pre className="qp-code">
          <code>{String(value)}</code>
        </pre>
      )
    }

    case 'link': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      const label = isObject(value) && typeof value.label === 'string' ? value.label : 'Learn more'
      const rawHref = isObject(value) && typeof value.href === 'string' ? value.href : undefined
      // The same allow-list a stored rich-text link is drawn through — a
      // `javascript:` draft previews as inert text, not a working button.
      const href = rawHref !== undefined && keepsThisSite(rawHref) ? rawHref : undefined
      return (
        <p className="qp-actions">
          <a className="qp-action" href={href}>
            {label}
          </a>
        </p>
      )
    }

    case 'array': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      const items = Array.isArray(value) ? value : []
      return (
        <ul className="qp-chips">
          {items.map((item, index) => (
            <li key={index}>{String(item)}</li>
          ))}
        </ul>
      )
    }

    case 'boolean': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      // `true` and `false` must not draw the identical pill — a preview
      // that shows the same pill either way is lying about the one thing a
      // boolean can say. Chosen treatment: `true` draws the pill, `false`
      // draws nothing, matching how an unset flag usually reads on a real
      // page — its absence, not a label contradicting it.
      return value === true ? (
        <p className="qp-meta">
          <span className="qp-pill">{field.label}</span>
        </p>
      ) : null
    }

    case 'number': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return roleText(role, String(value), depth, field)
    }

    case 'string': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return roleText(role, String(value), depth, field)
    }

    // As written, braces and all: which values fill it in is the page's
    // business, and the placeholders are what an author is checking here.
    case 'template': {
      if (value === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return roleText(role, String(value), depth, field)
    }

    // By its `other` form, the one form every locale has — the preview draws
    // one sentence, and picking a count to choose a form by would be guessing
    // at a number the page has not supplied.
    case 'plural': {
      const other = isObject(value) && typeof value.other === 'string' ? value.other : undefined
      if (other === undefined) return mode === 'content' ? <EmptyMark field={field} /> : null
      return roleText(role, other, depth, field)
    }
  }

  // The closed union's whole purpose (design §5.1): a `FieldSpec` kind added
  // later must fail to compile here until somebody decides how it is drawn.
  // The switch alone does not do that — `ReactNode` includes `undefined`, so a
  // fallthrough silently returns nothing. This is what makes the guarantee real.
  const unhandled: never = field
  return unhandled
}

/**
 * `Field`, redrawn only when what it actually reads has changed.
 *
 * Keyed on the resolved `value` rather than on the parent's body, so a
 * keystroke in one field of a twenty-field page compares — and, failing
 * `sameContent`, redraws — that one field alone. This is the memoisation
 * `preview-pane.tsx` used to do by giving each top-level field its own
 * `RenderedPreview` call; moved here because splitting the field list at
 * that boundary reset `rolesIn`'s heading state per field, turning every plain
 * string on a document into an `h1`. Living inside `Fields`, where `rolesIn`
 * runs once over the whole sibling list, the same performance costs nothing in
 * correctness.
 */
const MemoField = memo(
  Field,
  (prev, next) =>
    prev.field === next.field &&
    prev.role === next.role &&
    prev.mode === next.mode &&
    prev.slug === next.slug &&
    prev.depth === next.depth &&
    sameContent(prev.value, next.value),
)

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
        <MemoField
          key={field.name}
          field={field}
          role={role}
          value={valueAt(body, field.name)}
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
 *
 * Called once over the whole field list by both the live pane and the
 * builder's Preview tab — a caller that split the list to memoise a slice
 * of it would be splitting `rolesIn`'s heading rule along with it, since "the
 * first plain string" is a fact about the whole sibling list and not about any
 * one field. `Fields` above does that memoisation internally, per field, so
 * there is no reason for a caller to reach for a second copy of it.
 */
export function RenderedPreview({ fields, body, mode, slug }: RenderedPreviewProps): ReactNode {
  return (
    <article className="qp-root">
      <Fields fields={fields} body={body} mode={mode} slug={slug} depth={0} />
    </article>
  )
}
