import { HttpException, HttpStatus } from '@nestjs/common'

/** The body a deletion refused for a group still in use sees. */
export type GroupInUseBody = { error: 'group_in_use'; message: string }

export const GROUP_IN_USE = 'Move its keys and its limits to another group first.'

/**
 * A group deletion refused because a key that is not revoked belongs to the
 * group, or a limit names it.
 *
 * Deleting it would change what those keys read without anyone choosing it: a
 * key would lose the content limited to its group, and a limit would lose a
 * reader. 409 because nothing in the request is wrong — the state of the
 * project refuses it. Its own code rather than `conflict`, which means "you
 * lost a race, retry as you are"; retried as it is, this would be refused again.
 */
export class GroupInUseException extends HttpException {
  constructor() {
    const body: GroupInUseBody = { error: 'group_in_use', message: GROUP_IN_USE }
    super(body, HttpStatus.CONFLICT)
  }
}
