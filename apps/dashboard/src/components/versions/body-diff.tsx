import { useEffect, useRef } from 'react'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { MergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { codeTheme } from '@/components/editor/code-theme'
import { contentLabel, readOnlyExtension } from '@/components/editor/content-label'
import { useIsDark } from '@/lib/theme'
import type { DocumentType } from '@/api/hooks/documents'
import type { Extension } from '@codemirror/state'

/** One half of the comparison: what it is called, and what it holds. */
export interface BodySide {
  /** The environment and version this body came from, as a person reads it. */
  label: string
  /** The body itself — a string for `md` and `text`, a value for `json`. */
  body: unknown
  /**
   * What to say instead of drawing a pane, when there is no body on this side.
   *
   * Only read when `body` is `null`, because `null` is also a perfectly good
   * JSON document: a side is absent when the caller says so in words, never
   * because of what is in it.
   */
  absent?: string
}

interface BodyDiffProps {
  left: BodySide
  right: BodySide
  /** Which language the two bodies are highlighted as. */
  type: DocumentType
}

/**
 * Two bodies of one key, side by side (§9.4).
 *
 * `@codemirror/merge`'s `MergeView` rather than a text-diff library and a
 * renderer written for it: the renderer is what `MergeView` already is, and it
 * is the editor's own family — the same `@codemirror/state` and
 * `@codemirror/view` the editor pins — so the two surfaces cannot end up with
 * two CodeMirrors in one bundle.
 *
 * Read-only on both sides, deliberately. A diff is a statement about what a
 * promotion *would* do; editing one half of it would be editing a document
 * from a screen that is not the editor, against a version that is not the head.
 *
 * Used by the Promote screen's row and by the version viewer's "Compare with
 * draft" (§9.9), which is the whole reason it is a component and not a
 * function of the promote screen: the two places that show two bodies of one
 * key show them one way.
 */
export function BodyDiff({ left, right, type }: BodyDiffProps) {
  const isDark = useIsDark()
  // A side with nothing in it has nothing to diff against, so the pair stops
  // being a merge view and becomes two panes — one of which is a sentence.
  const solo = absent(left) || absent(right)

  return (
    <div
      // Named as the pair it is: the two panes are one statement about one key,
      // and a screen reader that met them as two unrelated text boxes would
      // have to infer the comparison from the fact that they are adjacent.
      role="group"
      aria-label={`${left.label} compared with ${right.label}`}
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="flex flex-col gap-1 lg:flex-row">
        <p className="text-xs font-medium text-on-muted lg:flex-1">{left.label}</p>
        <p className="text-xs font-medium text-on-muted lg:flex-1">{right.label}</p>
      </div>

      {solo ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
          <SoloPane side={left} type={type} isDark={isDark} />
          <SoloPane side={right} type={type} isDark={isDark} />
        </div>
      ) : (
        <Merge left={left} right={right} type={type} isDark={isDark} />
      )}
    </div>
  )
}

/** Whether this side is missing rather than empty — which only the caller knows. */
function absent(side: BodySide): boolean {
  return side.body === null && side.absent !== undefined
}

/**
 * The bytes a side is drawn as.
 *
 * Pretty-printed rather than compact for a `json` body, because the two halves
 * are compared by eye and line by line: a diff of two single-line objects is a
 * diff of one line, which says only that something changed.
 */
function bodyText(body: unknown): string {
  if (typeof body === 'string') return body
  // A value with no JSON form stringifies to `undefined`, which is not a
  // document; an empty one is.
  return JSON.stringify(body, null, 2) ?? ''
}

/**
 * The language, the colours and the refusal — the same three the editor mounts.
 *
 * Shared with `json-editor.tsx` and `markdown-editor.tsx` rather than spelled
 * again, so a body reads here exactly as it reads where it is written: the same
 * grammar, the same `codeTheme` out of the same `styles.css` tokens.
 */
function paneExtensions(type: DocumentType, isDark: boolean, label: string): Extension[] {
  return [
    ...(type === 'json' ? [json()] : type === 'md' ? [markdown()] : []),
    codeTheme(isDark),
    contentLabel(label),
    // As in the JSON editor: a line wider than its pane would otherwise be a
    // region reachable with a pointer and not with a keyboard — and here the
    // panes are half as wide, so it happens twice as easily.
    EditorView.lineWrapping,
  ]
}

/**
 * The two panes, aligned and marked, in the one element `MergeView` owns.
 *
 * Built in an effect and destroyed on the way out, because `MergeView` writes
 * its own DOM: React is given an empty box to put it in and never reaches
 * inside it. The whole view is rebuilt when either body changes, which is what
 * a body changing *means* here — a different version was picked, not a
 * keystroke.
 *
 * Read-only as two facets rather than as `readOnlyExtension`: that one also
 * makes each editor's own scroller a tab stop, and inside a merge view the
 * scrolling element is the outer box below, so the tab stop belongs there.
 */
function Merge({
  left,
  right,
  type,
  isDark,
}: {
  left: BodySide
  right: BodySide
  type: DocumentType
  isDark: boolean
}) {
  const host = useRef<HTMLDivElement | null>(null)
  const leftText = bodyText(left.body)
  const rightText = bodyText(right.body)
  const leftLabel = left.label
  const rightLabel = right.label

  useEffect(() => {
    const parent = host.current
    if (!parent) return
    const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false)]
    const view = new MergeView({
      a: { doc: leftText, extensions: [paneExtensions(type, isDark, leftLabel), readOnly] },
      b: { doc: rightText, extensions: [paneExtensions(type, isDark, rightLabel), readOnly] },
      parent,
      // What the person came to see: the changed lines marked in the gutter and
      // the changed text inside them.
      highlightChanges: true,
      gutter: true,
      // Long agreeing stretches folded away. A promotion is usually a small
      // edit to a large body, and the alternative is scrolling through the
      // part that is not the answer to find the part that is.
      collapseUnchanged: { margin: 3, minSize: 4 },
    })
    return () => view.destroy()
  }, [leftText, rightText, leftLabel, rightLabel, type, isDark])

  return (
    <div
      ref={host}
      // The scrolling box, and therefore the tab stop: `.cm-mergeView` hands
      // each editor's own scroller `overflow-y: visible`, so this is the only
      // element a long diff can be scrolled in (axe
      // `scrollable-region-focusable`, WCAG 2.1.1).
      tabIndex={0}
      className="min-h-0 flex-1 overflow-auto rounded-lg border text-sm [&_.cm-mergeViewEditors]:flex-col lg:[&_.cm-mergeViewEditors]:flex-row"
    />
  )
}

/**
 * One side on its own: the body, or the sentence that says there is none.
 *
 * The sentence is the whole point of the branch. An empty editor and a document
 * that is genuinely empty look exactly the same, so a key that does not exist
 * in the target yet would otherwise be drawn as one that exists and is blank
 * (§9.4).
 */
function SoloPane({ side, type, isDark }: { side: BodySide; type: DocumentType; isDark: boolean }) {
  const host = useRef<HTMLDivElement | null>(null)
  const missing = absent(side)
  const text = bodyText(side.body)
  const label = side.label

  useEffect(() => {
    const parent = host.current
    if (!parent || missing) return
    const view = new EditorView({
      doc: text,
      extensions: [paneExtensions(type, isDark, label), readOnlyExtension],
      parent,
    })
    return () => view.destroy()
  }, [missing, text, label, type, isDark])

  if (missing) {
    return (
      <p className="flex min-h-0 flex-1 items-center justify-center rounded-lg border p-4 text-center text-sm text-on-muted">
        {side.absent}
      </p>
    )
  }

  return <div ref={host} className="min-h-0 flex-1 overflow-auto rounded-lg border text-sm" />
}
