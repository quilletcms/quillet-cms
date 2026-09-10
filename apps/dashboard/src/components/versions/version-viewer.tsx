import { readOnlyLabel } from '@/components/editor/content-label'
import { DocumentBody } from '@/components/editor/document-body'
import { serialiseContent } from '@/components/editor/use-document-draft'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import type { DocumentType } from '@/api/hooks/documents'
import type { components } from '@/api/schema'

type VersionView = components['schemas']['VersionView']

interface VersionViewerProps {
  version: VersionView
  /** The document's type, which decides which editor draws the body. */
  type: DocumentType
  /** The version the draft is at, so the banner can say what this is not. */
  head: number | null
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
 */
export function VersionViewer({
  version,
  type,
  head,
  onBack,
  onRestore,
  restoring,
}: VersionViewerProps) {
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
          <Button size="sm" disabled={restoring} onClick={onRestore}>
            Restore as new draft
          </Button>
        </span>
      </Banner>

      <DocumentBody
        type={type}
        value={serialiseContent(type, version.content)}
        readOnly
        label={readOnlyLabel(`v${version.number}`)}
      />
    </div>
  )
}
