/**
 * The scopes an MCP client may ask for, by the names the approval page shows
 * as **Read**, **Write** and **Publish** (design §5.5).
 *
 * The names a client sees, in `scopes_supported` and in `scope`; what a token
 * stores is the API's own `content:*` value for each, so nothing new has to be
 * reconciled with roles.
 */
export const USER_SCOPES = ['read', 'write', 'publish'] as const

export type UserScope = (typeof USER_SCOPES)[number]
