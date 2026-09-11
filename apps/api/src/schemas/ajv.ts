import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { xQuilletKeyword } from './x-quillet'

/**
 * The formats a schema author may name.
 *
 * An allow-list rather than all of `ajv-formats`: every format is one more
 * regular expression run against untrusted data, and the rest of the set
 * (`regex`, `json-pointer`, `hostname`, the IP and numeric formats) is either
 * unbounded or something no content field has ever asked for.
 *
 * A format not on this list is refused under `strict` — but at `compile`, not
 * at `validateSchema`: the meta-schema knows nothing about which formats are
 * registered, so `validateSchemaDocument` accepts such a schema and Task 3's
 * compile step is where the author is told, as a 422 on the schema rather than
 * a 500 on whoever referenced it.
 */
const FORMATS = ['date-time', 'date', 'time', 'uri', 'email', 'uuid'] as const

/**
 * A 2020-12 validator configured the way every Quillet schema is read.
 *
 * `strict` so an unknown keyword is an error the author sees rather than a rule
 * that quietly never runs; `allErrors` because an editor fixing a form wants
 * every field named at once; `unicodeRegExp` because a `pattern` has to mean
 * the same thing here as it does in the browser.
 *
 * `strict` bites at `compile`, though, not at `validateSchema`: an unknown
 * keyword or an unregistered format is a perfectly valid *document* by the
 * meta-schema, so meta-validation passes it and the compile in Task 3 is what
 * turns it into a 422 on the schema. Meta-validation is the bound on what may
 * be stored; compiling is the bound on what may be used.
 *
 * A function rather than one shared instance: schemas are addressed by *name*
 * within an environment, so two environments both holding a `hero` would
 * collide in a single instance's schema registry. One instance per environment
 * cache, never shared across projects.
 */
export function createAjv(): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    unicodeRegExp: true,
    allowUnionTypes: true,
  })
  addFormats(ajv, [...FORMATS])
  ajv.addKeyword(xQuilletKeyword)
  return ajv
}
