import { lazy, Suspense, useState } from 'react'
import { readOnlyLabel } from '@/components/editor/content-label'
import { DocumentBody } from '@/components/editor/document-body'
import { serialiseContent } from '@/components/editor/use-document-draft'
import { Banner } from '@/components/states/banner'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { DocumentType } from '@/api/hooks/documents'
import type { components } from '@/api/schema'

type VersionView = components['schemas']['VersionView']

/**
 * Behind a `lazy()` for the reason `document-body.tsx` puts the editors behind
 * one: `BodyDiff` carries `@codemirror/merge` and a language grammar, and this
 * component is on the documents route whether or not anybody presses Compare.
 */
const BodyDiff = lazy(async () => ({
  default: (await import('./body-diff')).BodyDiff,
}))

interface VersionViewerProps {
  version: VersionView
  /** The document's type, which decides which editor draws the body. */
  type: DocumentType
  /** The version the draft is at, so the banner can say what this is not. */
  head: number | null
  /**
   * The draft's own body, to compare this version against (§9.9).
   *
   * Handed in rather than fetched: the screen above already holds the document
   * this version belongs to, and asking the API a second time for bytes that
   * are already in memory would make a toggle into a request.
   */
  draft: unknown
  /** Leaves the past behind: the same document without `?version=`. */
  onBack: () => void
  /** Appends this content as a new version and returns to the draft. */
  onRestore: () => void
  restoring: boolean
}

/**
 * One past version of a document, on the screen the document lives on
 * (spec §9.1).
 *
 * Read-only in the strong sense — the editor refuses keystrokes and gives up
 * its `contenteditable`, and it is named for what it is, so nobody is offered a
 * text field that silently throws away what they type into it.
 *
 * There is no Save, because there is nothing here to save: a version is
 * immutable, and the only way it becomes the document again is by being written
 * on top of it. That is what Restore does, and it is why the button says "as
 * new draft" — history gains a version, it never loses one.
 *
 * "Compare with draft" is the same `BodyDiff` the Promote screen draws (§9.9).
 * A toggle rather than a second screen: the question it answers — is this worth
 * restoring — is asked while looking at the version, and an answer that cost a
 * navigation is one people would rather guess at.
 */
export function VersionViewer({
  version,
  type,
  head,
  draft,
  onBack,
  onRestore,
  restoring,
}: VersionViewerProps) {
  const [comparing, setComparing] = useState(false)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <Banner tone="info">
        <span className="flex flex-wrap items-center gap-3">
          {head === null
            ? `Viewing v${version.number}.`
            : `Viewing v${version.number} — the current draft is v${head}`}
          <Button variant="outline" size="sm" onClick={onBack}>
            Back to draft
          </Button>
          {head === null ? null : (
            <Button
              variant="outline"
              size="sm"
              // A toggle rather than a button whose name changes under the
              // pointer: the control does one thing, and `aria-pressed` is what
              // says whether it is currently doing it.
              aria-pressed={comparing}
              onClick={() => setComparing((on) => !on)}
            >
              {copy.promote.compareWithDraft}
            </Button>
          )}
          <Button size="sm" disabled={restoring} onClick={onRestore}>
            Restore as new draft
          </Button>
        </span>
      </Banner>

      {comparing ? (
        <Suspense fallback={<LoadingState label="Loading the comparison" rows={4} />}>
          <BodyDiff
            type={type}
            left={{ label: `v${version.number}`, body: version.content }}
            right={{ label: 'Draft', body: draft }}
          />
        </Suspense>
      ) : (
        <DocumentBody
          type={type}
          value={serialiseContent(type, version.content)}
          readOnly
          label={readOnlyLabel(`v${version.number}`)}
        />
      )}
    </div>
  )
}
