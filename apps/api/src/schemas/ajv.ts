import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { xQuilletKeyword } from './x-quillet'

/**
 * The formats a schema author may name.
 *
 * An allow-list rather than all of `ajv-formats`: every format is one more
 * regular expression run against untrusted data, and the rest of the set
 * (`regex`, `json-pointer`, `hostname`, the IP and numeric formats) is either
 * unbounded or something no content field has ever asked for. A format not on
 * this list fails to compile under `strict`, which is a 422 on the schema
 * rather than a rule that silently never runs.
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
