import { z } from 'zod'
import { MAX_FOLDER_DEPTH } from './folder-name'

export const COULD_NOT_CREATE_FOLDER = 'Could not create the folder.'
export const COULD_NOT_SAVE_FOLDER = 'Could not save the folder.'
export const NO_SUCH_FOLDER = 'No such folder.'
export const COULD_NOT_UNDO_MOVE = 'Could not undo the move. Check the folder tree.'
/**
 * The delete's own sibling of the sentence above, not a reuse of it: a caller
 * told "could not undo the move" after asking for a *delete* would go looking
 * for a move nobody made.
 */
export const COULD_NOT_UNDO_DELETE = 'Could not undo the delete. Check the folder tree.'

export const DUPLICATE_NAME = 'A folder of that name is already here.'
export const TOO_DEEP = `Folders cannot nest more than ${MAX_FOLDER_DEPTH} deep.`
export const WOULD_CYCLE = 'A folder cannot be moved inside itself.'
export const NOT_EMPTY = 'This folder is not empty.'

/** A parent is an id, or `null` for the root; absent means the root too. */
const parentId = z.string().nullable().optional()

export const createFolderSchema = z.strictObject({
  name: z.string('Enter a name.'),
  parentId,
})
export type CreateFolderInput = z.infer<typeof createFolderSchema>

export const patchFolderSchema = z.strictObject({
  name: z.string('Enter a name.').optional(),
  parentId,
})
export type PatchFolderInput = z.infer<typeof patchFolderSchema>
