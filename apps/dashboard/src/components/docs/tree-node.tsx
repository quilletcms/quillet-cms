import { memo, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { Braces, ChevronRight, FileText, Folder, FolderOpen, Pin } from 'lucide-react'
import {
  folderOf,
  isSchemaKey,
  isSingletonKey,
  SCHEMAS_SEGMENT,
  SINGLETONS_SEGMENT,
} from '@/lib/key'
import { documentPath, leafName, type TreeDocument, type TreeFolder } from '@/lib/tree'
import type { TreeItemProps } from './use-tree-keyboard'

/** Every icon in the tree, at the one size and colour the rows share. */
const ICON = 'size-4 shrink-0 text-muted-foreground'

/**
 * Which icon a row draws, which is a question about what the key *is*.
 *
 * Three answers rather than two now. A `_schemas/` document is a component, and
 * `Braces` says "this is a shape"; a `_singletons/` document is one instance of
 * one, and `Pin` says "this is the only one of these, and it lives here". Both
 * are named, because in a row that says nothing but `settings` the icon is the
 * only thing telling a screen reader which of the three this is (§9.4).
 *
 * An ordinary document's icon is not named, and that is the same rule rather
 * than an exception to it: a tree of documents announcing "Document" forty
 * times says nothing the tree has not already said.
 */
function iconFor(key: string): RowIconProps {
  if (isSchemaKey(key)) return { icon: Braces, name: 'Schema' }
  if (isSingletonKey(key)) return { icon: Pin, name: 'Singleton' }
  return { icon: FileText, name: null }
}

/**
 * Which icon a folder draws.
 *
 * The two reserved folders draw what the documents inside them draw, so that
 * `_schemas` and `_singletons` are recognisable from the level above as well as
 * from inside. Never named: the row already reads `_schemas`, and an icon that
 * repeated it would have a screen reader say the same thing twice.
 */
function folderIconFor(path: string, open: boolean): RowIconProps {
  if (path === `${SCHEMAS_SEGMENT}/`) return { icon: Braces, name: null }
  if (path === `${SINGLETONS_SEGMENT}/`) return { icon: Pin, name: null }
  return { icon: open ? FolderOpen : Folder, name: null }
}

interface RowIconProps {
  icon: typeof FileText
  /** What to call it, or `null` for an icon that is decoration. */
  name: string | null
}

/**
 * A row's icon, named or not.
 *
 * One component rather than the icon rendered at each call site, because the
 * icon *is* a component: chosen during a render and assigned to a capitalised
 * name, it would be a new component type on every render as far as React — and
 * the linter — is concerned.
 */
function RowIcon({ icon: Icon, name }: RowIconProps) {
  return name === null ? (
    <Icon aria-hidden="true" className={ICON} />
  ) : (
    <Icon role="img" aria-label={name} className={ICON} />
  )
}

/**
 * The one row shape, so a folder and a document line up down the panel.
 *
 * Plain until pointed at or open (spec §3.3): the panel is a list to scan, and
 * the one filled row is the document the page beside it is showing.
 */
const ROW =
  'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground/90 outline-none hover:bg-muted/60'

/** The open document's row: filled, and at full strength. */
const CURRENT = 'bg-muted font-medium text-foreground hover:bg-muted'

interface RowProps {
  /** What the row is called. Explicit, because its contents are not its name. */
  label: string
  /** Present on a folder, open or not; absent on a document, which holds nothing. */
  expanded?: boolean
  /** How many folders deep the row sits: 0 at the top of its section. */
  depth: number
  /** The tree's keyboard hint, on the rows that have something to press it for. */
  describedBy?: string
  item: TreeItemProps
  /** Whether this row is the tree's one tab stop. */
  active: boolean
  /** Whether this row is the document open beside the tree. */
  current?: boolean
  children: ReactNode
}

/**
 * One row of the tree, and the `treeitem` itself.
 *
 * The role is on the *row* rather than on the link inside it, because a tree may
 * own nothing but `treeitem` and `group` — and a document row carries its
 * actions beside its link. With the role on the link those became children of
 * the tree, which is a `aria-required-children` failure and, more to the
 * point, a structure a screen reader has to guess its way through.
 *
 * The name is `aria-label` rather than the row's text for the same reason: a
 * treeitem named "hero de · en Actions for hero" is a treeitem nobody can pick
 * out of a list of forty.
 *
 * The link and the actions keep everything a pointer needs — the `href` a
 * click follows, a middle click opens and the status bar shows; the menu the
 * dialogs open from — but all of them leave the tab order to the row, so the
 * tree is the single tab stop the ARIA pattern asks for rather than one plus
 * one per document. `useTreeKeyboard` reaches them by clicking: Enter the
 * link, F2 the rename, Delete the delete, which is where `describedBy` comes
 * in.
 *
 * `aria-current="page"` marks the document open in the editor — one row at
 * most, because a key is unique within its level — so a screen reader reading
 * down the tree is told which row is the page it is on.
 */
function Row({ label, expanded, depth, describedBy, item, active, current, children }: RowProps) {
  return (
    <div
      role="treeitem"
      aria-label={label}
      aria-expanded={expanded}
      // The rows of an open folder follow it rather than nest inside it, so
      // the level is said outright and drawn as an indent.
      aria-level={depth + 1}
      style={depth === 0 ? undefined : { paddingLeft: `${depth * 0.75}rem` }}
      aria-describedby={describedBy}
      aria-current={current ? 'page' : undefined}
      tabIndex={active ? 0 : -1}
      className="group/row flex items-center gap-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      {...item}
    >
      {children}
    </div>
  )
}

interface FolderRowProps {
  folder: TreeFolder
  /** The `_index` title where the folder has one, its own name where it does not. */
  label: string
  /** Whether its rows are showing under it. */
  open: boolean
  depth: number
  /** Opens it or closes it, by its path. */
  onToggle: (path: string) => void
  item: TreeItemProps
  active: boolean
}

/**
 * A folder, which opens in place: its rows appear under it, indented, and the
 * rest of the tree stays where it was.
 *
 * A button rather than a link, because pressing it goes nowhere — the page
 * beside the tree is still the page it was. The folder's own page is reached
 * from the breadcrumb, which is where a folder is a place rather than a row.
 *
 * Memoised, as `DocumentRow` is: an arrow press changes which row is the tab
 * stop, and that is two rows' business, not the whole tree's.
 */
export const FolderRow = memo(function FolderRow({
  folder,
  label,
  open,
  depth,
  onToggle,
  item,
  active,
}: FolderRowProps) {
  return (
    <Row label={label} expanded={open} depth={depth} item={item} active={active}>
      <button
        type="button"
        tabIndex={-1}
        data-row-main
        onClick={() => onToggle(folder.path)}
        className={cn(ROW, 'text-left')}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
        <RowIcon {...folderIconFor(folder.path, open)} />
        <span className="truncate">{label}</span>
        {/* A row tints itself muted on hover, so its count is text on a
            muted surface for as long as somebody is pointing at it. */}
        <span className="ml-auto shrink-0 text-xs text-on-muted">{folder.count}</span>
      </button>
    </Row>
  )
})

interface DocumentRowProps {
  document: TreeDocument
  slug: string
  env: string | undefined
  depth: number
  /**
   * Whether the tree has folders, whose rows start with a chevron: a document
   * then leaves the same room, so its icon sits under a folder's and not under
   * the arrow beside it.
   */
  gutter: boolean
  item: TreeItemProps
  active: boolean
  /** Whether this is the document open in the editor. */
  current?: boolean
  /**
   * The id of the tree's keyboard hint, so a screen reader is told about F2 and
   * Delete on the rows those keys do something on.
   */
  hintId?: string
  /**
   * The row's menu and the dialogs it opens, which the tree renders but does
   * not implement. Handed in once per document rather than built here, so the
   * row's props are the same object from one render to the next and the memo
   * below has something to compare.
   */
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
 * opening a document leaves the tree and the breadcrumb exactly as they were
 * instead of folding them back to the root.
 */
export const DocumentRow = memo(function DocumentRow({
  document,
  slug,
  env,
  depth,
  gutter,
  item,
  active,
  current,
  hintId,
  actions,
}: DocumentRowProps) {
  const name = leafName(document.key)
  // A schema and a singleton's instance are documents like any other to the
  // API and nothing like one to the person reading the tree: one is the rule
  // the documents beside it are checked against, the other the one instance
  // its component is allowed. Named rather than hidden, because the difference
  // is the only thing the icon is there to say.
  const icon = iconFor(document.key)
  return (
    <Row
      label={name}
      depth={depth}
      describedBy={actions ? hintId : undefined}
      item={item}
      active={active}
      current={current}
    >
      <Link
        tabIndex={-1}
        to={documentPath(slug, document.key)}
        search={(current) => ({ ...current, env, prefix: folderOf(document.key) })}
        className={cn(ROW, current && CURRENT)}
      >
        {gutter ? <span aria-hidden="true" className="size-3.5 shrink-0" /> : null}
        <RowIcon {...icon} />
        {/* The name gives way last. In a 256 px panel the row cannot hold a
            name, a component and a list of locales, and a row cut down to
            "ho…" beside its metadata no longer says which document it is. So
            everything after the name shrinks first, weighted so the locales go
            before the component: each can shrink to nothing (`min-w-0`), and
            only then does the name start to truncate. */}
        <span className="min-w-0 truncate">{name}</span>
        {/* What the row *is*, from the listing the tree already has — no
            request of its own. All four `schemaSource` values draw the same:
            where the binding was written is a question the editor's Schema
            select answers, and two greys for `hero` would be a distinction
            nobody asked the tree. */}
        {document.effectiveSchema === null ? null : (
          <span className="ml-auto min-w-0 shrink-[100] truncate font-mono text-xs text-on-muted">
            {document.effectiveSchema}
          </span>
        )}
        <span
          className={cn(
            'min-w-0 shrink-[1000] truncate text-xs text-on-muted',
            document.effectiveSchema === null && 'ml-auto',
          )}
        >
          {document.locales.join(' · ')}
        </span>
      </Link>
      {actions}
    </Row>
  )
})
