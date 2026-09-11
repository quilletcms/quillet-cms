import { Link } from '@tanstack/react-router'
import { documentPath } from '@/lib/tree'
import { ValidateResults } from './validate-results'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

interface SchemasTableProps {
  slug: string
  /** The environment the schemas belong to. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  items: SchemaSummary[]
}

/** The folder every schema lives in, and the one the editor should open in. */
const SCHEMAS_PREFIX = '_schemas/'

/**
 * The `_schemas/` folder as a table (spec §6): what exists, which version of it
 * is live, and how much depends on it.
 *
 * A `<caption>` rather than a heading above the table, because it is the
 * table's own name: it is what a screen reader announces on entering it, and
 * what the list of tables on a page is made of.
 *
 * The name links to the ordinary document editor. A schema is a json document
 * like any other — it has a history, it is published, it is checked out by the
 * CLI — and a second editor for it would be a second place to learn.
 */
export function SchemasTable({ slug, env, urlEnv, items }: SchemasTableProps) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Schemas</caption>
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Draft
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Published
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Documents
            </th>
            <th scope="col" className="px-4 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => (
            <tr key={item.name}>
              <td className="px-4 py-2">
                <Link
                  to={documentPath(slug, `${SCHEMAS_PREFIX}${item.name}`)}
                  search={{ env: urlEnv, prefix: SCHEMAS_PREFIX }}
                  className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {item.name}
                </Link>
              </td>
              {/* An em dash rather than "None": a schema whose document has no
                  version at all is a row the listing built from something other
                  than a draft, and there is nothing to say about it. */}
              <td className="px-4 py-2 font-mono text-xs">
                {item.version === null ? '—' : `v${item.version}`}
              </td>
              <td className="px-4 py-2">
                {item.publishedVersion === null ? (
                  <span className="text-muted-foreground">Not published</span>
                ) : (
                  <span className="font-mono text-xs">v{item.publishedVersion}</span>
                )}
              </td>
              <td className="px-4 py-2 tabular-nums">{item.documents}</td>
              <td className="px-4 py-2 text-right">
                <ValidateResults slug={slug} env={env} urlEnv={urlEnv} name={item.name} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
