import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useAllDocuments, useFolderMetas } from '@/api/hooks/documents'
import { useSchemas } from '@/api/hooks/schemas'
import { KIND_LABEL, kindOf, pageNamesOf, type ContentKind } from '@/lib/content-kind'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { buildTree, leafName, parentPrefix, type TreeDocument, type TreeFolder } from '@/lib/tree'
import { folderOf } from '@/lib/key'
import { isLakeKey, isSingletonKey } from '@/lib/key'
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
  /** The folders showing their rows, by path — one set for every section. */
  expanded: ReadonlySet<string>
  /** Opens a folder or closes it; `open` says which, and without it it flips. */
  onToggle: (path: string, open?: boolean) => void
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
   * A folder to root at, rather than the top level.
   *
   * Only Schemas passes one: every schema lives under `_schemas/` and nowhere
   * else, so rooting it there spares a click through a folder with nothing
   * else in it (§4.2).
   */
  rootPrefix?: string
}

/** A folder row and a document row, in the order they are drawn and moved through. */
type Row =
  | { kind: 'folder'; folder: TreeFolder; label: string; depth: number; open: boolean }
  | { kind: 'document'; document: TreeDocument; depth: number }

/**
 * The project's documents of one kind, as a tree that unfolds in place.
 *
 * It used to show one level at a time and step into a folder by changing
 * `?prefix=`, which replaced every row in all the sections at once: opening
 * `docs/` to find one page took the pages of every other folder off the screen.
 * A folder now opens under itself and everything else stays put. One listing
 * of the whole project is all it needs — the API answers a prefix with every
 * key under it, at any depth — so opening a folder is no request at all.
 *
 * `?prefix=` is still the folder the *page* is about: the breadcrumb sets it,
 * a document's row carries its own folder, and whichever it names is opened
 * here (`content.tsx`). It is no longer something the tree changes.
 */
export function DocumentTree({
  project,
  env,
  urlEnv,
  expanded,
  onToggle,
  openKey,
  kind,
  rootPrefix,
}: DocumentTreeProps) {
  // One hint for the whole tree, pointed at by every document row: the row's
  // menu is out of the tab order, so the keys that reach its actions have to
  // be said out loud somewhere.
  const hintId = useId()
  // Where this section starts: the top level, or the folder it is rooted at.
  const at = rootPrefix ?? ''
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
   *
   * No section is about a lake: it is structure with a screen of its own
   * (data lakes spec §5.3), so `_lakes/` is never drawn as a folder here.
   */
  const mine = useMemo(
    () => documents.items.filter((item) => !isLakeKey(item.key) && kindOf(item, pages) === kind),
    [documents.items, pages, kind],
  )

  // Every level on screen: the root, and each open folder reachable through
  // open folders. A folder open in the set but inside a closed one is not
  // walked — it comes back as it was when its parent is opened again.
  const levels = useMemo(() => {
    const found = new Map<string, ReturnType<typeof buildTree>>()
    const walk = (prefix: string) => {
      const level = buildTree(mine, prefix)
      found.set(prefix, level)
      for (const folder of level.folders) if (expanded.has(folder.path)) walk(folder.path)
    }
    walk(at)
    return found
  }, [mine, at, expanded])

  // One pass for every folder on screen rather than a request started by each
  // row as it renders, which would be a fan of waterfalls one render apart.
  const paths = useMemo(
    () => [...levels.values()].flatMap((level) => level.folders.map((folder) => folder.path)),
    [levels],
  )
  const metas = useFolderMetas(project.slug, env, paths, project.defaultLocale)
  // The documents on screen, in no particular order: what the row actions
  // below are built from, and stable for as long as the listing and the open
  // folders are — which the rows, re-sorted on every render, are not.
  const shown = useMemo(() => [...levels.values()].flatMap((level) => level.documents), [levels])

  // Plain rather than memoised: it is a sort of what is already on screen, and
  // the folder titles it depends on live inside `useQueries`' result array,
  // which is a fresh array on every render anyway.
  const metaOf = new Map(paths.map((path, index) => [path, metas[index]?.data ?? null]))
  const rows: Row[] = []
  const draw = (prefix: string, depth: number) => {
    const level = levels.get(prefix)
    if (!level) return
    // Order ascending with the unordered last, then the folder's own name — the
    // rule delivery lists by (`byOrderThen`, spec §5.2), because the tree and the
    // public site must not disagree about what comes first.
    const folders = [...level.folders].sort((a, b) => {
      const left = metaOf.get(a.path)?.order ?? null
      const right = metaOf.get(b.path)?.order ?? null
      if (left !== right) {
        if (left === null) return 1
        if (right === null) return -1
        return left - right
      }
      return a.name.localeCompare(b.name)
    })
    for (const folder of folders) {
      const open = levels.has(folder.path)
      const label = metaOf.get(folder.path)?.title ?? folder.name
      rows.push({ kind: 'folder', folder, label, depth, open })
      if (open) draw(folder.path, depth + 1)
    }
    for (const document of level.documents) {
      rows.push({ kind: 'document', document, depth })
    }
  }
  draw(at, 0)
  const gutter = rows.some((row) => row.kind === 'folder')
  const { itemProps, active, claimRow } = useTreeKeyboard({
    level: at,
    count: rows.length,
    ready: !documents.isPending && !documents.isError,
    isFolder: (index) => rows[index]?.kind === 'folder',
    indexOf: (key) => rows.findIndex((row) => row.kind === 'document' && row.document.key === key),
    onOpenFolder: (index) => {
      const row = rows[index]
      if (row?.kind !== 'folder' || row.open) return false
      onToggle(row.folder.path, true)
      return true
    },
    onLeave: (index) => {
      const row = rows[index]
      if (!row) return null
      if (row.kind === 'folder' && row.open) {
        onToggle(row.folder.path, false)
        return null
      }
      // Out to the folder that holds this row, which is drawn somewhere above.
      const holder =
        row.kind === 'folder' ? parentPrefix(row.folder.path) : folderOf(row.document.key)
      const parent = rows.findIndex(
        (other) => other.kind === 'folder' && other.folder.path === holder,
      )
      return parent >= 0 ? parent : null
    },
  })

  // One element per document for as long as the listing stands. Built fresh
  // on every render it would be a new prop on every row, and the memo on
  // `DocumentRow` would compare it, find it changed, and re-render the whole
  // level on every arrow press — the very thing the memo is there to stop.
  const actions = useMemo(
    () =>
      new Map(
        shown.map((document) => [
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
    [shown, project, env, urlEnv, claimRow],
  )

  return (
    <div data-slot="document-tree" className="flex flex-col gap-1">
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
                  open={row.open}
                  depth={row.depth}
                  onToggle={onToggle}
                  item={itemProps(index)}
                  active={index === active}
                />
              ) : (
                <DocumentRow
                  key={row.document.key}
                  document={row.document}
                  slug={project.slug}
                  env={urlEnv}
                  depth={row.depth}
                  gutter={gutter}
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
