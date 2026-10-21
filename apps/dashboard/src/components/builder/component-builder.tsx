import { useMemo, useRef } from 'react'
import { Ban } from 'lucide-react'
import { usePublish, useUnpublish } from '@/api/hooks/publishing'
import { useSchemas } from '@/api/hooks/schemas'
import { isApiError } from '@/api/errors'
import { DocumentStatus } from '@/components/editor/document-status'
import { UnsavedGuard } from '@/components/editor/unsaved-guard'
import { PageBarMeta, TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ComponentVersions } from '@/components/components/component-versions'
import { InstancesList } from '@/components/components/instances-list'
import { useDocumentSchema } from '@/components/editor/use-document-schema'
import { PublishControls } from '@/components/versions/publish-controls'
import { componentLabel } from '@/lib/components'
import { copy } from '@/lib/copy'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { ComponentSettings } from './component-settings'
import { componentNameProblem } from './model'
import { FieldList } from './field-list'
import { pageComponentNotice } from './page-notice'
import { JsonTab } from './json-tab'
import { PreviewTab } from './preview-tab'
import { BUILDER_PANELS, BUILDER_TABS, useBuilderDraft, type BuilderTab } from './use-builder-draft'
import type { components } from '@/api/schema'

/**
 * A failure as a sentence for the person reading it — the same rule the
 * document editor follows: the API writes its own, and anything else is a
 * dropped connection or a bug, whose message was written for a developer.
 */
function readMessage(error: unknown): string {
  return isApiError(error) ? error.message : copy.somethingWentWrong
}

/**
 * Which of this route's addresses still have the draft on them.
 *
 * `?versions=` opens a sheet over the builder and `?env=` is the environment
 * the links carry; `?version=` is the one that replaces the whole screen with
 * a past version, and that is leaving. Module-level so the blocker is not torn
 * down and rebuilt on every keystroke (`unsaved-guard.tsx`).
 */
const KEEPS_DRAFT = (search: Record<string, unknown>) => search.version === undefined

type DocumentView = components['schemas']['DocumentView']
type EnvironmentView = components['schemas']['EnvironmentView']
type ProjectView = components['schemas']['ProjectView']

interface ComponentBuilderProps {
  project: ProjectView
  env: EnvironmentView
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  /** The component's name, or `null` on the New component screen. */
  name: string | null
  doc: DocumentView | null
  /**
   * What a new component starts from instead of an empty one — `pageSeedSchema()`
   * for `/components/new?kind=page`. Meaningless once `doc` is not `null`.
   */
  seed?: Record<string, unknown>
  /**
   * The tab the URL names, for the one tab that has to be linkable. Absent, the
   * remembered Builder/JSON choice decides.
   */
  urlTab?: BuilderTab
  /** Whether `?versions=` has the Versions sheet open (§6.7). */
  versionsOpen?: boolean
  onVersionsChange?: (open: boolean) => void
  /**
   * Awaited after a restore, and the reason it exists: the draft is seeded
   * once, on the way in (`use-builder-draft.ts`), so a body written underneath
   * it is only on screen once this screen has been opened again on it.
   */
  onRestored?: () => void | Promise<void>
}

/**
 * One component, open in the builder (§3.1).
 *
 * The component *is* the document `_schemas/<name>`, so this screen is the
 * document editor's machinery — the draft, the publish controls, the history
 * sheet, the unsaved-changes guard — over a different pair of views.
 */
export function ComponentBuilder({
  project,
  env,
  urlEnv,
  name,
  doc,
  seed,
  urlTab,
  versionsOpen = false,
  onVersionsChange,
  onRestored,
}: ComponentBuilderProps) {
  const draft = useBuilderDraft({
    slug: project.slug,
    env: env.key,
    locale: project.defaultLocale,
    name,
    urlEnv,
    doc,
    seed,
  })
  /**
   * Which tab is on show: the URL's word where it has one, the draft's
   * otherwise.
   *
   * The URL wins so a link into Instances lands there whatever this browser
   * remembers — and only while the draft is not blocked, because a tab that is
   * forced shut is forced shut however you arrived at it.
   */
  const tab = urlTab !== undefined && draft.blocked === null ? urlTab : draft.tab
  const schemas = useSchemas(project.slug, env.key)
  // The referenced components a preview needs to draw a `$ref` inline, fetched
  // only while Preview is actually on screen — the same closure the document
  // editor gathers to validate against (`use-document-schema.ts`), reused
  // rather than rebuilt: `schemas` above is summaries only and carries no
  // bodies to resolve a reference against.
  const documentSchemas = useDocumentSchema({
    slug: project.slug,
    env: env.key,
    locale: project.defaultLocale,
    name,
    enabled: tab === 'preview',
  })
  const publish = usePublish(project.slug, env.key)
  const unpublish = useUnpublish(project.slug, env.key)
  // This document and no other. Publishing takes a batch — a release is many
  // documents at once — but the page bar is about the one that is open.
  // Memoised so the controls are not handed a new array every render.
  const targets = useMemo(() => (doc === null ? [] : [{ key: doc.key, locale: doc.locale }]), [doc])

  // Memoised, and the empty case with it: `taken` is a dependency of the name
  // check, and a fresh `[]` every render would recompute it every render.
  const library = useMemo(() => schemas.data?.items ?? [], [schemas.data])
  const summary = library.find((item) => item.name === name)
  // Every *other* name, not every name: a component's own name is in the
  // library because it is in the library, and telling it that its name is
  // taken is a refusal nobody can act on — the box is disabled.
  const taken = useMemo(
    () => library.flatMap((item) => (item.name === name ? [] : [item.name])),
    [library, name],
  )
  /**
   * Why this name cannot be saved, or `null` — and the reason Save is gated on
   * it as well as on `dirty`.
   *
   * `PUT` is an upsert and there is no precondition a *create* can send: the
   * API refuses `If-Match: *` outright (`apps/api/src/common/http/if-match.ts`)
   * because a validator it never issued must not silently do nothing. So the
   * name check is the whole of the guard, and a Save that ignored it would
   * replace somebody else's component with this one — from a screen that is
   * already drawing "A component with this name already exists in this
   * environment." under the box. The library's other three create paths have
   * carried this rule all along; this one is the door the spec names.
   */
  const nameProblem = name === null ? componentNameProblem(draft.name, taken) : null
  const savable = draft.dirty && !draft.saving && nameProblem === null
  const heading =
    summary !== undefined
      ? componentLabel(summary)
      : draft.component.title || name || 'New component'
  // The other half of §3.4's mitigation — a notice, never a blocked save.
  // Read off `draft.body`, the schema a save would actually send, so it says
  // the same thing whichever tab wrote it last.
  const pageNotice = useMemo(() => pageComponentNotice(draft.body), [draft.body])

  // Outline beside Publish, the default where there is no Publish yet: one
  // violet button per screen, on whichever action moves the work forward.
  const save = (
    <Button
      type="button"
      size="sm"
      variant={doc === null ? 'default' : 'outline'}
      aria-disabled={!savable || undefined}
      className="aria-disabled:opacity-70"
      onClick={() => {
        if (!savable) return
        draft.save()
      }}
    >
      Save
    </Button>
  )

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col gap-4">
      {/* Where the component stands, as the editor says it (spec §5.3): the
          dot pill after the breadcrumb, with the version in its tooltip
          rather than as a bare `v2` among the actions. Nothing on a new
          component, which has no version to stand anywhere yet. */}
      {doc === null ? null : (
        <PageBarMeta>
          <DocumentStatus version={doc.version} publishedVersion={doc.publishedVersion} />
        </PageBarMeta>
      )}
      {/* The editor's arrangement (spec §5.3): the list of versions is the
          quiet one and comes first, and the two that change the component
          come last — Save, then Publish, the screen's one primary (spec §4).
          A component nobody has saved has nothing to publish, so there Save
          is the primary itself. */}
      <TopBarActions>
        {doc === null ? null : (
          <ComponentVersions
            slug={project.slug}
            env={env.key}
            doc={doc}
            name={heading}
            dirty={draft.dirty}
            open={versionsOpen}
            onOpenChange={(next) => onVersionsChange?.(next)}
            onRestored={() => onRestored?.()}
          />
        )}
        {doc === null ? (
          save
        ) : (
          <PublishControls
            slug={project.slug}
            env={env.key}
            document={doc}
            dirty={draft.dirty}
            defaultLocale={project.defaultLocale}
            // Said on the bar's left instead, by `DocumentStatus`.
            status={false}
            // Awaited, both of them: the confirmation stays open until the
            // call lands and closes only if it worked. The publish carries
            // the version the confirmation summarised, so a schema saved by
            // somebody else meanwhile is refused rather than made live.
            onPublish={async (version) => {
              await publish.mutateAsync([{ key: doc.key, locale: doc.locale, version }])
            }}
            onUnpublish={async () => {
              await unpublish.mutateAsync(targets)
            }}
            // Answered inside the confirmation that asked, in front of the
            // overlay rather than behind it — a banner under a modal is a
            // message nobody can read.
            publishError={publish.error === null ? null : readMessage(publish.error)}
            publishErrorCode={isApiError(publish.error) ? publish.error.code : null}
            onPublishClosed={publish.reset}
            unpublishError={unpublish.error === null ? null : readMessage(unpublish.error)}
            onUnpublishClosed={unpublish.reset}
          >
            <Separator orientation="vertical" className="h-6 w-px" />
            {save}
          </PublishControls>
        )}
      </TopBarActions>

      <UnsavedGuard
        dirty={draft.dirty}
        what="content"
        target={name === null ? 'this new component' : `${SCHEMAS_SEGMENT}/${name}`}
        keepsDraft={KEEPS_DRAFT}
      />

      <header className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="font-heading text-2xl font-semibold">{heading}</h1>
        {name === null ? null : <p className="font-mono text-sm text-muted-foreground">{name}</p>}
      </header>

      {draft.banner === null ? null : (
        <Banner tone="error" title="Could not save this component">
          {draft.banner}
          {draft.problems.unplaced.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-0.5">
              {draft.problems.unplaced.map((problem) => (
                <li key={`${problem.path}:${problem.message}`}>
                  {problem.path} — {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
        </Banner>
      )}

      {draft.saved ? <Banner tone="success">Saved.</Banner> : null}

      <BuilderTabs tab={tab} onChange={draft.chooseTab} blocked={draft.blocked} />

      {/* Both panels always exist, and only the one on screen has anything in
          it: a tab pointing at an element that is not there controls nothing,
          and an editor built inside a hidden box has no width to lay its text
          out in. */}
      <div
        id={BUILDER_PANELS.builder}
        role="tabpanel"
        aria-labelledby={`${BUILDER_PANELS.builder}-tab`}
        hidden={tab !== 'builder'}
        className={tab === 'builder' ? 'flex min-h-0 flex-1 flex-col gap-6 pb-8' : undefined}
      >
        {tab !== 'builder' ? null : schemas.isPending ? (
          // Never *disabled* for a listing still in flight (§3.8): a verdict
          // about a body on its way would blame the schema for a round trip.
          // The pickers need the library to say what a field may point at.
          <LoadingState label="Loading the builder" rows={5} />
        ) : (
          <>
            {pageNotice === null ? null : <Banner tone="info">{pageNotice}</Banner>}
            <ComponentSettings
              component={draft.component}
              onChange={draft.setComponent}
              name={name}
              typedName={draft.name}
              onNameChange={draft.setName}
              taken={taken}
              problems={draft.problems}
            />
            <section className="flex flex-col gap-2">
              <h2 className="font-heading text-sm font-medium">Fields</h2>
              {draft.problems.at('x-quillet.order') ? (
                <p className="text-sm text-destructive">{draft.problems.at('x-quillet.order')}</p>
              ) : null}
              <FieldList
                fields={draft.component.fields}
                onChange={(fields) => draft.setComponent({ ...draft.component, fields })}
                label="Fields"
                library={library}
                self={name ?? draft.name}
                base=""
                problems={draft.problems}
                instances={summary?.documents ?? null}
              />
            </section>
          </>
        )}
      </div>

      <div
        id={BUILDER_PANELS.json}
        role="tabpanel"
        aria-labelledby={`${BUILDER_PANELS.json}-tab`}
        hidden={tab !== 'json'}
        className={tab === 'json' ? 'flex min-h-0 flex-1 flex-col' : undefined}
      >
        {tab === 'json' ? (
          <JsonTab value={draft.text} onChange={draft.setText} refused={draft.problems.unplaced} />
        ) : null}
      </div>

      <div
        id={BUILDER_PANELS.preview}
        role="tabpanel"
        aria-labelledby={`${BUILDER_PANELS.preview}-tab`}
        hidden={tab !== 'preview'}
        className={tab === 'preview' ? 'flex min-h-0 flex-1 flex-col' : undefined}
      >
        {/* Mounted only while it is on show, for the same reason Instances is:
            it validates the component to fill the instance picker, which is a
            job with a cost. `draft.body` is the schema a save would send —
            the emitted model, or the parsed text — which is exactly what a
            view of the *draft* has to draw against. */}
        {tab === 'preview' ? (
          <PreviewTab
            schema={draft.body}
            refs={documentSchemas.schemas}
            slug={project.slug}
            env={env.key}
            name={name}
          />
        ) : null}
      </div>

      <div
        id={BUILDER_PANELS.instances}
        role="tabpanel"
        aria-labelledby={`${BUILDER_PANELS.instances}-tab`}
        hidden={tab !== 'instances'}
        className={tab === 'instances' ? 'flex min-h-0 flex-1 flex-col' : undefined}
      >
        {/* Mounted only while it is on show, because the list asks the API to
            re-validate every bound document: a job with a cost is asked for,
            never done on the way past. A component with no name is the New
            component screen, which has no instances by definition. */}
        {tab === 'instances' && name !== null ? (
          <InstancesList
            project={project}
            env={env.key}
            urlEnv={urlEnv}
            name={name}
            item={schemas.data?.items.find((row) => row.name === name)}
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * Builder, JSON, Preview and Instances, as a tablist (§3.1, §9.4).
 *
 * `view-toggle.tsx`'s pattern with two different labels, and a component of its
 * own rather than a prop on that one: the document editor's toggle is about a
 * *document body* and this one is about a *component*, and one component with
 * two vocabularies is how a sentence ends up in the wrong place.
 *
 * Builder and Preview stay *focusable* while they are blocked: `aria-disabled`
 * and not `disabled`, so somebody arriving on either is told why rather than
 * finding a control that cannot be reached and never explains itself.
 */
function BuilderTabs({
  tab,
  onChange,
  blocked,
}: {
  tab: BuilderTab
  onChange: (next: BuilderTab) => void
  blocked: string | null
}) {
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({})

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, at: number) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = BUILDER_TABS[(at + step + BUILDER_TABS.length) % BUILDER_TABS.length]
    tabs.current[next.value]?.focus()
    if (next.value !== tab && (next.value === 'json' || blocked === null)) onChange(next.value)
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div
        role="tablist"
        aria-label="Component view"
        className="flex gap-1 rounded-lg border p-0.5"
      >
        {BUILDER_TABS.map((entry, at) => {
          const stopped =
            (entry.value === 'builder' || entry.value === 'preview') && blocked !== null
          const selected = tab === entry.value
          return (
            <button
              key={entry.value}
              ref={(element) => {
                tabs.current[entry.value] = element
              }}
              type="button"
              role="tab"
              id={`${BUILDER_PANELS[entry.value]}-tab`}
              aria-selected={selected}
              aria-controls={BUILDER_PANELS[entry.value]}
              aria-disabled={stopped || undefined}
              aria-description={stopped ? blocked : undefined}
              // The roving part: one tab stop for the whole list, and the
              // selected tab is the one it lands on.
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, at)}
              onClick={() => {
                if (!stopped && entry.value !== tab) onChange(entry.value)
              }}
              // Not dimmed. `text-muted-foreground` is already 4.73:1 on this
              // ground, and any opacity on top of it lands under AA — at 70%
              // it measures 2.78:1, which axe does not flag and a browser
              // does. The icon is the second carrier instead (§9.4), which is
              // the rule colour alone was never allowed to be.
              className={[
                'flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                selected ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground',
              ].join(' ')}
            >
              {stopped ? <Ban aria-hidden="true" className="size-3.5" /> : null}
              {entry.label}
            </button>
          )
        })}
      </div>
      {blocked === null ? null : <p className="text-xs text-muted-foreground">{blocked}</p>}
    </div>
  )
}
