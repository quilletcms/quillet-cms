import { DocumentTree } from './tree'
import { KIND_LABEL, KINDS, type ContentKind } from '@/lib/content-kind'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface ContentSectionsProps {
  project: ProjectView
  /** The environment the trees read, already resolved by the shell route. */
  env: string
  /** The `?env=` the URL carries — passed on unchanged, never resolved. */
  urlEnv: string | undefined
  /** The folder in view: `''` for the top level, otherwise slash-terminated. */
  prefix: string
  /** The document open beside the trees, or `null` when the summary is. */
  openKey: string | null
}

/**
 * The left panel's Content, as four trees of one kind each (spec §4).
 *
 * All four visible at once rather than an accordion: seeing a folder's pages,
 * its documents and its component instances side by side is the reason for
 * splitting them at all, and a split that made you collapse one to read the
 * other would have cost the thing it was for.
 *
 * Three of them share `?prefix=` and move together; Schemas is rooted at
 * `_schemas/` and stays where it is (§4.2). So one folder is seen through three
 * lenses, with the components that shape it listed beside them.
 */
export function ContentSections({ project, env, urlEnv, prefix, openKey }: ContentSectionsProps) {
  return (
    <div className="flex flex-col gap-3">
      {KINDS.map((kind) => (
        <section key={kind} className="flex flex-col gap-0.5">
          {/* Drawn, not announced. The tree below already carries this as its
              `aria-label`, so a heading here would be the same name twice to a
              screen reader — and a panel heading in the page's outline sits
              ahead of the document's own `h1`, which is not where it belongs. */}
          <div
            aria-hidden="true"
            className="px-2 py-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {KIND_LABEL[kind]}s
          </div>
          <DocumentTree
            project={project}
            env={env}
            urlEnv={urlEnv}
            prefix={prefix}
            openKey={openKey}
            kind={kind}
            // One of the four draws it — Documents, arbitrarily, and not
            // because of where it sits in `KINDS`: the link's landing is the
            // *documents* tree's own row, which is what the keyboard tests
            // and the muscle memory built on them read off.
            showUp={kind === 'document'}
            rootPrefix={rootFor(kind)}
          />
        </section>
      ))}
    </div>
  )
}

/**
 * Where a section starts, or `undefined` for one that follows `?prefix=`.
 *
 * Only Schemas has an answer: every schema lives under `_schemas/`, so rooting
 * it there is both the way to keep it from emptying inside a content folder and
 * the way to spare a click through a folder with nothing else in it.
 */
function rootFor(kind: ContentKind): string | undefined {
  return kind === 'schema' ? `${SCHEMAS_SEGMENT}/` : undefined
}
