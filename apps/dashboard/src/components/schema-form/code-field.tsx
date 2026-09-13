import { lazy, Suspense, useEffect, useState } from 'react'
import { LoadingState } from '@/components/states/loading-state'
import { LANGUAGE_LOADERS } from '@/lib/code-languages'
import { LANGUAGE_NAMES } from '@/lib/schema-form/field-spec'
import type { Extension } from '@codemirror/state'
import type { FieldWiring } from '@/components/form/field'
import type { CodeLanguage } from '@/lib/schema-form/field-spec'

/**
 * The editing surface, fetched only for a document that has a code field —
 * the same bargain `markdown-field.tsx` makes.
 */
const CodeSurface = lazy(async () => ({
  default: (await import('./code-surface')).CodeSurface,
}))

interface CodeFieldProps {
  value: unknown
  onChange: (next: unknown) => void
  /** What the field is called; the editing surface answers to it too. */
  label: string
  language: CodeLanguage
  required: boolean
  wiring: FieldWiring
  /**
   * Which loader runs for which language.
   *
   * A prop with the table above as its default, so a test can watch one run
   * without standing in front of the module registry.
   */
  loaders?: Record<CodeLanguage, (() => Promise<Extension>) | null>
}

/**
 * A string a schema asked to be written as code, in the language it named
 * (§3.5).
 *
 * The grammar arrives after the editor does, and that is deliberate: a field
 * that waited for a parser before showing anything would be a blank box on a
 * slow connection, and unhighlighted code is still code. So the surface mounts
 * with whatever is loaded and reconfigures itself when the rest lands.
 */
export function CodeField({
  value,
  onChange,
  label,
  language,
  required,
  wiring,
  loaders = LANGUAGE_LOADERS,
}: CodeFieldProps) {
  // Keyed by the language it is for, rather than cleared when the language
  // changes: clearing would be a `setState` in an effect body, and a grammar
  // that belongs to the language before last is simply not this field's.
  const [loaded, setLoaded] = useState<{ language: CodeLanguage; grammar: Extension } | null>(null)
  const grammar = loaded?.language === language ? loaded.grammar : null

  useEffect(() => {
    const load = loaders[language]
    if (load === null || load === undefined) return
    let live = true
    void load().then(
      (extension) => {
        if (live) setLoaded({ language, grammar: extension })
      },
      // A grammar that will not load is a field drawn without highlighting,
      // which is what `plain` already is: the value is still editable and the
      // save is still the authority. Nothing to say to the person about it.
      () => {},
    )
    return () => {
      live = false
    }
  }, [language, loaders])

  return (
    <div className="flex flex-col gap-1">
      <Suspense fallback={<LoadingState label="Loading the editor" rows={3} />}>
        <CodeSurface
          value={typeof value === 'string' ? value : ''}
          // An emptied editor is a property the document does not have, the
          // same as an emptied box.
          onChange={(next) => onChange(next === '' ? undefined : next)}
          label={label}
          required={required}
          wiring={wiring}
          grammar={grammar}
        />
      </Suspense>
      {/* Which language this field is in, where somebody about to type in it
          is looking: the schema chose it and the editor gives no other sign,
          so a YAML field and a JSON one would be the same grey box. */}
      <p className="text-xs text-muted-foreground">{LANGUAGE_NAMES[language]}</p>
    </div>
  )
}
