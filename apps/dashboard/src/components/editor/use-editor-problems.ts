import { useMemo } from 'react'
import { isObject } from '@/lib/json-schema-problems'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import { attributeInherited, deepMergeWithFallbacks } from '@/lib/merge'
import { sharedPathsOf, wholePathsOf } from '@/lib/shared-paths'
import { placeProblems } from '@/lib/schema-form/field-problems'
import { analyseSchema, type Analysis, type FieldSpec } from '@/lib/schema-form/simple-schema'
import { mergeProblems, type Problem } from '@/lib/json-schema-problems'
import { useLazyModule } from '@/lib/use-lazy-module'
import { useDocumentSchema } from './use-document-schema'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * The validator, fetched only for a document with a schema to be checked
 * against: `@cfworker/json-schema` is a third of the route's weight, and a
 * Markdown document, a folder's settings or a body with no schema never needs
 * it. Until it arrives there are no problems to show, which is already the
 * contract for a schema still loading.
 */
const loadValidator = () => import('@/lib/schema-validate')

interface Options {
  slug: string
  env: string
  doc: DocumentView
  defaultLocale: string
  /** The default locale's content, only when this is a translation of it. */
  defaultContent?: unknown
  /**
   * Whether the default locale's document is not known yet — still being
   * fetched, or fetched and failed with anything but a 404. Nothing is checked
   * until it is: a translation measured on its raw body would report the very
   * problems this screen exists not to show, for one round trip while the
   * fetch is in flight and for good after a 500. Only a 404 is an answer
   * ("nothing to inherit"), and that one arrives as `defaultContent` being
   * `undefined` with this `false`.
   */
  defaultUnknown: boolean
  /** The draft, parsed — meaningful only while `valid`. */
  content: unknown
  /** Whether the text is JSON at all. */
  valid: boolean
  /** What the API refused the last save for, if it did. */
  serverProblems: Problem[]
}

export interface EditorProblems {
  /** The schema this document answers to, or `null` for one with none. */
  schemaName: string | null
  /** Everything wrong with the body, the browser's and the server's merged. */
  problems: Problem[]
  /**
   * The problems the form has nowhere to put: a body refused as a whole, a
   * path into a property the schema never named. In the JSON view every
   * problem is one of these, because the text has no fields.
   */
  unplaced: Problem[]
  /** What a form over this schema holds, or `null` where no form can be drawn. */
  fields: FieldSpec[] | null
  /**
   * The dotted paths this component shares across locales (§5).
   *
   * Read off the same closure the validation and the drawing already use, so
   * there is one answer rather than three: the merge takes the base's value
   * there, the form draws no control for one on a translation, and the
   * inherited panel leaves it off the list.
   */
  sharedPaths: ReadonlySet<string>
  /**
   * The dotted paths whose value falls back as one — every plural field —
   * from the same closure: the merge takes one locale's forms or the other's
   * there, and the inherited panel lists one that is missing as one field.
   */
  wholePaths: ReadonlySet<string>
  analysis: Analysis | null
  /**
   * Nothing to show a toggle for: either there is no schema, or the bound one
   * has not arrived, or one it is made of has not.
   */
  undecided: boolean
  /**
   * The closure is still on its way, so which view this document opens in is
   * not known yet. Only while it is *on its way*: a schema whose request
   * failed is an answer, and the text is what to show over it.
   */
  loading: boolean
  /** The schema names whose request failed, in the order they were asked for. */
  unreadable: string[]
  /**
   * Whether the closure was cut off at `MAX_SCHEMAS`: the schemas past the
   * bound are never fetched, so the fields they describe are not checked and
   * no form can be drawn.
   */
  truncated: boolean
  /** Asks for the ones that failed again. */
  retry: () => void
}

/**
 * What is wrong with the body, and what a form over it would hold — both read
 * off the same schema closure.
 *
 * The schemas are read as they are *now*, in the project's default locale,
 * which is the version the API validates a save against (`assertBodyValid`
 * there reads `current`) — a draft schema is what its documents are being
 * written for. The whole closure, because one schema may name another.
 *
 * Never awaited and never a state of its own: a schema that is missing, not
 * yet loaded or not an object simply produces less advice, and the save still
 * goes to the one authority on whether the body is acceptable.
 */
export function useEditorProblems({
  slug,
  env,
  doc,
  defaultLocale,
  defaultContent,
  defaultUnknown,
  content,
  valid,
  serverProblems,
}: Options): EditorProblems {
  // Only a structured document has fields to inherit one at a time. A Markdown
  // or text translation either exists or does not, and the screen for the one
  // that does not is `NotTranslated`.
  const inherits = doc.type === 'json' && defaultContent !== undefined

  // Which schema this document answers to, if any — its own or the one its
  // folder hands it, which is the difference `effectiveSchema` already carries.
  // Never for the two reserved kinds: an `_index` body is settings and a
  // `_schemas/…` body *is* a schema, and the API binds neither.
  const schemaName = doc.effectiveSchema ?? null
  const checked =
    doc.type === 'json' && schemaName !== null && !isIndexKey(doc.key) && !isSchemaKey(doc.key)

  const {
    schemas,
    failed: unreadable,
    retry,
    truncated,
  } = useDocumentSchema({ slug, env, locale: defaultLocale, name: schemaName, enabled: checked })

  // The schema this document is checked against, compiled once. The expensive
  // half — a clone and an `$id`-stripping walk of the bound schema and of every
  // schema it composes, then the library's compile — depends on the closure and
  // not on the body, and the problems are re-derived on every keystroke.
  const validator = useLazyModule(loadValidator, checked)
  const compiled = useMemo(
    () =>
      validator !== null && checked && schemaName !== null
        ? validator.compileSchema(schemas[schemaName], schemas)
        : null,
    [validator, checked, schemaName, schemas],
  )

  // The schema this document answers to, as bodies rather than as a verdict:
  // which of its paths are shared is a fact the merge below needs before it can
  // say what a reader would be served.
  // Whether this screen is drawing a translation, which is the one place a
  // shared field has no control: the same condition `SchemaForm` hides by, so
  // the two cannot disagree about which fields exist here.
  const hidesShared = doc.locale !== defaultLocale
  const schemaBody = schemaName === null ? undefined : schemas[schemaName]
  const sharedPaths = useMemo(
    () =>
      checked && isObject(schemaBody) ? sharedPathsOf(schemaBody, schemas) : new Set<string>(),
    [checked, schemaBody, schemas],
  )
  const wholePaths = useMemo(
    () => (checked && isObject(schemaBody) ? wholePathsOf(schemaBody, schemas) : new Set<string>()),
    [checked, schemaBody, schemas],
  )

  // From the parsed draft rather than the text: while the text is not JSON
  // there is no body to check, and the parse error the editor already shows is
  // the only thing worth saying about it.
  //
  // A translation is checked on what a reader would actually be served (spec
  // §4.9): its fields over the default locale's draft, merged by the rule the
  // API validates with (ruling 14). Checking the raw body would report every
  // untranslated required field as missing — which is precisely the document
  // "Start the translation" creates, and the API accepts it. A failure the
  // translation did not cause is worded after the locale it came from, under
  // the same path, so the row and the marker still point at where the field
  // would go. Without a default-locale document there is nothing to inherit,
  // and the raw body is the whole story — but only once that is known: while
  // the default locale is unfetched or unreadable, no answer is the honest one.
  const clientProblems = useMemo(() => {
    if (validator === null || compiled === null || !valid || defaultUnknown) return []
    if (!inherits) return validator.validate(compiled, content)
    const resolved = deepMergeWithFallbacks(defaultContent, content, '', sharedPaths, wholePaths)
    return attributeInherited(
      validator.validate(compiled, resolved.merged),
      content,
      resolved.fallbacks,
      defaultLocale,
    )
  }, [
    validator,
    compiled,
    valid,
    content,
    defaultUnknown,
    inherits,
    defaultContent,
    defaultLocale,
    sharedPaths,
    wholePaths,
  ])
  const problems = useMemo(
    () => mergeProblems(clientProblems, serverProblems),
    [clientProblems, serverProblems],
  )

  // Whether this schema is one a form can be generated from, and what that form
  // holds. `null` until the schema itself has arrived: a document whose binding
  // is still loading has no answer yet, and guessing "no" would put a toggle on
  // screen with the wrong sentence under it.
  //
  // From the same bodies the validation above uses, which is the point — the
  // closure is fetched once and both the checking and the drawing read it.
  const analysis = useMemo(
    () => (checked && isObject(schemaBody) ? analyseSchema(schemaBody, schemas) : null),
    [checked, schemaBody, schemas],
  )
  const fields = analysis?.simple === true ? analysis.fields : null
  // Either the bound schema has not arrived, or one it is made of has not. Both
  // are a fetch in flight rather than an answer, and a tab that said "this
  // schema composes another" for one round trip and then drew a form would
  // have blamed the schema for the wait.
  const undecided = analysis === null || analysis.simple === null
  // Undecided because something is still on its way, as opposed to undecided
  // because there is no schema to wait for, the one there is could not be
  // read, or the closure was cut off and the missing piece will never be
  // asked for. The editor draws a skeleton over the first and the text over
  // the rest: a document nobody can edit is a worse answer than one nobody can
  // check.
  const loading = checked && undecided && unreadable.length === 0 && !truncated

  // The body goes in with the fields: a problem about one block of a list is
  // placed against the component that block says it is, so it is not reported
  // as having nowhere to sit while the form is showing it under a control.
  // The same placement the form makes, including which fields it is not
  // drawing: a refusal about a shared field on a translation has no control to
  // sit under, so it belongs in the list below the editor rather than nowhere
  // at all (§5).
  const unplaced = useMemo(
    () =>
      fields === null
        ? problems
        : placeProblems(fields, problems, content, hidesShared ? sharedPaths : undefined).unplaced,
    [fields, problems, content, hidesShared, sharedPaths],
  )

  return {
    schemaName,
    problems,
    unplaced,
    fields,
    sharedPaths,
    wholePaths,
    analysis,
    undecided,
    loading,
    unreadable,
    truncated,
    retry,
  }
}
