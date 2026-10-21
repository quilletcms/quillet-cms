import { isApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { readOnlyLabel } from './content-label'
import { DocumentBody } from './document-body'
import { FallbackBadge } from './fallback-badge'
import { serialise } from './use-document-draft'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

interface NotTranslatedProps {
  slug: string
  env: string
  /** The locale that has no document — never the project's default. */
  locale: string
  defaultLocale: string
  /** The default locale's document: the only one that exists under this key. */
  source: DocumentView
  /** Re-reads the locale, once there is something under it to read. */
  onStarted: () => void
}

/**
 * A document that exists, in a locale nobody has written yet (spec §4.9).
 *
 * Not an error page, which is what a bare 404 would make it: the key is real,
 * the content is real, and a reader asking for this locale is already being
 * served the default. So the screen shows what they are being served, and
 * offers the one thing worth doing about it.
 *
 * Every type starts empty, whatever its shape. A `json` document starts as `{}`,
 * which puts every one of its fields on the inherited list until a translator
 * writes it: that list is the one thing the locale switcher is for (spec §4.9,
 * §9.1), and it is measured against what this document holds. Seeding the copy
 * from the default locale would fill in every field, empty `_meta.fallbacks`,
 * and leave delivery, the inherited panel and `quillet diff` all reporting a
 * document as translated that nobody has read. Copying is also the irreversible
 * direction — a translator can delete fields they did not write, but nothing
 * would tell them which ones those were. For `md` and `text` the same rule
 * reads as a whole document falling back rather than a set of fields: a page
 * copied wholesale reads as finished, in the wrong language, with a version
 * history that says somebody wrote it.
 *
 * Nothing else from the page bar is offered here. There is no draft to save and
 * no metadata to edit until the document exists; the locale switcher stays,
 * because this is the screen a person most often arrives at by mistake.
 */
export function NotTranslated({
  slug,
  env,
  locale,
  defaultLocale,
  source,
  onStarted,
}: NotTranslatedProps) {
  const put = usePutDocument(slug, env)
  const structured = source.type === 'json'

  // `mutate` rather than `mutateAsync`: the only thing to do with a failure is
  // to say so, which the banner below already does from `put.error`, and an
  // awaited call would leave a rejected promise for nobody to catch.
  function start() {
    put.mutate(
      {
        key: source.key,
        locale,
        body: {
          type: source.type,
          content: structured ? {} : '',
          // The metadata comes along: an untitled document shows as its key,
          // and the order and tags are about where the document sits rather
          // than about its language. `searchable` only where the document
          // itself set it — copying a resolved value would pin what it was
          // inheriting.
          title: source.title,
          order: source.order,
          tags: source.tags,
          searchable: source.searchableSource === 'document' ? source.searchable : null,
          message: `Started from ${defaultLocale}`,
        },
      },
      { onSuccess: onStarted },
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-6">
        <h1 className="font-heading text-base font-medium">{copy.noTranslationYet(locale)}</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Readers asking for {locale} are being served the {defaultLocale} document below.
        </p>
        <Button className="mt-1" disabled={put.isPending} onClick={start}>
          {`Start the ${locale} translation`}
        </Button>
        <p className="max-w-prose text-xs text-muted-foreground">
          {structured
            ? `It starts as {}: every field is shown as inherited from ${defaultLocale} until you write it, so you can see exactly what is untranslated.`
            : `It starts empty: the whole document falls back to ${defaultLocale} until you write it.`}
        </p>
        {put.isError ? (
          <Banner tone="error" title="Could not start the translation">
            {isApiError(put.error) ? put.error.message : copy.somethingWentWrong}
          </Banner>
        ) : null}
      </div>

      {/* The per-field badge has no field to sit on when the whole document
          is what is inherited, so the read-only body carries it instead: the
          same icon-plus-words marking (spec §9.4) for the same fact. A
          structured document says it field by field in the inherited panel
          once the translation is started, and until then the offer above says
          it in prose. */}
      {structured ? null : (
        <div className="flex items-center gap-2">
          <FallbackBadge locale={locale} defaultLocale={defaultLocale} scope="document" />
        </div>
      )}

      {/* The default locale's own document, under its own key: what is being
          read here is that body, so that is the document whose mode is
          remembered. Never expanded — a read-only body has no toolbar to
          expand from. */}
      <DocumentBody
        type={source.type}
        value={serialise(source)}
        readOnly
        label={readOnlyLabel(defaultLocale)}
        slug={slug}
        documentKey={source.key}
        locale={defaultLocale}
        expanded={false}
        onExpandedChange={() => {}}
      />
    </div>
  )
}
