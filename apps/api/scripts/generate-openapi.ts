import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildOpenApiDocument } from '../src/openapi'
import { apiDirectory } from '../src/openapi/workspace'
import { createDocsApp } from './docs-app'

/**
 * The repo root, from `apps/api`.
 *
 * The document belongs there rather than beside the code that produces it: it
 * is the artefact `@quillet/sdk` and `@quillet/cli` generate their wire types
 * from, and a workspace reaching into a sibling's source directory for it would
 * be a dependency neither of them declares.
 */
const OUTPUT = join(apiDirectory(), '..', '..', 'openapi.json')

/**
 * Writes `openapi.json`.
 *
 * Two spaces and a trailing newline, so the file reads as a normal source file
 * in a diff and `git diff` never reports the last line as changed. Nothing here
 * is timestamped: the whole point is that regenerating an unchanged API
 * produces an unchanged file.
 */
async function generate(): Promise<void> {
  const app = await createDocsApp()
  try {
    const document = buildOpenApiDocument(app)
    writeFileSync(OUTPUT, `${JSON.stringify(document, null, 2)}\n`)
    process.stdout.write(`Wrote ${OUTPUT}\n`)
  } finally {
    // Nothing was connected, but the container still holds shutdown hooks —
    // and an app left open is a process that never exits.
    await app.close()
  }
}

void generate()
