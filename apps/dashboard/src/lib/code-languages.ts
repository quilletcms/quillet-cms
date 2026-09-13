import type { Extension } from '@codemirror/state'
import type { CodeLanguage } from './schema-form/field-spec'

/**
 * One loader per package rather than one per language: `javascript`,
 * `typescript`, `jsx` and `tsx` are all `@codemirror/lang-javascript` with
 * different options, which is a fact about the package and belongs here rather
 * than in thirteen entries that would drift. `plain` and `shell` load nothing
 * and are drawn unhighlighted — CodeMirror is a perfectly good plain editor,
 * and a grammar nobody asked for is a request nobody needed.
 *
 * Every specifier is a dynamic import, which is what keeps each Lezer grammar
 * in a chunk of its own: a component with a JSON field must not cost a page
 * the Python parser. The lint guard makes a static one an error.
 */
export const LANGUAGE_LOADERS: Record<CodeLanguage, (() => Promise<Extension>) | null> = {
  plain: null,
  shell: null,
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  tsx: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true }),
  json: async () => (await import('@codemirror/lang-json')).json(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
}

/** What the label beside the editor says, which is the language a person reads. */
export const LANGUAGE_NAMES: Record<CodeLanguage, string> = {
  plain: 'Plain text',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  markdown: 'Markdown',
  yaml: 'YAML',
  python: 'Python',
  sql: 'SQL',
  shell: 'Shell',
}
