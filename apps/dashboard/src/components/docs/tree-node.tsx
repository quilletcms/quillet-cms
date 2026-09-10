import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { FileText, Folder } from 'lucide-react'
import { folderOf } from '@/lib/key'
import { documentPath, leafName, type TreeDocument, type TreeFolder } from '@/lib/tree'
import type { TreeItemProps } from './use-tree-keyboard'

/** The one row shape, so a folder and a document line up down the sidebar. */
const ROW =
  'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * `role="none"` on the wrapper, because a tree's children are treeitems and the
 * row's actions are not one: the `<Link>` is the item, and the buttons beside
 * it are ordinary controls that happen to sit on the same line.
 */
function Row({ children }: { children: ReactNode }) {
  return <div role="none" className="group/row flex items-center gap-1">{children}</div>
}

interface FolderRowProps {
  folder: TreeFolder
  /** The `_index` title where the folder has one, its own name where it does not. */
  label: string
  slug: string
  /** The `?env=` the URL carries — preserved, never resolved, on every hop. */
  env: string | undefined
  item: TreeItemProps
}

/**
 * A folder, which opens by becoming the tree's `?prefix=`.
 *
 * `aria-expanded` is always `false` and always present: the tree shows one
 * level, so a folder on screen is a folder that has not been opened — and
 * opening it replaces the level rather than nesting under it. The attribute is
 * still what tells a screen reader that this row has something inside it.
 */
export function FolderRow({ folder, label, slug, env, item }: FolderRowProps) {
  return (
    <Row>
      <Link
        role="treeitem"
        aria-expanded={false}
        to="/p/$project/docs"
        params={{ project: slug }}
        search={{ env, prefix: folder.path }}
        className={cn(ROW, 'font-medium')}
        {...item}
      >
        <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{folder.count}</span>
      </Link>
    </Row>
  )
}

interface DocumentRowProps {
  document: TreeDocument
  slug: string
  env: string | undefined
  item: TreeItemProps
  /** Rename and delete, which the tree renders but does not implement. */
  actions?: ReactNode
}

/**
 * A document, which opens in the editor.
 *
 * `to` is a built string rather than a route path, because the editor route is
 * added by the task after this one: a literal is checked against the route
 * tree, and a route that does not exist yet cannot be named that way. No
 * `?locale=` either — the editor opens in the project's default locale unless
 * the URL asks for another.
 *
 * The search is *merged* rather than replaced: `?env=` is which environment you
 * are reading and is never a default worth losing on a click, and `?prefix=` is
 * set to the document's own folder — which is where the tree already is, so
 * opening a document leaves the sidebar and the breadcrumb exactly as they were
 * instead of folding them back to the root.
 */
export function DocumentRow({ document, slug, env, item, actions }: DocumentRowProps) {
  return (
    <Row>
      <Link
        role="treeitem"
        to={documentPath(slug, document.key)}
        search={(current) => ({ ...current, env, prefix: folderOf(document.key) })}
        className={ROW}
        {...item}
      >
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{leafName(document.key)}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {document.locales.join(' · ')}
        </span>
      </Link>
      {actions}
    </Row>
  )
}
