import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { CornerLeftUp } from 'lucide-react'
import { useAllDocuments, useFolderMetas } from '@/api/hooks/documents'
import { useSchemas } from '@/api/hooks/schemas'
import { KIND_LABEL, kindOf, pageNamesOf, type ContentKind } from '@/lib/content-kind'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { buildTree, leafName, parentPrefix, type TreeDocument, type TreeFolder } from '@/lib/tree'
import { isSingletonKey } from '@/lib/key'
import { SINGLETON_FIXED } from '@/lib/components'
import { DeleteDocument } from './delete-document'
import { RenameDialog } from './rename-dialog'
import { RowMenu } from './row-menu'
import { DocumentRow, FolderRow } from './tree-node'
import { useReferrers } from './use-referrers'
import { useTreeKeyboard } from './use-tree-keyboard'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface DocumentTreeProps {
  project: ProjectView
  /** The environment the tree reads, already resolved by the shell route. */
  env: string
  /** The `?env=` the URL carries — passed on unchanged, never resolved. */
  urlEnv: string | undefined
  /** The folder in view: `''` for the top level, otherwise slash-terminated. */
  prefix: string
  /** The document open beside the tree, or `null` when the summary is. */
  openKey: string | null
  /**
   * Which of the four kinds this tree holds (spec §4).
   *
   * Not to be read as the `Row` union's own `kind` below, which says whether a
   * row is a folder or a document — a different axis entirely.
   */
  kind: ContentKind
  /**
   * Whether this section draws the "Up one level" link.
   *
   * One of the three does, because `?prefix=` is one value they share and
   * three identical links to the same place would be three. It stays *inside*
   * a tree rather than above them all because of what it does on the way out:
   * it puts focus on the first row of the level above, and only a tree can do
   * that to itself.
   */
  showUp?: boolean
  /**
   * A folder to root at, ignoring `?prefix=`.
   *
   * Only Schemas passes one. Every schema lives under `_schemas/` and nowhere
   * else, so a Schemas section that followed the prefix would be empty the
   * moment somebody stepped into a content folder (§4.2).
   */
  rootPrefix?: string
}

/** A folder row and a document row, in the order they are drawn and moved through. */
type Row =
  | { kind: 'folder'; folder: TreeFolder; label: string }
  | { kind: 'document'; document: TreeDocument }

/**
 * The project's documents, one level at a time (spec §9.2).
 *
 * One level rather than a tree that unfolds in place, because the level in view
 * is `?prefix=` — so the sidebar, the breadcrumb, the folder summary and the
 * address bar all say the same thing, and a folder somebody opened is a link
 * they can send. It costs a listing per folder; the listing is keyed by prefix
 * on the API's side, so that is the cheap direction.
 */
export function DocumentTree({
  project,
  env,
  urlEnv,
  prefix,
  openKey,
  kind,
  showUp = false,
  rootPrefix,
}: DocumentTreeProps) {
  const navigate = useNavigate()
  // One hint for the whole tree, pointed at by every document row: the row's
  // menu is out of the tab order, so the keys that reach its actions have to
  // be said out loud somewhere.
  const hintId = useId()
  // The folder this section is looking at: the URL's, or the one it is rooted
  // at and never leaves.
  const at = rootPrefix ?? prefix
  // Named for the section: four of these are on screen at once, and four
  // live regions all saying "Loading documents" would be four things claiming
  // to be the same one.
  const loading = `Loading ${KIND_LABEL[kind].toLowerCase()}s`
  const documents = useAllDocuments(project.slug, env, at)
  // The schema listing this section's `kindOf` needs to tell a page from a
  // plain instance. A second query rather than a prop, because `env` here is
  // already resolved and every one of the four trees needs its own current
  // answer as the environment they share changes.
  const schemas = useSchemas(project.slug, env)
  const pages = useMemo(() => pageNamesOf(schemas.data?.items ?? []), [schemas.data])
  /**
   * The listing narrowed to this section's kind, *before* the tree is built.
   *
   * Before rather than after, and that is the whole of it: `buildTree` derives
   * folders, their counts and their documents from the rows it is handed, so a
   * filter here gives a section correct folders and correct counts with no
   * logic of its own — a folder appears exactly when it holds something of this
   * kind, at any depth, and its count is of that kind only (§4.3).
   */
  const mine = useMemo(
    () => documents.items.filter((item) => kindOf(item, pages) === kind),
    [documents.items, pages, kind],
  )
  const { folders, documents: leaves } = useMemo(() => buildTree(mine, at), [mine, at])

  // One pass for every folder on screen rather than a request started by each
  // row as it renders, which would be a fan of waterfalls one render apart.
  const paths = useMemo(() => folders.map((folder) => folder.path), [folders])
  const metas = useFolderMetas(project.slug, env, paths, project.defaultLocale)

  // Plain rather than memoised: it is a sort of what is already on screen, and
  // the folder titles it depends on live inside `useQueries`' result array,
  // which is a fresh array on every render anyway.
  const named = folders.map((folder, index) => ({
    folder,
    meta: metas[index]?.data ?? null,
    label: metas[index]?.data?.title ?? folder.name,
  }))
  // Order ascending with the unordered last, then the folder's own name — the
  // rule delivery lists by (`byOrderThen`, spec §5.2), because the tree and the
  // public site must not disagree about what comes first.
  //
  // No exception any more. The clause that pinned `_schemas/` and
  // `_singletons/` above everything went with the folders themselves: there is
  // nothing here now that is not content.
  named.sort((a, b) => {
    const left = a.meta?.order ?? null
    const right = b.meta?.order ?? null
    if (left !== right) {
      if (left === null) return 1
      if (right === null) return -1
      return left - right
    }
    return a.folder.name.localeCompare(b.folder.name)
  })
  const rows: Row[] = [
    ...named.map(({ folder, label }): Row => ({ kind: 'folder', folder, label })),
    ...leaves.map((document): Row => ({ kind: 'document', document })),
  ]

  // `env` is carried, never resolved: whatever the URL said stays said. The
  // root prefix is dropped rather than sent empty, because `?prefix=` is the
  // default and an address should not spell out what it does not change.
  const searchFor = useCallback(
    (next: string) => ({ env: urlEnv, prefix: next || undefined }),
    [urlEnv],
  )

  const goTo = useCallback(
    (next: string) =>
      void navigate({
        to: '/p/$project/content',
        params: { project: project.slug },
        search: searchFor(next),
      }),
    [navigate, project.slug, searchFor],
  )

  // `focusFirst` before each hop, so a keyboard user lands on the first row of
  // the level they opened rather than on `<body>`. Not on a left arrow at the
  // root, which goes nowhere: a claim with no hop behind it would wait for the
  // next pointer navigation and steal focus then.
  const { itemProps, active, focusFirst, claimRow } = useTreeKeyboard({
    level: prefix,
    count: rows.length,
    ready: !documents.isPending && !documents.isError,
    isFolder: (index) => rows[index]?.kind === 'folder',
    indexOf: (key) => rows.findIndex((row) => row.kind === 'document' && row.document.key === key),
    onOpenFolder: (index) => {
      const row = rows[index]
      if (row?.kind !== 'folder') return
      focusFirst()
      goTo(row.folder.path)
    },
    onLeave: () => {
      if (!prefix) return
      focusFirst()
      goTo(parentPrefix(prefix))
    },
  })

  // One element per document for as long as the listing stands. Built fresh
  // on every render it would be a new prop on every row, and the memo on
  // `DocumentRow` would compare it, find it changed, and re-render the whole
  // level on every arrow press — the very thing the memo is there to stop.
  const actions = useMemo(
    () =>
      new Map(
        leaves.map((document) => [
          document.key,
          <DocumentActions
            project={project}
            env={env}
            urlEnv={urlEnv}
            document={document}
            claimRow={claimRow}
          />,
        ]),
      ),
    [leaves, project, env, urlEnv, claimRow],
  )

  // Where focus waits between levels when nothing else can hold it. The rows
  // of the level being left go with it, and so does the up link once the
  // root is reached — and a removed element's focus falls to `<body>`, the
  // top of the page. The frame outlives every level, so the up link hands
  // focus to it for the moment before the first row of the level above is
  // there to take it (`focusFirst`, the same promise the arrows make).
  const frame = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={frame}
      tabIndex={-1}
      data-slot="document-tree"
      className="flex flex-col gap-1 outline-none"
    >
      {showUp && prefix ? (
        <Link
          to="/p/$project/content"
          params={{ project: project.slug }}
          search={searchFor(parentPrefix(prefix))}
          onClick={() => {
            focusFirst()
            frame.current?.focus()
          }}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <CornerLeftUp aria-hidden="true" className="size-3.5" />
          Up one level
        </Link>
      ) : null}

      {documents.isPending ? (
        <LoadingState label={loading} />
      ) : documents.isError ? (
        <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
      ) : (
        <>
          {/* Outside `role="tree"`, because a tree may own nothing but
              treeitems and groups — a stray span in there is the very
              violation the rows were restructured to fix. Rendered only
              beside rows, because with none there is nothing to press F2
              on and a screen reader would announce keys that do nothing. */}
          {rows.length === 0 ? null : (
            <span id={hintId} className="sr-only">
              Press F2 to rename the document, Delete to delete it, or Shift+F10 or the Menu key to
              open its menu.
            </span>
          )}

          {/* Always drawn, even holding nothing. Three sections that appeared
              and vanished as somebody moved between folders would be three
              landmarks coming and going under a keyboard; empty, this is one
              that simply has no rows. The line below says so in words. */}
          <div role="tree" aria-label={`${KIND_LABEL[kind]}s`} className="flex flex-col gap-0.5">
            {rows.map((row, index) =>
              row.kind === 'folder' ? (
                <FolderRow
                  key={row.folder.path}
                  folder={row.folder}
                  label={row.label}
                  slug={project.slug}
                  env={urlEnv}
                  item={itemProps(index)}
                  active={index === active}
                />
              ) : (
                <DocumentRow
                  key={row.document.key}
                  document={row.document}
                  slug={project.slug}
                  env={urlEnv}
                  item={itemProps(index)}
                  active={index === active}
                  current={row.document.key === openKey}
                  hintId={hintId}
                  actions={actions.get(row.document.key)}
                />
              ),
            )}
          </div>

          {/* In words, beside the empty tree rather than inside it: a tree owns
              treeitems and nothing else. No New button here — there are three
              sections and the button used to live in this spot precisely so
              that exactly one of it was ever drawn. */}
          {rows.length === 0 ? (
            <p className="px-2 py-1 text-sm text-muted-foreground">None here</p>
          ) : null}
        </>
      )}
    </div>
  )
}

interface DocumentActionsProps {
  project: ProjectView
  env: string
  urlEnv: string | undefined
  document: TreeDocument
  /** The tree's promise of focus to a row once this one is gone. */
  claimRow: (claim: { gone: string; want?: string }) => void
}

/**
 * What a document row can do: rename and delete, from a menu, from the keys,
 * or from the API's point of view not at all.
 *
 * The dialogs are rendered here, beside the menu, rather than inside it — a
 * menu closes on select and takes its children with it. The hidden buttons
 * are how F2, Delete and Shift+F10 reach the same dialogs and the same menu:
 * `useTreeKeyboard` finds them by `data-row-action` and clicks them, so the
 * keys and the menu are two ways into one place rather than two places. The
 * menu needs one of its own because a Radix trigger opens on pointer-down,
 * which a synthetic click is not.
 *
 * The referrers are asked for once, when somebody opens the menu or one of
 * the dialogs — a folder of forty rows that asked on render would open forty
 * requests nobody had reached for — and what was learnt then stays in the
 * cache, so the menu can say it from that point on without asking again.
 *
 * When a dialog or the menu closes, focus goes back to the row it was opened
 * from. Left to itself it would go to whatever had focus when the dialog
 * opened — by way of the menu, an item that no longer exists — or to the
 * menu's trigger, a button inside the row that no key is meant to land on.
 * The hidden rename button is the anchor the row is found from: it is always
 * in the DOM, which the menu's content, a portal, is not. Except after a
 * delete or a rename, when this row is about to go: then the tree is asked
 * to land on whatever stands in its place once the listing says so, and the
 * row is left alone — focusing it now would be a focus the tree read as the
 * person choosing a row, and the promise would be dropped.
 */
function DocumentActions({ project, env, urlEnv, document, claimRow }: DocumentActionsProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  // A refusal the key makes rather than one the environment makes, so it needs
  // nothing read: a singleton's instance lives at a key its component decides
  // (§6.6), and neither action here is one the API would take.
  const fixed = isSingletonKey(document.key) ? SINGLETON_FIXED : null
  const referrers = useReferrers(project.slug, env, document.key, project.defaultLocale, {
    // Not while the answer is already known: what points at a singleton's
    // instance cannot make it any less renameable, and asking would be a
    // request spent on a question nothing depends on.
    enabled: fixed === null && (menuOpen || renaming || deleting),
  })
  const leaving = useRef(false)
  const focusRow = useCallback(() => {
    if (leaving.current) return
    anchor.current?.closest<HTMLElement>('[role="treeitem"]')?.focus()
  }, [])
  const onDeleted = useCallback(() => {
    leaving.current = true
    claimRow({ gone: document.key })
  }, [claimRow, document.key])
  const onRenamed = useCallback(
    (to: string) => {
      leaving.current = true
      claimRow({ gone: document.key, want: to })
    },
    [claimRow, document.key],
  )
  const returnFocus = useCallback(
    (event: Event) => {
      event.preventDefault()
      focusRow()
    },
    [focusRow],
  )
  const startRename = useCallback(() => setRenaming(true), [])
  const startDelete = useCallback(() => setDeleting(true), [])
  const openMenu = useCallback(() => setMenuOpen(true), [])

  return (
    <>
      {/* Empty rather than labelled: `hidden` keeps them out of every tree
          but the DOM's, and text in them would still be in the row's
          `textContent`. */}
      <button
        ref={anchor}
        type="button"
        hidden
        tabIndex={-1}
        data-row-action="rename"
        onClick={startRename}
      />
      <button type="button" hidden tabIndex={-1} data-row-action="delete" onClick={startDelete} />
      <button type="button" hidden tabIndex={-1} data-row-action="open-menu" onClick={openMenu} />
      <RowMenu
        name={leafName(document.key)}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        referrers={referrers}
        fixed={fixed}
        onRename={startRename}
        onDelete={startDelete}
        onDismiss={focusRow}
      />
      <RenameDialog
        project={project}
        env={env}
        urlEnv={urlEnv}
        document={document}
        referrers={referrers}
        fixed={fixed}
        open={renaming}
        onOpenChange={setRenaming}
        onCloseAutoFocus={returnFocus}
        onRenamed={onRenamed}
      />
      <DeleteDocument
        slug={project.slug}
        env={env}
        document={document}
        referrers={referrers}
        fixed={fixed}
        open={deleting}
        onOpenChange={setDeleting}
        onCloseAutoFocus={returnFocus}
        onDeleted={onDeleted}
      />
    </>
  )
}
