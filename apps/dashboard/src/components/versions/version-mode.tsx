import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ApiError, bodyErrorMessage } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { useVersions } from '@/api/hooks/publishing'
import { TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { HistorySheet } from './history-sheet'
import { VersionViewer } from './version-viewer'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

interface VersionModeProps {
  slug: string
  env: string
  doc: DocumentView
  /** The version the address asked for; it may not exist. */
  version: number
  /** Re-reads the document, so a restore lands before the editor returns. */
  refetch: () => Promise<{ data?: DocumentView }>
  /**
   * What the list of past versions is called on this screen.
   *
   * The builder calls it **Versions** — its own sheet, and the library row that
   * links here — so a component's past version must not arrive under a page bar
   * that calls the same list History.
   */
  historyLabel?: string
}

/**
 * The document page while `?version=` is in the address (spec §9.1).
 *
 * A branch rather than a mode inside the editor: there is no draft here, so
 * there is nothing to save, nothing to guard against losing, and no metadata
 * form — and the surest way to keep all three of those true is for none of them
 * to be mounted. Getting to this screen with unsaved work is the ordinary
 * unsaved-changes decision on the way in, which the editor already makes.
 *
 * The history is read with `bodies`, which the sheet does not ask for: this is
 * the screen that shows the text of a past version, so the list it picks from
 * has to be the one that carries it.
 */
export function VersionMode({ slug, env, doc, version, refetch, historyLabel }: VersionModeProps) {
  const navigate = useNavigate()
  const versions = useVersions(slug, env, doc.key, doc.locale, { bodies: true })
  const put = usePutDocument(slug, env)
  // Why the last restore was refused, and of which version. Held here rather
  // than read off the mutation, because a mutation's error outlives the screen
  // it happened on: viewing another version is walking away from the refusal,
  // and it must not be waiting there when the person arrives.
  const [refusal, setRefusal] = useState<{ version: number; message: string } | null>(null)
  if (refusal !== null && refusal.version !== version) setRefusal(null)

  const backToDraft = () =>
    void navigate({ to: '.', search: (previous) => ({ ...previous, version: undefined }) })

  const found = versions.items.find((candidate) => candidate.number === version)

  /**
   * Restoring writes the old bytes as a new version — the API has no way to
   * move a document back to a version, and would be wrong to have one: the
   * history is what happened, and rewinding it would delete the record that a
   * change was ever made.
   *
   * The metadata comes from the document rather than the version, because a
   * version is content: the title, order and tags a document has now are still
   * the ones it has after old words are put back into it.
   */
  function restore() {
    if (!found) return
    setRefusal(null)
    put.mutate(
      {
        key: doc.key,
        locale: doc.locale,
        body: {
          type: doc.type,
          content: found.content,
          title: doc.title,
          order: doc.order,
          tags: doc.tags,
          searchable: doc.searchableSource === 'document' ? doc.searchable : null,
          message: `Restored v${found.number}`,
        },
      },
      {
        // The specific sentence, led by the field it is about: the envelope's
        // own message is the generic one, and there is no editor here to put
        // a field's message under.
        onError: (error) => setRefusal({ version: found.number, message: bodyErrorMessage(error) }),
        onSuccess: async () => {
          // Before the address changes, not after: the editor reads the
          // document once when it mounts, and mounting it on the version this
          // restore replaced would show the old text as an unsaved edit.
          await refetch()
          backToDraft()
        },
      },
    )
  }

  const back = (
    <Button variant="outline" onClick={backToDraft}>
      Back to draft
    </Button>
  )

  return (
    <>
      <TopBarActions>
        <HistorySheet
          slug={slug}
          env={env}
          documentKey={doc.key}
          locale={doc.locale}
          viewing={version}
          label={historyLabel}
        />
      </TopBarActions>

      {versions.isPending ? (
        <LoadingState label="Loading the history" rows={4} />
      ) : versions.isError ? (
        <ErrorState error={versions.error} onRetry={() => void versions.refetch()} action={back} />
      ) : !found ? (
        <ErrorState
          // The history loaded and this number is not in it, which is a fact
          // about the address rather than about the request. Said in the same
          // shape as any other failure, because to the person reading it is
          // one: a screen that could not show what they asked for. Trying
          // again is not idle — a version list read a while ago can be short.
          error={
            new ApiError(404, 'not_found', `There is no version ${version} of this document.`, {})
          }
          onRetry={() => void versions.refetch()}
          action={back}
        />
      ) : (
        <>
          {refusal === null ? null : (
            <Banner tone="error" title="Could not restore this version">
              {refusal.message}
            </Banner>
          )}
          <VersionViewer
            version={found}
            type={doc.type}
            head={doc.version}
            draft={doc.content}
            onBack={backToDraft}
            onRestore={restore}
            restoring={put.isPending}
          />
        </>
      )}
    </>
  )
}
