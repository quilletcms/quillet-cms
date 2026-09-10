import { isApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { readOnlyLabel } from './content-label'
import { DocumentBody } from './document-body'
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
 * Structured content is copied across, prose is not. A `json` document is a set
 * of fields with somewhere to put a translation of each, and starting from the
 * default locale means translating in place instead of retyping the shape. A
 * Markdown or text document copied wholesale is a page that reads as finished,
 * in the wrong language, with a version history that says somebody wrote it —
 * and the reader it hides from is the one the fallback was already serving
 * correctly.
 *
 * Nothing else from the top bar is offered here. There is no draft to save and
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
          content: structured ? source.content : '',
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
          {`Start ${locale} translation from ${defaultLocale}`}
        </Button>
        <p className="max-w-prose text-xs text-muted-foreground">
          {structured
            ? `The ${defaultLocale} fields are copied across, so you can translate them in place.`
            : `It starts empty: copying the ${defaultLocale} prose would leave a document that looks translated when it is not.`}
        </p>
        {put.isError ? (
          <Banner tone="error" title="Could not start the translation">
            {isApiError(put.error) ? put.error.message : copy.somethingWentWrong}
          </Banner>
        ) : null}
      </div>

      <DocumentBody
        type={source.type}
        value={serialise(source)}
        readOnly
        label={readOnlyLabel(defaultLocale)}
      />
    </div>
  )
}
