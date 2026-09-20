import { parseMarkdown } from './parse'
import { serialiseMarkdown } from './serialise'

/**
 * Parse and write back: the engine of the representability check and the
 * subject of the corpus test.
 *
 * A body is canonical when this returns it unchanged, which is what makes
 * opening a document in Visual and closing it again a no-op (§3.1, §8.2).
 */
export const roundTrip = (markdown: string): string => serialiseMarkdown(parseMarkdown(markdown))
