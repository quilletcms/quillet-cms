import { copy } from '@/lib/copy'

/**
 * Where an AI assistant reaches this Quillet: its MCP server, on the same
 * origin as the dashboard (design §7.2).
 *
 * Most apps need nothing else. Claude, ChatGPT and any client that speaks the
 * MCP authorization flow are given this URL, find the sign-in authority from
 * the server's own `.well-known` document, open the approval page, and are
 * handed a token of their own — so there is no credential to copy and nothing
 * here quotes one. The two snippets further down are for the clients that
 * cannot do that and take a header instead.
 */
export function mcpUrl(origin: string): string {
  return `${origin}/mcp`
}

/**
 * The bearer value a header-configured client sends: the token id and the
 * secret, joined by a dot (`qt_<id>.qs_<secret>`). One string, because an
 * `Authorization: Bearer` header carries one; the API splits it at the first
 * dot, so a secret that ever held one of its own would still arrive whole.
 */
export function bearerOf(tokenId: string, secret: string): string {
  return `${tokenId}.${secret}`
}

/**
 * Claude Code's one-line registration: the remote server over streamable
 * HTTP, with the bearer as a header, so nothing is installed and nothing runs
 * locally. `quillet` is the name Claude Code lists it under.
 */
export function claudeCodeCommand(origin: string, bearer: string): string {
  return `claude mcp add --transport http quillet ${mcpUrl(origin)} --header "Authorization: Bearer ${bearer}"`
}

/**
 * The `mcpServers` entry LM Studio's `mcp.json` takes, as do most clients
 * that keep their servers in a JSON file: a URL and the headers to send with
 * it. Pretty-printed, because it is pasted into a file somebody will read
 * again.
 */
export function mcpJsonSnippet(origin: string, bearer: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        quillet: {
          url: mcpUrl(origin),
          headers: { Authorization: `Bearer ${bearer}` },
        },
      },
    },
    null,
    2,
  )
}

/**
 * The three scopes a connected app may hold, in the order they escalate —
 * the order the API stores them in — each named and explained in the
 * approval page's own words, so a connection minted here and one approved
 * there are described identically.
 *
 * `assets:private` is a delivery key's scope and never a person's, which is
 * why it is not on offer.
 */
export const USER_SCOPES: {
  scope: 'content:read' | 'content:write' | 'content:publish'
  label: 'Read' | 'Write' | 'Publish'
  description: string
}[] = [
  {
    scope: 'content:read',
    label: copy.approveApp.scopes.read.label,
    description: copy.approveApp.scopes.read.help,
  },
  {
    scope: 'content:write',
    label: copy.approveApp.scopes.write.label,
    description: copy.approveApp.scopes.write.help,
  },
  {
    scope: 'content:publish',
    label: copy.approveApp.scopes.publish.label,
    description: copy.approveApp.scopes.publish.help,
  },
]

/**
 * A scope's name as the approval page says it — Read, Write, Publish — or the
 * scope itself for one the list does not know, so a scope the API grows later
 * is shown as what it is rather than hidden.
 */
export function scopeLabel(scope: string): string {
  return USER_SCOPES.find((each) => each.scope === scope)?.label ?? scope
}
