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
