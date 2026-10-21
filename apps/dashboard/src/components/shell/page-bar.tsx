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
 */
export function PageBar({ project }: { project: ProjectView }) {
  const { setActions, trail, actionFillers } = useShellChrome()
  if (actionFillers === 0) return null

  return (
    <div className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-background/90 px-6 backdrop-blur">
      <Breadcrumb
        items={[
          {
            label: project.name,
            link: { to: '/p/$project/content', params: { project: project.slug } },
          },
          ...trail,
        ]}
      />
      <div ref={setActions} className="ml-auto flex items-center gap-2" />
    </div>
  )
}
