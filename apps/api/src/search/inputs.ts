/**
 * How many document rows one step of a pass reads.
 *
 * A pass is a walk plus one bulk write per document; the batch is what keeps
 * the walk's cursor from holding an environment's worth of rows in memory. One
 * hundred is `DocumentsQueryService`'s own page size, and the rebuild route's
 * rate limit is what bounds the cost of the whole thing (§5.5).
 */
export const REINDEX_BATCH = 100

/**
 * How many entries one query reads, per locale.
 *
 * There is no deep paging: a caller cannot reach the 201st hit, and `total` is
 * exact for everything a caller *can* reach. The alternative is an exact count
 * over the whole match set plus a sort of it, and the sort is the problem — a
 * sort on `{ $meta: 'textScore' }` cannot be served by the index, so Mongo
 * sorts the matches in memory. A window is what keeps a one-word query against
 * a large environment from being an in-memory sort of the environment.
 */
export const SEARCH_WINDOW = 200
