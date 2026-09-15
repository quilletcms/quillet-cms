import type { FolderView } from '@/api/hooks/folders'
import { NativeSelect } from '@/components/ui/native-select'

interface FolderSelectProps {
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder a file would move into, or `null` for the root. */
  value: string | null
  onChange: (next: string | null) => void
  id: string
}

/**
 * A folder's full path, built from its own parent chain: "Brand", then
 * "Brand / Logos" for the folder inside it.
 *
 * Walked the same bounded way `FolderBreadcrumb` walks a chain — a visited
 * set rather than a depth budget — so a folder id that names nothing, or a
 * cycle the API should never have allowed to exist, stops the walk instead of
 * looping or under-counting a legal tree of exactly the cap's depth.
 */
function pathOf(folder: FolderView, byId: Map<string, FolderView>): string {
  const names: string[] = []
  const seen = new Set<string>()
  let cursor: FolderView | undefined = folder
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    names.unshift(cursor.name)
    cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
  }
  return names.join(' / ')
}

/**
 * Where to move a file (spec §8): every folder of the project, each option
 * labelled with its full path, plus "All files" for the root.
 *
 * A `<select>` over the flat list rather than a tree widget, deliberately:
 * moving a file is a rare, deliberate act, and a select is reachable by
 * keyboard and by screen reader without a custom widget's worth of ARIA. The
 * options are sorted by path rather than left in the API's own order, so a
 * folder sits near its parent instead of wherever it happened to be created.
 */
export function FolderSelect({ folders, value, onChange, id }: FolderSelectProps) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const options = folders
    .map((folder) => ({ folder, path: pathOf(folder, byId) }))
    .sort((a, b) => a.path.localeCompare(b.path))

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Folder
      </label>
      <NativeSelect
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
      >
        <option value="">All files</option>
        {options.map(({ folder, path }) => (
          <option key={folder.id} value={folder.id}>
            {path}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}
