/**
 * Every query key the dashboard uses, in one place.
 *
 * A factory rather than inline arrays because invalidation is the whole point:
 * a mutation that saves a document has to invalidate the document *and* the
 * listing it appears in, and the two only line up if both spellings come from
 * here. `as const` keeps each key a tuple, so a typo is a compile error rather
 * than a cache entry nobody ever reads again.
 */
export const qk = {
  me: () => ['me'] as const,
  authOptions: () => ['auth-options'] as const,
  /** Which build is running: not the person's and not a project's, so nothing scopes it. */
  about: () => ['about'] as const,
  locales: () => ['locales'] as const,
  projects: () => ['projects'] as const,
  project: (slug: string) => ['project', slug] as const,
  environments: (slug: string) => ['environments', slug] as const,
  environment: (slug: string, env: string) => ['environment', slug, env] as const,
  documents: (slug: string, env: string, params: { prefix?: string; locale?: string }) =>
    ['documents', slug, env, params] as const,
  document: (slug: string, env: string, key: string, locale: string) =>
    ['document', slug, env, key, locale] as const,
  /**
   * A folder's settings, read off its `_index` — its own key, and not the
   * `_index` document's: the two hold different shapes, and a cache entry that
   * was a `FolderMeta` for the tree and a `DocumentView` for the editor was
   * whichever had asked first, with the other one crashing on it.
   */
  folder: (slug: string, env: string, path: string, locale: string) =>
    ['folder', slug, env, path, locale] as const,
  versions: (slug: string, env: string, key: string, locale: string) =>
    ['versions', slug, env, key, locale] as const,
  schemas: (slug: string, env: string) => ['schemas', slug, env] as const,
  /**
   * The documents one component is in force for — the Instances sheet.
   *
   * Its own key rather than a filter on `documents`: instances are found by
   * the binding rather than by a prefix, so the listing this holds is not a
   * page of any `documents` key and invalidating one must not drop the other.
   */
  instances: (slug: string, env: string, name: string) => ['instances', slug, env, name] as const,
  references: (slug: string, env: string, key: string, locale: string) =>
    ['references', slug, env, key, locale] as const,
  /** Every locale of a key at once; not per locale, because the answer is about all of them. */
  translations: (slug: string, env: string, key: string) =>
    ['translations', slug, env, key] as const,
  /**
   * A page of unfinished work, by the view and filters that produced it.
   *
   * The filters are part of the key because they are part of the *answer*: the
   * server decides what matches, so a page fetched for one locale is not a
   * subset of the page for all of them. Every invalidation is the
   * `['work-queue', slug, env]` prefix, which reaches all of them at once.
   */
  workQueue: (
    slug: string,
    env: string,
    params: { view: string; prefix?: string; locale?: string; schema?: string },
  ) => ['work-queue', slug, env, params] as const,
  /**
   * One data lake's fields and each copy's state per locale. Every save or
   * publish of *any* copy invalidates the `['lake-fields', slug, env]` prefix,
   * because a copy does not know which lakes hold it.
   */
  lakeFields: (slug: string, env: string, name: string) =>
    ['lake-fields', slug, env, name] as const,
  /** What a publish of one document would change; per locale because the reach is. */
  publishImpact: (slug: string, env: string, key: string, locale: string) =>
    ['publish-impact', slug, env, key, locale] as const,
  /**
   * A page of a project's files, by the filters that produced it: a search and
   * a type are part of the key, so clearing one is a step back to a page
   * already held rather than a refetch.
   */
  assets: (
    slug: string,
    filters: { q?: string; mime?: string[]; visibility?: 'public' | 'private'; folder?: string },
  ) => ['assets', slug, filters] as const,
  asset: (slug: string, id: string) => ['asset', slug, id] as const,
  assetReferences: (slug: string, id: string) => ['asset-references', slug, id] as const,
  /**
   * The opening of a text file, as the preview dialog reads it. Keyed by the
   * address rather than the id: the bytes behind an address never change, and
   * a private file's signed address is a different one each time it is minted.
   */
  assetText: (url: string) => ['asset-text', url] as const,
  /**
   * A project's folders: one flat list, not filtered or paged — a project's
   * folders are made by hand and number in the dozens, and every screen that
   * shows them (a picker, the left panel's tree) wants the whole thing.
   */
  folders: (slug: string) => ['folders', slug] as const,
  /**
   * One page of a comparison, by the source, the scope and the cursor that
   * produced it — all three are part of the *answer*, not filters on it, so a
   * page fetched under one scope is not a subset of another's.
   */
  compare: (
    slug: string,
    env: string,
    params: { from: string; scope: unknown; cursor: string | null },
  ) => ['compare', slug, env, params] as const,
  promotions: (slug: string, env: string) => ['promotions', slug, env] as const,
  promotion: (slug: string, env: string, id: string) => ['promotion', slug, env, id] as const,
  keys: (slug: string) => ['keys', slug] as const,
  /** A project's access groups and limits: the project's, not an environment's, so no `env`. */
  access: (slug: string) => ['access', slug] as const,
  /** The signed-in person's own tokens: not a project's, so nothing scopes it. */
  tokens: () => ['tokens'] as const,
  /**
   * An authorization request an MCP client opened the approval page with, by
   * every parameter it carries — a different `redirect_uri` or `scope` is a
   * different request, with a different answer.
   */
  authorizeRequest: (params: Record<string, string>) => ['authorize-request', params] as const,
  members: (slug: string) => ['members', slug] as const,
  /** A project's webhook subscriptions: at most twenty, so one key and no filters. */
  webhooks: (slug: string) => ['webhooks', slug] as const,
  webhook: (slug: string, id: string) => ['webhook', slug, id] as const,
  /**
   * One webhook's delivery log, by the status filter that produced it.
   *
   * The filter is part of the key because it is part of the *answer* — the
   * server decides what matches, so a page of failures is not a subset of a
   * page of everything. Every invalidation is the `deliveriesOf` prefix below,
   * which reaches all of them at once.
   */
  deliveries: (slug: string, id: string, status: string | undefined) =>
    ['deliveries', slug, id, status ?? 'all'] as const,
  /**
   * Every delivery listing of one webhook, whatever it was filtered to — the
   * key a mutation invalidates, because a turn-off or a redelivery changes the
   * log under all five filters at once.
   *
   * Here rather than spelled out at each call site, for the reason the rest of
   * this file exists: a prefix typed by hand somewhere else is a prefix that
   * stops matching the moment this one moves.
   */
  deliveriesOf: (slug: string, id: string) => ['deliveries', slug, id] as const,
  delivery: (slug: string, id: string, deliveryId: string) =>
    ['delivery', slug, id, deliveryId] as const,
  /** Every cached delivery detail of one webhook; dropped whole when it is deleted. */
  deliveryOf: (slug: string, id: string) => ['delivery', slug, id] as const,
}
