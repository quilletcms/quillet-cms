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
    <div className="flex items-center gap-2 text-xs">
      <span
        className={
          over
            ? 'font-medium tabular-nums text-amber-700 dark:text-amber-400'
            : 'tabular-nums text-muted-foreground'
        }
      >
        {length} / {limit}
      </span>
      {over ? (
        <span role="status" className="text-amber-700 dark:text-amber-400">
          May be cut off in search results.
        </span>
      ) : null}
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
    return <p className="text-muted-foreground">{documentKey}</p>
  }
  return <p className={className}>{seo.title}</p>
}

/** The social image, fetched by id — `undefined` while loading, a box either way. */
function SocialImage({ slug, id }: { slug: string; id: string | null }) {
  const asset = useAsset(slug, id ?? '', { enabled: id !== null })
  if (id === null) return null
  if (asset.isError || asset.data === undefined) {
    return <div className="h-20 w-32 shrink-0 rounded bg-muted" aria-hidden="true" />
  }
  return (
    <img
      src={asset.data.url}
      alt={asset.data.alt || 'Social image'}
      className="h-20 w-32 shrink-0 rounded border object-cover"
    />
  )
}

/**
 * How a page will look in a search result, and shared to social media (§6).
 *
 * Draws with any subset of the five present: §3.4 makes SEO schema rather
 * than columns, so nothing here may assume a field the schema left out.
 */
export function SeoCards({ seo, documentKey, slug }: SeoCardsProps): ReactNode {
  const url = displayUrl(seo, documentKey)
  const domain = domainOf(url)

  return (
    <div className="flex flex-col gap-4">
      <section
        data-tone={seo.noIndex ? 'excluded' : undefined}
        className="flex flex-col gap-2 rounded-lg border p-4 data-[tone=excluded]:opacity-70"
      >
        <h3 className="text-xs font-medium text-muted-foreground">Google result</h3>
        <div className="flex flex-col gap-0.5">
          <p className="text-sm text-muted-foreground">{url}</p>
          <TitleSlot
            seo={seo}
            documentKey={documentKey}
            className="text-lg text-blue-700 dark:text-blue-400"
          />
          <p className="text-sm text-muted-foreground">{seo.description}</p>
        </div>
        {seo.noIndex ? (
          <p className="text-sm font-medium text-muted-foreground">Excluded from search results.</p>
        ) : null}
        <div className="flex flex-col gap-1 border-t pt-2">
          <Counter value={seo.title} limit={SEO_TITLE_LIMIT} />
          <Counter value={seo.description} limit={SEO_DESCRIPTION_LIMIT} />
        </div>
      </section>

      <section className="flex gap-3 rounded-lg border p-4">
        <SocialImage slug={slug} id={seo.ogImage} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-xs tracking-wide text-muted-foreground uppercase">{domain}</p>
          <TitleSlot seo={seo} documentKey={documentKey} className="text-sm font-medium" />
          <p className="text-xs text-muted-foreground">{seo.description}</p>
        </div>
      </section>
    </div>
  )
}
