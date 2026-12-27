/**
 * The groups a reader sees the API in.
 *
 * Ordered as somebody meets them: sign in, connect an assistant, make a
 * project, invite people, add environments and keys, write content, publish
 * it, push it from a checkout, read it back from the public API. `about` and
 * `health` are last because they are about the installation rather than its
 * content.
 */
export const TAGS = [
  {
    name: 'auth',
    description: 'Registering, signing in, and the session cookie the dashboard uses.',
  },
  {
    name: 'oauth',
    description:
      'Quillet as an OAuth authorization server for MCP assistants: registering a client, ' +
      'approving it, and the token it is issued.',
  },
  { name: 'projects', description: 'Projects: their slug, their locales and their settings.' },
  { name: 'locales', description: 'The locales a project may be authored in.' },
  { name: 'members', description: 'Who works on a project, and at which role.' },
  {
    name: 'environments',
    description:
      'The parallel copies of a project’s content, and the short-lived tokens that open ' +
      'a draft of one on the customer’s own site.',
  },
  { name: 'keys', description: 'Minting, listing and revoking a project’s API keys.' },
  {
    name: 'access',
    description:
      'Access groups, and the folders and data lakes only the delivery keys in some of them read.',
  },
  { name: 'documents', description: 'Reading and writing content, and its version history.' },
  { name: 'schemas', description: 'The JSON Schemas content is written against.' },
  {
    name: 'assets',
    description:
      'Files shared by every environment of a project: uploading, describing and deleting them.',
  },
  { name: 'folders', description: 'The tree a project organises its media library into.' },
  { name: 'publishing', description: 'Deciding what the delivery API serves.' },
  { name: 'sync', description: 'Comparing and pushing a working copy — the routes the CLI calls.' },
  {
    name: 'promotion',
    description:
      'Comparing two environments, copying a chosen subset from one into the other, and ' +
      'the record of every promotion that committed.',
  },
  {
    name: 'import',
    description: 'Restoring a project archive: stage the metadata, upload the bytes, commit.',
  },
  { name: 'delivery', description: 'The public read API: published content, one environment.' },
  {
    name: 'search',
    description: 'Rebuilding the index behind the delivery search route.',
  },
  {
    name: 'webhooks',
    description:
      'Telling another system when content changed: subscriptions, their secrets, and what happened to each delivery.',
  },
  { name: 'about', description: 'Which build of Quillet an installation runs.' },
  { name: 'health', description: 'Liveness and readiness probes.' },
] as const

export type Tag = (typeof TAGS)[number]['name']
