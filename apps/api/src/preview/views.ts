/** The one view in this API that carries a token (§5). */
export type PreviewTokenView = {
  token: string
  expiresAt: Date
  /** The address to open: the environment's `previewUrl` with the scope on it. */
  url: string
}

/**
 * `previewUrl` with `token`, `key` and `locale` appended.
 *
 * Through `URL` rather than string concatenation, so a preview URL that
 * already carries a query (`?secret=…`, a Vercel bypass token) keeps it and
 * gets an `&` rather than a second `?`. The three are `set`, not `append`: a
 * preview URL that already named a `key` was naming the wrong one.
 */
export function previewUrlWith(
  previewUrl: string,
  token: string,
  key: string,
  locale: string,
): string {
  const url = new URL(previewUrl)
  url.searchParams.set('token', token)
  url.searchParams.set('key', key)
  url.searchParams.set('locale', locale)
  return url.toString()
}
