/**
 * What the server tells a model about Quillet when it connects (design §6.3).
 *
 * Sent once, in the `initialize` answer, and read by a model that has never
 * seen Quillet before and has nothing else to go on but the tool names. So it
 * says the four things the tools cannot say for themselves: what holds what,
 * how a document is addressed, that saving and publishing are two steps, and
 * where to start. It names no environment as a given: a project's are named
 * by whoever created it, new ones default to `prod` and older ones to `main`,
 * so `list_environments` is the only honest answer. One paragraph, because a
 * client may put it in front of every turn and every sentence here is paid for
 * each time.
 */
export const INSTRUCTIONS =
  'Quillet is a headless CMS. A project holds one or more environments, ' +
  'named per project (often `prod`, but never assume one), and documents live ' +
  'in one environment under a key such as `docs/intro`, with one version per ' +
  'locale. Saving a document stores a draft and does not publish it: ' +
  '`publish_documents` is the separate step that makes a draft live for ' +
  'readers, and until it runs nothing a reader sees has changed. Start with ' +
  '`list_projects`, then `list_environments` for the project to learn its ' +
  'environment names, and name the project and the environment in every call ' +
  'after that.'
