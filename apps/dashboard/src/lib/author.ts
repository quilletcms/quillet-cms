/**
 * Who did something, in terms the person reading has.
 *
 * `createdBy` is a reference the API writes for machines — `user:<id>` or
 * `key:<keyId>` — and an id on screen tells nobody anything. The signed-in
 * person is "you", a CLI or CI write is named by the key id that did it, which
 * is the string the keys screen shows beside its name, and anything else stays
 * as it arrived rather than being guessed at.
 *
 * Shared by the version history and the file sheet, because "who" is the same
 * question on both and two spellings of it would read as two different facts.
 */
export function author(createdBy: string, me: string | undefined): string {
  if (me && createdBy === `user:${me}`) return 'you'
  const [kind, ...rest] = createdBy.split(':')
  const id = rest.join(':')
  if (kind === 'key' && id) return `key ${id}`
  if (kind === 'user' && id) return `user ${id}`
  return createdBy
}
