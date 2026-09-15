/**
 * Why the last move did not happen (spec §7.4).
 *
 * Only a refusal is announced. A move that worked is announced by the tile
 * being somewhere else, which is the whole of the feedback anybody needs, and
 * a line saying "moved" under every successful drag would be a line people
 * learn to stop reading.
 */
export function MoveAlert({ message }: { message: string | null }) {
  if (message === null) return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}
