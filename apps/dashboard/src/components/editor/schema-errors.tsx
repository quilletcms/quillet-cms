import { useId } from 'react'
import { problemLabel, type Problem } from '@/lib/json-schema-problems'

interface SchemaErrorsProps {
  problems: Problem[]
  /** Asked to go to the field a row is about. */
  onSelect: (problem: Problem) => void
}

/**
 * What the schema says is wrong with the body, under the editor holding it.
 *
 * A list as well as the markers in the text because a marker is only visible
 * where the text is: a body of two hundred lines can be refused for a field
 * that is scrolled out of view, and the count is the one thing that has to be
 * readable without hunting. Each row goes to its marker, which is what makes
 * the list a way *into* the document rather than a report about it.
 *
 * Nothing at all when there is nothing wrong — not an empty list saying so. The
 * editor is the screen; a permanent panel announcing its own emptiness is a
 * line of chrome that has to be scrolled past for ever.
 *
 * The count is a live region and the rows are not — the same division the New
 * schema dialog's list makes, because the two lists are the same thing on two
 * screens and they should not behave differently. The count is what changes as
 * somebody types and what is worth hearing; announcing fifty rows on every
 * keystroke is how a screen reader makes an editor unusable.
 */
export function SchemaErrors({ problems, onSelect }: SchemaErrorsProps) {
  const headingId = useId()
  if (problems.length === 0) return null

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div role="status" aria-live="polite">
        <h2 id={headingId} className="text-sm font-medium text-destructive">
          {problems.length === 1 ? '1 problem' : `${problems.length} problems`}
        </h2>
      </div>
      <ul className="flex flex-col">
        {problems.map((problem) => (
          <li key={problem.path}>
            <button
              type="button"
              onClick={() => onSelect(problem)}
              // Underlined rather than filled on hover: the row's two colours
              // are the muted and destructive foregrounds, and both fall under
              // 4.5:1 against a tinted background — a hover state is not a
              // licence to stop meeting the contrast the rest of the page does.
              className="flex w-full flex-wrap items-baseline gap-2 rounded px-1 py-0.5 text-left text-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <code className="font-mono text-xs text-muted-foreground">
                {problemLabel(problem.path)}
              </code>
              <span className="min-w-0 text-destructive">{problem.message}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
