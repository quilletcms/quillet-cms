import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { SCHEMA_FORMATS, xQuilletKeyword } from './x-quillet'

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
export function createAjv(): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    unicodeRegExp: true,
    allowUnionTypes: true,
    // The block-list sentence (§4.2) has to name the components a `oneOf`
    // allowed, and `params.passingSchemas` does not carry them. `verbose`
    // attaches the failing node itself to each error, so `parentSchema.oneOf`
    // is where `humanise` reads the names from. The cost is three references
    // per error object on a body that was going to be refused anyway, and
    // `validate.ts` caps what is reported at 50 paths.
    verbose: true,
  })
  addFormats(ajv, [...SCHEMA_FORMATS])
  ajv.addKeyword(xQuilletKeyword)
  return ajv
}
