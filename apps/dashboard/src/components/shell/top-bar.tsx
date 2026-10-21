import { Breadcrumb } from './breadcrumb'
import { useShellChrome } from './use-shell-slots'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * Where you are on the left, what you can do about it on the right.
 *
 * The actions are a slot rather than props because only the open document knows
 * what its actions are — and they are here, in one place, because a Save button
 * that sometimes sits above the editor and sometimes beside it is a Save button
 * people have to look for (spec §9.2).
 *
 * A `<div>` rather than a `<header>`: the project header above it is the
 * page's one banner (spec §3.1), and a second would leave a screen reader two
 * landmarks of the same name to choose between.
 */
export function TopBar({ project }: { project: ProjectView }) {
  const { setActions, trail } = useShellChrome()

  return (
    <div className="flex items-center gap-4 border-b px-4">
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
