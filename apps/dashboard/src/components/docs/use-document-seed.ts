import { useMemo } from 'react'
import { useFolderMetas } from '@/api/hooks/documents'
import { useDocumentSchema } from '@/components/editor/use-document-schema'
import { folderOf } from '@/lib/key'
import { isSingletonSchema } from '@/lib/components'
import { seedFor } from '@/lib/schema-seed'

interface Options {
  slug: string
  env: string
  /** The project's default locale: a schema and a folder's settings live there. */
  locale: string
  /**
   * The locale the document is created in. A plural is seeded with this
   * locale's forms, because the API measures it against the row's own locale.
   */
  documentLocale: string
  /** The key as typed so far; its folder decides which schema is in force. */
  key: string
  /** Only a structured document has a body a schema describes. */
  enabled: boolean
}

/**
 * The body a new document at `key` should start with, given the schema its
 * folder would hold it to.
 *
 * The folder's word is inherited the way the API inherits it
 * (`effectiveSchemaOf` in `apps/api/src/documents/views.ts`): the nearest
 * ancestor with a `defaultSchema` wins, the root included. Every ancestor's
 * settings are asked for at once rather than one level per render — the tree
 * has usually read most of them already, so this is mostly a cache hit — and
 * the closure of the schema that wins is fetched through the editor's own hook,
 * so a required property that is itself a named schema is seeded too.
 *
 * `ready` is for the Create button: a document created before the schema has
 * arrived would be created empty and refused, which is the thing this exists
 * to stop. A schema that could not be read does not hold the button — the API
 * is the authority on the body, and its refusal is the honest answer then.
 */
export function useDocumentSeed({ slug, env, locale, documentLocale, key, enabled }: Options): {
  content: object
  ready: boolean
  /**
   * The component in force where it is a singleton, and `null` otherwise.
   *
   * A singleton has exactly one instance and it lives at a key of its own, so a
   * folder bound to one is a folder no new document belongs in (§6.6). The
   * dialog says so rather than sending a request the API refuses.
   */
  singleton: string | null
} {
  const folders = useMemo(() => ancestorsOf(folderOf(key)), [key])
  const metas = useFolderMetas(slug, env, enabled ? folders : [], locale)

  // Nearest first: `folders` is deepest first, so the first opinion wins.
  const name = enabled
    ? (metas.find((meta) => meta.data?.defaultSchema)?.data?.defaultSchema ?? null)
    : null
  const foldersSettled = metas.every((meta) => !meta.isPending)

  const { schemas, failed } = useDocumentSchema({
    slug,
    env,
    locale,
    name,
    enabled: enabled && name !== null,
  })
  const schema = name === null ? undefined : schemas[name]
  const schemaSettled = name === null || schema !== undefined || failed.includes(name)

  const content = useMemo(
    () => (schema === undefined ? {} : seedFor(schema, schemas, documentLocale)),
    [schema, schemas, documentLocale],
  )

  return {
    content,
    ready: !enabled || (foldersSettled && schemaSettled),
    singleton: name !== null && isSingletonSchema(schema) ? name : null,
  }
}

/** `a/b/` → `['a/b/', 'a/', '']`: the folder, its ancestors, and the root last. */
export function ancestorsOf(folder: string): string[] {
  const chain: string[] = []
  let at = folder
  while (at !== '') {
    chain.push(at)
    at = folderOf(at.slice(0, -1))
  }
  chain.push('')
  return chain
}
