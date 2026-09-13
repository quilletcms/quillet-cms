import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { SCHEMA_FORMATS, xQuilletKeyword } from './x-quillet'

/** What a caller of `createAjv` has a reason to differ on. */
export type AjvOptions = {
  /**
   * Whether each error carries the schema node that produced it.
   *
   * On for the compile path, and only there: the block-list sentence (§4.2)
   * has to name the components a `oneOf` allowed, `params.passingSchemas` does
   * not carry them, and `verbose` is what puts `parentSchema.oneOf` on the
   * error for `humanise` to read. The cost is three references per error
   * object — no copies — on a body that was going to be refused anyway, and a
   * body that validates constructs no error objects at all.
   *
   * Off by default because the other caller is `metaValidator()`, which is one
   * instance for the whole process: there the same three references would keep
   * the last schema anybody got wrong reachable through `ajv.errors` until the
   * next call, and that path reads only `instancePath` and `message`.
   */
  verbose?: boolean
}

/**
 * A 2020-12 validator configured the way every Quillet schema is read.
 *
 * `strict` so an unknown keyword is an error the author sees rather than a rule
 * that quietly never runs; `allErrors` because an editor fixing a form wants
 * every field named at once; `unicodeRegExp` because a `pattern` has to mean
 * the same thing here as it does in the browser.
 *
 * The formats it registers are `SCHEMA_FORMATS`, which lives beside the
 * keyword so the gate and the engine read one list: `meta-validation` refuses
 * a format outside it on save, so a schema that reaches here naming one is a
 * body stored before that rule existed.
 *
 * `strict` still bites at `compile` rather than at `validateSchema`: an unknown
 * keyword is a perfectly valid *document* by the meta-schema, so
 * meta-validation passes it and the compile is what turns it into a 422 on the
 * schema. Meta-validation is the bound on what may be stored; compiling is the
 * bound on what may be used.
 *
 * A function rather than one shared instance: schemas are addressed by *name*
 * within an environment, so two environments both holding a `hero` would
 * collide in a single instance's schema registry. One instance per environment
 * cache, never shared across projects.
 */
export function createAjv({ verbose = false }: AjvOptions = {}): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    unicodeRegExp: true,
    allowUnionTypes: true,
    verbose,
  })
  addFormats(ajv, [...SCHEMA_FORMATS])
  ajv.addKeyword(xQuilletKeyword)
  return ajv
}
