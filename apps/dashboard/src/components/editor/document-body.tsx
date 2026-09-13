import { lazy, Suspense, type ReactNode } from 'react'
import { TextEditor } from './text-editor'
import { LoadingState } from '@/components/states/loading-state'
import type { JsonEditorApi } from './json-editor'
import type { DocumentType } from '@/api/hooks/documents'
import type { Problem } from '@/lib/json-schema-problems'

/**
 * The two editors that carry a language with them, fetched only for a document
 * that is written in it: CodeMirror's Markdown grammar and the Markdown
 * renderer together are larger than the rest of the dashboard, and a person
 * opening a JSON document has no use for either. The plain-text editor is a
 * `<textarea>` and is not worth a request of its own.
 */
const JsonEditor = lazy(async () => ({
  default: (await import('./json-editor')).JsonEditor,
}))
const MarkdownEditor = lazy(async () => ({
  default: (await import('./markdown-editor')).MarkdownEditor,
}))

/** What a read-only body does with the callbacks it will never call. */
const IGNORE = () => {}

interface DocumentBodyProps {
  type: DocumentType
  value: string
  onChange?: (value: string) => void
  /** JSON only: the parse, every time the text changes. */
  onValidity?: (valid: boolean, parsed?: unknown) => void
  /** Shown rather than edited — the default locale beside an untranslated one. */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
  /** JSON only: what its schema says is wrong with it, marked in the text. */
  diagnostics?: Problem[]
  /** JSON only: handed the editor's remote control, and `null` on the way out. */
  onEditorReady?: (api: JsonEditorApi | null) => void
  /**
   * JSON only: extra buttons for the editor's toolbar (spec §9.6).
   *
   * Only there, and not passed on to the other two editors: what the tools do
   * is write JSON into the text, and there is no such thing in a Markdown or a
   * plain-text body.
   */
  tools?: ReactNode
}

/**
 * A document's body, in the editor its type calls for.
 *
 * One place where a type becomes an editor, because there are two screens that
 * have to agree about it: the editor proper, and the not-yet-translated screen
 * that shows the default locale read-only. A second `switch` somewhere else is
 * how a document ends up looking like Markdown on one screen and plain text on
 * the other.
 */
export function DocumentBody({
  type,
  value,
  onChange = IGNORE,
  onValidity = IGNORE,
  readOnly,
  label,
  diagnostics,
  onEditorReady,
  tools,
}: DocumentBodyProps) {
  return (
    <Suspense fallback={<LoadingState label="Loading the editor" rows={4} />}>
      {type === 'json' ? (
        <JsonEditor
          value={value}
          onChange={onChange}
          onValidity={onValidity}
          readOnly={readOnly}
          label={label}
          diagnostics={diagnostics}
          onReady={onEditorReady}
          tools={tools}
        />
      ) : type === 'md' ? (
        <MarkdownEditor value={value} onChange={onChange} readOnly={readOnly} label={label} />
      ) : (
        <TextEditor value={value} onChange={onChange} readOnly={readOnly} label={label} />
      )}
    </Suspense>
  )
}
