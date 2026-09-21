/**
 * How many document rows one step of a pass reads.
 *
 * A pass is a walk plus one bulk write per document; the batch is what keeps
 * the walk's cursor from holding an environment's worth of rows in memory. One
 * hundred is `DocumentsQueryService`'s own page size, and the rebuild route's
 * rate limit is what bounds the cost of the whole thing (§5.5).
 */
export const REINDEX_BATCH = 100
