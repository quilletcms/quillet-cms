import { Breadcrumb } from './breadcrumb'
import { useShellChrome } from './use-shell-slots'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * Where you are on the left, what you can do about it on the right — for the
 * pages that have something to do: the editor, the component builder and
 * version mode (spec §3.4).
 *
 * The actions are a slot rather than props because only the open document knows
 * what its actions are — and they are here, in one place, because a Save button
 * that sometimes sits above the editor and sometimes beside it is a Save button
 * people have to look for (spec §9.2).
 *
 * Drawn only while a route has actions in it (the spec's ruling). An index page
 * says where it is with its own heading, and a bar holding nothing but a
 * breadcrumb that repeats it would be 56 px of the page spent twice. Index
 * pages still set a trail, because the trail is also what names the tab.
 *
 * Inside `main` and sticky, so it stays put while the document scrolls under
 * it. A `<div>` rather than a `<header>`: the project header is the page's one
 * banner (spec §3.1), and a second would leave a screen reader two landmarks of
 * the same name to choose between.
 *
 * Between the breadcrumb and the actions, what the page says about itself
 * (`PageBarMeta`): the editor's status and locale. The breadcrumb is what
 * gives way when the row is short — it truncates, and the actions never
 * shrink, because Save and Publish out of sight are a document nobody can
 * save. Below 640 px one row cannot hold them all at any truncation, so the
 * bar wraps rather than pushing the page sideways (spec §3.6): the breadcrumb
 * has a row to itself, so the page's own name stays readable; the status and
 * locale go under it, and the actions after them, right-aligned where they
 * were — beside the status when there is room, on a row of their own when
 * there is not. The hosts hide while empty, so a screen with nothing to say
 * about itself, or nothing to do yet, adds no blank row.
 */
export function PageBar({ project }: { project: ProjectView }) {
  const { setActions, setMeta, trail, actionFillers } = useShellChrome()
  if (actionFillers === 0) return null

  return (
    <div className="sticky top-0 z-10 flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background/90 px-4 py-2 backdrop-blur sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
      <Breadcrumb
        // The whole first row on a phone: shared with the status and the
        // locale, it was squeezed to an ellipsis and a slash.
        className="max-sm:basis-full"
        items={[
          {
            label: project.name,
            link: { to: '/p/$project/content', params: { project: project.slug } },
          },
          ...trail,
        ]}
      />
      <div ref={setMeta} className="flex shrink-0 items-center gap-3 empty:hidden" />
      <div ref={setActions} className="ml-auto flex shrink-0 items-center gap-2 empty:hidden" />
    </div>
  )
}
