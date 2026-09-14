import type { ReactNode } from 'react'
import { useAsset } from '@/api/hooks/assets'
import { SEO_DESCRIPTION_LIMIT, SEO_TITLE_LIMIT, type Seo } from '@/lib/preview/seo'

export interface SeoCardsProps {
  seo: Seo
  /** The document's own key: the fallback URL, and the fallback title slot. */
  documentKey: string
  /** The project the social image (`ogImage`) is fetched from. */
  slug: string
}

/**
 * The URL line a search result shows — `canonical` with its scheme stripped
 * (a result never shows `https://`), or `example.com/<documentKey>` where
 * there is none (§6: there is no project site-URL setting, and this task does
 * not add one).
 */
function displayUrl(seo: Seo, documentKey: string): string {
  return seo.canonical === null
    ? `example.com/${documentKey}`
    : seo.canonical.replace(/^https?:\/\//, '')
}

/** The bare host, for the Open Graph card's small domain line. */
function domainOf(url: string): string {
  return url.split('/')[0] ?? url
}

/**
 * `48 / 60`, past the limit gaining the dashboard's own stale-warning
 * treatment (`publish-controls.tsx`'s amber, the one other place a count is a
 * caution rather than a refusal) — never a blocked save (design §6): the
 * schema's own `maxLength` is the only hard limit there is.
 */
function Counter({ value, limit }: { value: string | null; limit: number }) {
  const length = value?.length ?? 0
  const over = length > limit
  return (
    <div className="qp-seo-counter">
      <span className={over ? 'qp-seo-count-over' : 'qp-seo-count'}>
        {length} / {limit}
      </span>
      {/* Rendered whenever there is a count, and always with the same DOM
          node: a live region mounted at the same moment its text appears is
          announced unreliably — a person only hears it if the screen reader
          happened to already be watching that spot in the tree. Present from
          the start with an empty announcement, it is a change to an existing
          node either way. */}
      <span role="status" className="qp-seo-warn">
        {over ? 'May be cut off in search results.' : ''}
      </span>
    </div>
  )
}

/** The title slot: what was typed, or the document key, muted (design §6). */
function TitleSlot({
  seo,
  documentKey,
  className,
}: {
  seo: Seo
  documentKey: string
  className: string
}) {
  if (seo.title === null) {
    return <p className="qp-seo-muted">{documentKey}</p>
  }
  return <p className={className}>{seo.title}</p>
}

/** The social image, fetched by id — `undefined` while loading, a box either way. */
function SocialImage({ slug, id }: { slug: string; id: string | null }) {
  const asset = useAsset(slug, id ?? '', { enabled: id !== null })
  if (id === null) return null
  if (asset.isError || asset.data === undefined) {
    return <div className="qp-seo-og-image qp-seo-og-image-empty" aria-hidden="true" />
  }
  return (
    <img src={asset.data.url} alt={asset.data.alt || 'Social image'} className="qp-seo-og-image" />
  )
}

/**
 * How a page will look in a search result, and shared to social media (§6).
 *
 * Draws with any subset of the five present: §3.4 makes SEO schema rather
 * than columns, so nothing here may assume a field the schema left out.
 *
 * Styled with `qp-seo-*` classes rather than the dashboard's own Tailwind
 * (I1): both call sites (`preview-pane.tsx`, `preview-tab.tsx`) portal these
 * cards into the sandboxed preview frame, whose only stylesheet is
 * `preview.css` — Tailwind's utility classes never reach in, so a card styled
 * with them drew with no border, no muted grey, no amber warning and an
 * `ogImage` at its natural size rather than the fixed box design §6 shows.
 */
export function SeoCards({ seo, documentKey, slug }: SeoCardsProps): ReactNode {
  const url = displayUrl(seo, documentKey)
  const domain = domainOf(url)

  return (
    <div className="qp-seo">
      <section data-tone={seo.noIndex ? 'excluded' : undefined} className="qp-seo-card">
        <h3 className="qp-seo-label">Google result</h3>
        <div className="qp-seo-lines">
          <p className="qp-seo-url">{url}</p>
          <TitleSlot seo={seo} documentKey={documentKey} className="qp-seo-title-google" />
          <p className="qp-seo-desc">{seo.description}</p>
        </div>
        {seo.noIndex ? <p className="qp-seo-excluded">Excluded from search results.</p> : null}
        <div className="qp-seo-counters">
          <Counter value={seo.title} limit={SEO_TITLE_LIMIT} />
          <Counter value={seo.description} limit={SEO_DESCRIPTION_LIMIT} />
        </div>
      </section>

      <section className="qp-seo-card qp-seo-og">
        <SocialImage slug={slug} id={seo.ogImage} />
        <div className="qp-seo-og-body">
          <p className="qp-seo-domain">{domain}</p>
          <TitleSlot seo={seo} documentKey={documentKey} className="qp-seo-title-og" />
          <p className="qp-seo-desc">{seo.description}</p>
        </div>
      </section>
    </div>
  )
}
