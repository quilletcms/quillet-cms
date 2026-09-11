import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { documentQuery } from '@/api/hooks/documents'
import { qk } from '@/api/keys'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { bareRefNames } from '@/lib/schema-validate'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * How many schemas one document's binding may drag in.
 *
 * A bound rather than a rule: the closure is somebody's design and there is no
 * honest number for how many components a page is made of. It exists so that a
 * schema graph gone wrong — a generated set, a mistake in a `$ref` — cannot
 * turn opening a document into hundreds of requests.
 */
const MAX_SCHEMAS = 32

interface Options {
  slug: string
  env: string
  /** The project's default locale: a schema exists there and nowhere else. */
  locale: string
  /** The schema this document answers to, or `null` for a document with none. */
  name: string | null
  enabled: boolean
}

/**
 * Every schema needed to check one document, by name — the one it is bound to,
 * and everything that one reaches by bare `$ref`.
 *
 * Quillet schemas compose each other by name (§2.1), and a validator handed
 * only the named schema treats every reference as "anything" — so a component
 * slot would go unchecked, and the document would be told it was fine by a
 * schema that had never been read. The server gathers the same closure before
 * it compiles (`resolveRefs` in `apps/api/src/schemas/schemas.service.ts`),
 * which is what makes the two answers comparable at all.
 *
 * Through the same `documentQuery` every other reader of a document uses, so a
 * schema opened in the editor beside this one is the same cache entry: editing
 * it re-checks the document it describes, with no invalidation of its own.
 *
 * The closure is walked over the *cache* rather than kept in state, which is
 * what keeps it to one hook call and no effects: each round's answers are
 * already in the cache by the time the arrival of one re-renders this, so the
 * next name is discovered on the way past. Transitive and cycle-safe — a name
 * already on the list is never added twice, so `page` → `cta` → `page` settles
 * rather than running for ever.
 */
export function useDocumentSchema({
  slug,
  env,
  locale,
  name,
  enabled,
}: Options): Record<string, unknown> {
  const client = useQueryClient()

  const names: string[] = name === null ? [] : [name]
  for (let at = 0; at < names.length && names.length < MAX_SCHEMAS; at += 1) {
    const key = `${SCHEMAS_SEGMENT}/${names[at]}`
    // Only what has already arrived. Every name read here is asked for below in
    // the same render, so a body that is not in the cache yet is one whose
    // arrival will re-render this and be walked then.
    const loaded = client.getQueryData<DocumentView>(qk.document(slug, env, key, locale))
    for (const ref of bareRefNames(loaded?.content)) {
      if (!names.includes(ref) && names.length < MAX_SCHEMAS) names.push(ref)
    }
  }

  return useQueries({
    queries: names.map((schema) => ({
      ...documentQuery(slug, env, `${SCHEMAS_SEGMENT}/${schema}`, locale),
      enabled,
    })),
    // The bodies, by the name each was asked for under. React Query keeps the
    // previous object when the new one is deeply equal, so this is a stable
    // value to validate against rather than a new one every render.
    combine: (results: UseQueryResult<DocumentView>[]): Record<string, unknown> =>
      Object.fromEntries(names.map((schema, index) => [schema, results[index]?.data?.content])),
  })
}
