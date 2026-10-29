/**
 * Where this installation's own MCP endpoint and its metadata live, built from
 * `BASE_URL` (§5.1).
 *
 * In one place because three things must spell them identically: the
 * metadata's `resource`, the challenge's `resource_metadata`, and the
 * authorization server's check of a client's `resource` parameter. A client
 * compares these as strings, so a trailing slash on `BASE_URL` must not become
 * a doubled one in any of them.
 */
function origin(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

/** `${BASE_URL}/mcp`: the resource a token for this installation is for. */
export function mcpResourceUrl(baseUrl: string): string {
  return `${origin(baseUrl)}/mcp`
}

/** The protected-resource metadata document the 401 challenge points at. */
export function protectedResourceMetadataUrl(baseUrl: string): string {
  return `${origin(baseUrl)}/.well-known/oauth-protected-resource/mcp`
}

/**
 * Where the dashboard opens one document: its content page, on the
 * environment and in the locale it lives in.
 *
 * Built to the dashboard's own route, `/p/$project/content/$` with `env` and
 * `locale` as search parameters (`routes/_app/p.$project/content.$.tsx`): the
 * key is the splat, so its slashes stay slashes and only each segment is
 * encoded. `env` is named even for the default environment, so the link
 * still opens the same document after somebody changes which one that is.
 *
 * `dashboardOrigin` is the installation that serves the dashboard — the issuer, which
 * in a split deployment is the full instance rather than the one answering
 * `/mcp`.
 */
export function dashboardDocumentUrl(
  dashboardOrigin: string,
  at: { project: string; environment: string; key: string; locale: string },
): string {
  const key = at.key.split('/').map(encodeURIComponent).join('/')
  const search = new URLSearchParams({ env: at.environment, locale: at.locale })
  return `${origin(dashboardOrigin)}/p/${encodeURIComponent(at.project)}/content/${key}?${search}`
}
