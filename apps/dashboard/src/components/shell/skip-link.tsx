/** The id of the content landmark the skip link jumps to. */
export const CONTENT_ID = 'content'

/**
 * The first thing Tab reaches on every signed-in page: a way past the chrome.
 *
 * On a project page the header (the project, the environment, the person),
 * five section tabs and, on Content, a panel with a tree of every document in
 * the folder all come before the content in the source. A keyboard user
 * opening a document would otherwise press Tab through every one of those on
 * every page (spec §9.4). The pages outside a project — the list, Account and
 * creating a project — have less in the way, the shared header alone, but
 * they draw the same link (`AppFrame`), so the way past it is where it always
 * is. Invisible until it has focus, and drawn over the page rather than in it
 * when it does, so showing it never moves anything else.
 *
 * The jump is done by hand rather than left to the fragment: the target is
 * the `<main>` with `tabIndex={-1}`, and focusing it is the whole point —
 * browsers agree on scrolling to a fragment and not on focusing it, and a
 * router listening to the address would read `#content` as a navigation.
 */
export function SkipLink() {
  return (
    <a
      href={`#${CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-3 focus:ring-ring/50 focus:outline-none"
      onClick={(event) => {
        event.preventDefault()
        document.getElementById(CONTENT_ID)?.focus()
      }}
    >
      Skip to content
    </a>
  )
}
