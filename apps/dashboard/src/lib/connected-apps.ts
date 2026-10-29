/**
 * The apps the Connected apps page offers, in the order the form lists them,
 * each with the name a person recognises it by.
 *
 * An AI assistant reaches Quillet through an MCP server, which signs in with
 * a personal access token minted for it. The server is the same whichever
 * assistant drives it, and reads the same two variables the Quillet CLI
 * does: the API's origin and the credential as `tokenId:secret`. What
 * differs per app is only *where* those two go, which is what `setupFor`
 * spells out.
 */
export const APPS: { id: string; label: string }[] = [
  { id: 'claude-desktop', label: 'Claude Desktop' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'other', label: 'Other' },
]

export function appLabel(app: string): string {
  return APPS.find((candidate) => candidate.id === app)?.label ?? app
}

/** The two variables Quillet's MCP server and CLI read, as a line each. */
export const API_URL_VAR = 'QUILLET_API_URL'
export const CREDENTIAL_VAR = 'QUILLET_MANAGEMENT_KEY'

export interface Credential {
  /** The API's origin — where this dashboard is served from, in a deployment. */
  apiUrl: string
  tokenId: string
  secret: string
}

export interface AppSetup {
  /** What to do, in order, in the app's own words for its settings. */
  steps: string[]
  /** What to paste — the two variables, in the shape the app takes them. */
  snippet: string
}

function envBlock({ apiUrl, tokenId, secret }: Credential): string {
  return `${API_URL_VAR}=${apiUrl}\n${CREDENTIAL_VAR}=${tokenId}:${secret}`
}

/**
 * The set-up for one app, with the credential filled in.
 *
 * Claude Code registers a server from the terminal and takes each variable as
 * a flag; the last argument is the command that starts Quillet's MCP server.
 * Claude Desktop keeps its servers in a JSON file it opens from its settings.
 * ChatGPT reaches a server over HTTPS only, so the server runs somewhere it
 * can be reached and ChatGPT is given that address.
 */
export function setupFor(app: string, credential: Credential): AppSetup {
  switch (app) {
    case 'claude-desktop':
      return {
        steps: [
          'In Claude Desktop, open Settings › Developer › Edit Config. It opens claude_desktop_config.json.',
          'Add Quillet’s MCP server under mcpServers, with these two variables in its env, and restart Claude Desktop.',
        ],
        snippet: envBlock(credential),
      }
    case 'claude-code':
      return {
        steps: [
          'In a terminal, register the server with the two variables as flags. The last argument is the command that starts Quillet’s MCP server.',
        ],
        snippet: [
          'claude mcp add quillet \\',
          `  --env ${API_URL_VAR}=${credential.apiUrl} \\`,
          `  --env ${CREDENTIAL_VAR}=${credential.tokenId}:${credential.secret} \\`,
          '  -- <quillet-mcp-server>',
        ].join('\n'),
      }
    case 'chatgpt':
      return {
        steps: [
          'ChatGPT connects to an MCP server over HTTPS only, so run Quillet’s MCP server somewhere ChatGPT can reach, with these two variables in its environment.',
          'Then, in ChatGPT, open Settings › Connectors › Create and paste that server’s address.',
        ],
        snippet: envBlock(credential),
      }
    // `other`, and any app named by free text: the API no longer keeps a
    // closed list, so whatever this one does not know gets the general set-up.
    default:
      return {
        steps: [
          'Start Quillet’s MCP server with these two variables in its environment, and add it to the app the way it adds any MCP server.',
        ],
        snippet: envBlock(credential),
      }
  }
}
