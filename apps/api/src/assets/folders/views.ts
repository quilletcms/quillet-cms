import type { AssetFolder } from './schemas/asset-folder.schema'

export type FolderView = {
  id: string
  name: string
  /** `null` for a folder at the project root. */
  parentId: string | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** The row fields a view reads; structural so a lean row and a hydrated one both fit. */
export type FolderRow = Pick<
  AssetFolder,
  'name' | 'parentId' | 'createdBy' | 'createdAt' | 'updatedAt'
> & { _id: unknown }

export function toFolderView(folder: FolderRow): FolderView {
  return {
    id: String(folder._id),
    name: folder.name,
    parentId: folder.parentId === null ? null : String(folder.parentId),
    createdBy: folder.createdBy,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  }
}

export type FolderList = { items: FolderView[] }
