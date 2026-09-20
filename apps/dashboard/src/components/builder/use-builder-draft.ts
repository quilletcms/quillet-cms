import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { isApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { FIX_THE_JSON } from '@/components/editor/use-view-choice'
import { copy } from '@/lib/copy'
import { isObject } from '@/lib/json-schema-problems'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { componentPath } from '@/lib/tree'
import { emitSchema, newComponent, parseSchema, type BuilderComponent } from '@/lib/schema-builder'
import {
  holdsText,
  NO_PROBLEMS,
  placeBuilderProblems,
  textTabProblems,
  type BuilderProblems,
} from './model'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * The three views of one draft, and the list of what is made from it (§3.1).
 *
 * `instances` is the odd one and deliberately so: it is not a view of the
 * draft at all, which is why the force below leaves it alone.
 */
export type BuilderTab = 'builder' | 'json' | 'preview' | 'instances'

/**
 * The three panels the Builder/JSON/Preview tabs control.
 *
 * Fixed ids rather than generated ones because each tab's own id is derived
 * from them, and a tab that named a panel nobody could find would be a tablist
 * that says nothing to a screen reader.
 */
export const BUILDER_PANELS: Record<BuilderTab, string> = {
  builder: 'component-builder',
  json: 'component-json',
  preview: 'component-preview',
  instances: 'component-instances',
}

/** The tabs, in the order they are drawn — the builder first, because it is the point. */
export const BUILDER_TABS: readonly { value: BuilderTab; label: string }[] = [
  { value: 'builder', label: 'Builder' },
  { value: 'json', label: 'JSON' },
  { value: 'preview', label: copy.contentPreview },
  { value: 'instances', label: 'Instances' },
]

/** Where one component's choice of tab is remembered, per project and environment. */
export function builderTabStorageKey(slug: string, env: string, name: string): string {
  return `quillet.builder.${slug}.${env}.${name}`
}

/**
 * What was remembered, or `null`.
 *
 * Guarded, as every read of `localStorage` in this dashboard is: it throws in a
 * browser with site data blocked and in a private window out of quota, and a
 * remembered tab must never be the reason a screen fails to open.
 */
function readTab(storageKey: string): BuilderTab | null {
  try {
    const stored = window.localStorage.getItem(storageKey)
    return stored === 'builder' || stored === 'json' ? stored : null
  } catch {
    return null
  }
}

function writeTab(storageKey: string, tab: BuilderTab): void {
  try {
    window.localStorage.setItem(storageKey, tab)
  } catch {
    // The tab on screen is the same either way; it will simply not be
    // remembered next time.
  }
}

/**
 * A body as one string whichever order its keys were written in.
 *
 * `contentHash` canonicalises by sorted key, so this is the same question the
 * API asks about whether anything changed — which is why the field order lives
 * in `x-quillet.order`, an array, rather than in key position (§2.2).
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

interface Options {
  slug: string
  env: string
  /** The project's default locale: a component is not translated content. */
  locale: string
  /** The component's name, or `null` on the New component screen. */
  name: string | null
  /** The `?env=` the URL carries, so a navigation stays in this environment. */
  urlEnv: string | undefined
  /** The document the component is, or `null` for one that does not exist yet. */
  doc: DocumentView | null
  /**
   * What a new component starts from instead of `newComponent()`'s empty one —
   * `pageSeedSchema()` for `/components/new?kind=page`. Ignored once `doc` is
   * not `null`: an existing component's own body is always the authority, and
   * a seed reaching this far on an edit screen would be a body silently
   * overwritten out from under it.
   */
  seed?: Record<string, unknown>
}

export interface BuilderDraft {
  component: BuilderComponent
  setComponent: (next: BuilderComponent) => void
  text: string
  setText: (next: string) => void
  /** The name, which is typed only on the New component screen. */
  name: string
  setName: (next: string) => void
  tab: BuilderTab
  chooseTab: (next: BuilderTab) => void
  /** Why the Builder tab cannot be entered, or `null` (§3.8). */
  blocked: string | null
  dirty: boolean
  save: () => void
  saving: boolean
  /** Whatever the last save said that no control could hold. */
  banner: string | null
  /** Where the last refusal's field messages go (§3.9). */
  problems: BuilderProblems
  /** Whether the last save landed, for the "Saved." banner. */
  saved: boolean
  /** The body a save would send, or `null` while the text is not JSON. */
  body: Record<string, unknown> | null
}

/**
 * One draft, two views of it, and which of them may be shown.
 *
 * The builder holds a `BuilderComponent` and the JSON tab holds text; they are
 * the same draft because every crossing goes through the emitter and the
 * parser, which `schema-builder.ts` proves are inverses. Builder → JSON
 * serialises what the builder holds; JSON → Builder parses the text, and is
 * *refused* rather than lossy when the text is outside the grammar — which is
 * the whole of §3.8's "the builder never rewrites a schema it did not open".
 *
 * The conversion is made on **entering** the Builder tab and not continuously:
 * a person half-way through typing `{"type":"objec` in the JSON tab would
 * otherwise have the builder's model rewritten under their hands.
 */
export function useBuilderDraft({
  slug,
  env,
  locale,
  name,
  urlEnv,
  doc,
  seed,
}: Options): BuilderDraft {
  const navigate = useNavigate()
  const put = usePutDocument(slug, env)

  // The text is the authority while the JSON tab is open, and the model is the
  // authority while the Builder tab is. One `source` says which, so nothing has
  // to guess which of two states is stale.
  const initial = useMemo(() => {
    const content = doc?.content ?? seed ?? emitSchema(newComponent())
    const parsed = parseSchema(content)
    return {
      content,
      text: JSON.stringify(content, null, 2),
      component: parsed.buildable ? parsed.component : newComponent(),
      buildable: parsed.buildable,
    }
    // Once, on the way in: the screen is keyed by the component it is open on,
    // so another component is a fresh mount rather than a body this has to
    // watch for changes. A refetch that replaced the draft under somebody's
    // hands is exactly what a draft exists to prevent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const storageKey = builderTabStorageKey(slug, env, name ?? 'new')
  // The tab this screen opens on, settled once: what was remembered, unless
  // the body cannot be built, in which case there is only one tab to open in.
  const [opening] = useState<BuilderTab>(() =>
    initial.buildable ? (readTab(storageKey) ?? 'builder') : 'json',
  )

  const [source, setSource] = useState<'model' | 'text'>(opening === 'builder' ? 'model' : 'text')
  const [component, setModel] = useState<BuilderComponent>(initial.component)
  /**
   * Which *row* the preview names, by id.
   *
   * `x-quillet.preview` is emitted as a name, and a name is exactly what a
   * rename changes; a row keeps its id through one. So the id is what can
   * follow the field the person actually chose, and the name is recomputed
   * from it on every edit (`setComponent` below).
   */
  const previewId = useRef<string | null>(
    initial.component.fields.find((field) => field.name === initial.component.preview)?.id ?? null,
  )
  const [text, setText] = useState(initial.text)
  const [typedName, setTypedName] = useState('')
  const [problems, setProblems] = useState<BuilderProblems>(NO_PROBLEMS)
  const [banner, setBanner] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [chosen, setChosen] = useState<BuilderTab>(opening)
  // Set once a create has landed, so the unsaved-changes guard is gone before
  // the navigation it would otherwise block: the component exists now, and
  // "leave without saving?" over a component that has just been saved is the
  // screen arguing with itself.
  const [departing, setDeparting] = useState(false)

  /**
   * The builder's own edits, with `x-quillet.preview` kept honest (§3.2).
   *
   * Nothing reconciled it before, and all three ways a field can stop being
   * one the preview may name went the same way: the select's value matched no
   * item, so the trigger drew the empty string — not "None", not the stale
   * name — while the draft kept the old name and the API refused the save
   * (`notAField`, or `PREVIEW_MUST_BE_TEXT` for a retype). The control said
   * nothing at all until a save was attempted, about a thing that was
   * invisible.
   *
   * Only the builder's edits go through here. The JSON → Builder crossing
   * deliberately does not: §3.8 is that the builder never rewrites a schema it
   * did not open, and repointing somebody's `preview` on a tab change would be
   * exactly that.
   */
  const setComponent = useCallback(
    (next: BuilderComponent) => {
      // A pick. Remember the row it named; `''` is None, which names no row.
      if (next.preview !== component.preview) {
        previewId.current =
          next.preview === ''
            ? null
            : (next.fields.find((field) => field.name === next.preview)?.id ?? null)
        setModel(next)
        return
      }
      const row = next.fields.find((field) => field.id === previewId.current)
      // Removed, or no longer a field that holds text: there is nothing left
      // for `preview` to name, and the stale name is a save the API refuses.
      if (previewId.current === null || row === undefined || !holdsText(row)) {
        previewId.current = null
        setModel(next.preview === '' ? next : { ...next, preview: '' })
        return
      }
      // Renamed: follow it — including through the empty middle of somebody
      // clearing the Name box before typing the new one, which reads as None
      // for those keystrokes and comes back with the name.
      setModel(row.name === next.preview ? next : { ...next, preview: row.name })
    },
    [component.preview],
  )

  /**
   * Why the Builder tab cannot be entered, for the text as it stands.
   *
   * Derived rather than only set on a crossing, because the tab has to *say*
   * why before it is pressed (§9.4: the reason is the control's description,
   * not a surprise after the click). Cheap enough for a keystroke: a parse and
   * a walk of a schema somebody is typing by hand.
   */
  const blocked = useMemo(() => {
    if (source === 'model') return null
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return FIX_THE_JSON
    }
    const result = parseSchema(parsed)
    return result.buildable ? null : result.reason
  }, [source, text])

  // The force covers the two tabs that are views of the draft: a preview of a
  // schema that will not parse has nothing to draw, exactly as the builder has
  // nothing to populate. Instances is not a view of the draft and is left
  // alone — being unable to reach it because the schema text is mid-edit would
  // be a new dead end in place of the old one.
  const tab: BuilderTab =
    blocked !== null && (chosen === 'builder' || chosen === 'preview') ? 'json' : chosen

  const chooseTab = useCallback(
    (next: BuilderTab) => {
      if (next === 'preview' || next === 'instances') {
        // Neither is somewhere to land by default on a screen whose point is
        // the fields, so neither is remembered. Preview reads the draft through
        // whichever source is authoritative, so there is nothing to serialise;
        // Instances is a view of what is made from the component, not of the
        // component, so there is nothing to parse either.
        setChosen(next)
        return
      }
      if (next === 'json') {
        // Builder → JSON: what the builder holds, serialised.
        if (source === 'model') setText(JSON.stringify(emitSchema(component), null, 2))
        setSource('text')
        setChosen('json')
        writeTab(storageKey, 'json')
        return
      }
      // JSON → Builder: the text parsed, or a refusal that leaves the tab
      // where it is. `blocked` has already said so on the tab itself, so
      // there is nothing to report here that is not already on screen.
      if (source === 'text') {
        let parsed: unknown
        try {
          parsed = JSON.parse(text)
        } catch {
          return
        }
        const result = parseSchema(parsed)
        if (!result.buildable) return
        setModel(result.component)
        previewId.current =
          result.component.fields.find((field) => field.name === result.component.preview)?.id ??
          null
      }
      setSource('model')
      setChosen('builder')
      writeTab(storageKey, 'builder')
    },
    [component, source, storageKey, text],
  )

  /** The body a save would send, or `null` while the text is not JSON at all. */
  const body = useMemo(() => {
    if (source === 'model') return emitSchema(component)
    try {
      const parsed: unknown = JSON.parse(text)
      return isObject(parsed) ? parsed : null
    } catch {
      return null
    }
  }, [source, component, text])

  // What the draft looked like when it opened, normalised the way the builder
  // writes it: a schema the builder tidied on the way in — an absent
  // `additionalProperties`, an absent `order` — is not an edit somebody made,
  // and warning them about losing it on the way out would be a lie (§3.8 says
  // the next save carries it).
  const [baseline, setBaseline] = useState(
    () =>
      new Set([
        canonical(initial.content),
        ...(initial.buildable ? [canonical(emitSchema(initial.component))] : []),
      ]),
  )
  // Text that is not JSON at all is *always* unsaved work: it is certainly not
  // what is stored, and a Save that reported nothing to save would leave
  // somebody unable to ask why — and the unsaved-changes guard would let them
  // walk away from it without a word.
  const dirty = !departing && (typedName !== '' || body === null || !baseline.has(canonical(body)))

  // Where to go once the API has agreed a new component exists. Held rather
  // than recomputed, because `onSuccess` is not handed what was sent.
  const created = useRef<string | null>(null)

  const save = useCallback(() => {
    if (body === null) {
      setBanner(FIX_THE_JSON)
      return
    }
    const key = name ?? typedName
    setSaved(false)
    setBanner(null)
    created.current = name === null ? key : null
    put.mutate(
      {
        key: `${SCHEMAS_SEGMENT}/${key}`,
        locale,
        body: {
          type: 'json',
          content: body,
          // The document's title *is* the component's title (§2.1). Copied on
          // every save rather than asked for twice: the tree, the library and
          // every picker read document titles, and a component whose file says
          // "Hero block" should not be called "Hero" anywhere.
          title: typeof body.title === 'string' && body.title !== '' ? body.title : null,
        },
        ifMatch: doc?.contentHash ?? null,
      },
      {
        onSuccess: () => {
          setProblems(NO_PROBLEMS)
          setBaseline(new Set([canonical(body)]))
          setSaved(true)
          // The navigation waits a render: see `departing` above.
          if (created.current !== null) setDeparting(true)
        },
        onError: (error: unknown) => {
          if (isApiError(error) && error.hasFieldErrors) {
            // Against whichever draft was saved. A refusal of *text* has
            // nothing to do with what the builder's model happens to hold —
            // and the builder panel is not on screen to hold a message anyway.
            const placed =
              source === 'model'
                ? placeBuilderProblems(error.fields, component)
                : textTabProblems(error.fields)
            setProblems(placed)
            setBanner(placed.unplaced.length > 0 ? error.message : null)
            return
          }
          setProblems(NO_PROBLEMS)
          setBanner(isApiError(error) ? error.message : copy.somethingWentWrong)
        },
      },
    )
  }, [body, component, doc?.contentHash, locale, name, put, source, typedName])

  useEffect(() => {
    if (!departing || created.current === null) return
    const name = created.current
    created.current = null
    void navigate({
      to: componentPath(slug, name),
      search: { env: urlEnv },
      // The empty builder is not somewhere Back should return to for a
      // component that now exists.
      replace: true,
    })
  }, [departing, navigate, slug, urlEnv])

  const onComponentChange = useCallback(
    (next: BuilderComponent) => {
      setComponent(next)
      setSaved(false)
    },
    [setComponent],
  )

  const onTextChange = useCallback((next: string) => {
    setText(next)
    setSaved(false)
  }, [])

  return {
    component,
    setComponent: onComponentChange,
    text,
    setText: onTextChange,
    name: name ?? typedName,
    setName: setTypedName,
    tab,
    chooseTab,
    blocked,
    dirty,
    save,
    saving: put.isPending,
    banner,
    problems,
    saved,
    body,
  }
}
