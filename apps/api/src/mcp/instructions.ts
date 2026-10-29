/**
 * What the server tells a model about Quillet when it connects (design §6.3).
 *
 * Sent once, in the `initialize` answer, and read by a model that has never
 * seen Quillet before and has nothing else to go on but the tool names. So it
 * says the four things the tools cannot say for themselves: what holds what,
 * how a document is addressed, that saving and publishing are two steps, and
 * where to start. One paragraph, because a client may put it in front of
 * every turn and every sentence here is paid for each time.
 */
export const INSTRUCTIONS =
  'Quillet is a headless CMS. A project holds environments (every project has ' +
  '`prod`; others such as `staging` are added), and documents live in one environment under a ' +
  'key such as `docs/intro`, with one version per locale. Saving a document ' +
  'stores a draft and does not publish it: `publish_documents` is the separate ' +
  'step that makes a draft live for readers, and until it runs nothing a reader ' +
  'sees has changed. Start with `list_projects`, then `list_environments` for ' +
  'the project, and name the project and the environment in every call after that.'
