# Quillet Conflict Recovery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a save is refused because someone else saved first, the editor keeps every local edit, shows what each side changed against the version that was loaded, lets the person build a result and save it against the latest version — and a second conflict keeps that result too.

**Architecture:** Deliverable 4 of `docs/reviews/2026-09-17-cms-next-iteration.md`. No API change: the `If-Match` contract already refuses a stale save with 409 `conflict`, and the recovery is a client workflow over the existing `GET document` read and the same `PUT`. `useDocumentDraft` already holds three of the four values the review names — `baseline` (the text the local edit started from), `draft` (yours) and `head` (the hash the save was made against); the conflict adds `latest` (fetched straight from the API, not through the route's query, so nothing re-renders the metadata form over the person's values) and `conflictMetadata` (the metadata the refused save carried). A `ConflictRecovery` panel replaces the editor body while open: two line diffs (base → theirs, base → yours) rendered as lists with `+`/`−` markers and words, a per-field metadata choice, an editable result in the document's own editor, reset-to-yours / reset-to-latest with a confirmation when the result was hand-edited, and "Save resolved version", which is an ordinary `PUT` with `If-Match` set to the latest version's hash. A second 409 fetches the latest again and keeps the result. Recovery state is React state under the editor, which the route keys by `document@locale`, so it dies with the document, the environment, or the session — no browser storage.

**Tech Stack:** React 19, TanStack Query/Router, CodeMirror 6 (already the JSON/Markdown editor), Vitest + Testing Library + MSW. API untouched.

**Spec:** `docs/reviews/2026-09-17-cms-next-iteration.md` §4 "Conflict recovery" (lines 330–402).

## Design decisions settled here

1. **The comparison is textual, per line, for every document type.** JSON is compared as the editor's own serialisation (`serialise` from `use-document-draft.ts`, so a restore does not look like a change). Field-level JSON comparison is deferred, as the review allows.
2. **The concurrency token stays content-only.** `contentHash` covers the body; a metadata-only change by someone else is not detected by `If-Match`, and the review says not to claim otherwise. The recovery therefore shows *both* sides' metadata whenever a conflict is open, field by field, and the person chooses per field. The README says what the token covers.
3. **Latest is fetched outside the query cache** (`api.GET` directly), because writing it into `qk.document` would re-render the route's `doc` prop and `MetadataForm` resets its fields to the prop (`metadata-form.tsx:311-315`). The person's metadata is kept as the values the refused save carried (`conflictMetadata`).
4. **Result starts as yours.** Reset-to-latest replaces it with the latest body and picks "latest" for every metadata field; reset-to-yours the opposite. Either asks first when the result differs from both.
5. **Cancel closes the panel and keeps the draft and the conflict banner.** Reload stays as it is today (with its confirmation and "Restore them").
6. **Permission loss or a missing document while fetching latest** shows the error in the panel with Retry; the result is never replaced. A 401 goes through the existing unauthorised handler (session end clears the cache; the editor unmounts with the route).

## Global Constraints

- **Branch:** `feat/cms-next-iteration`. Never push; the user merges.
- **No new dependency** (no diff library; the line diff is written here).
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell. `node_modules` is installed.
- **Dashboard tests** under `apps/dashboard/test/`; single file: `npm test -w apps/dashboard -- test/routes/document.test.tsx`. Full: `npm test -w apps/dashboard`. Then `npm run lint` and `npm run build` before committing.
- **Playwright must NOT be run from this worktree.**
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Short docblocks that say *why*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>`.
- **Never weaken an existing assertion.** The five conflict tests in `document.test.tsx` (lines 317-460) keep passing as they are.
- **Vocabulary on screen:** "Your edits", "Latest saved", "the version you loaded", "result", "Save resolved version". Not "merge", "base", "revision", "hash".
- **Colour is never the sole carrier**: diff lines carry a `+`/`−` marker and an accessible label, not only a background.

---

## File Structure

```
apps/dashboard/src/
  lib/text-diff.ts                          NEW. diffLines(before, after): DiffLine[]
  components/editor/use-document-draft.ts   + latest, conflictMetadata, fetchLatest(), resolved(saved)
  components/editor/conflict-recovery.tsx   NEW. The panel
  components/editor/line-diff.tsx           NEW. Renders DiffLine[] as an accessible list
  components/editor/metadata-choice.tsx     NEW. Per-field yours/latest
  components/editor/document-editor.tsx     banner action; renders the panel in place of the body
apps/dashboard/test/
  lib/text-diff.test.ts                     NEW
  editor/line-diff.test.tsx                 NEW
  editor/metadata-choice.test.tsx           NEW
  routes/document-conflict.test.tsx         NEW. The workflow end to end through the route
README.md, docs/feature-status.md
```

---

### Task 1: A line diff, and its rendering

**Files:**
- Create: `apps/dashboard/src/lib/text-diff.ts`, `apps/dashboard/src/components/editor/line-diff.tsx`
- Test: `apps/dashboard/test/lib/text-diff.test.ts`, `apps/dashboard/test/editor/line-diff.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }
  export function diffLines(before: string, after: string): DiffLine[]
  export const DIFF_LINE_LIMIT = 2000
  export function LineDiff({ before, after, label }: { before: string; after: string; label: string }): JSX.Element
  ```

- [ ] **Step 1: Failing unit tests**

```ts
import { diffLines, DIFF_LINE_LIMIT } from '@/lib/text-diff'

describe('diffLines', () => {
  it('reports identical text as all the same', () => {
    expect(diffLines('a\nb', 'a\nb')).toEqual([{ kind: 'same', text: 'a' }, { kind: 'same', text: 'b' }])
  })
  it('marks an inserted and a removed line, keeping the common ones', () => {
    expect(diffLines('a\nb\nc', 'a\nx\nc')).toEqual([
      { kind: 'same', text: 'a' }, { kind: 'removed', text: 'b' }, { kind: 'added', text: 'x' }, { kind: 'same', text: 'c' },
    ])
  })
  it('handles an empty side', () => {
    expect(diffLines('', 'a')).toEqual([{ kind: 'added', text: 'a' }])
    expect(diffLines('a', '')).toEqual([{ kind: 'removed', text: 'a' }])
  })
  it('prefers the longest common subsequence, so a moved block is one removal and one addition', () => {
    expect(diffLines('a\nb\nc\nd', 'b\nc\nd\na')).toEqual([
      { kind: 'removed', text: 'a' }, { kind: 'same', text: 'b' }, { kind: 'same', text: 'c' }, { kind: 'same', text: 'd' }, { kind: 'added', text: 'a' },
    ])
  })
  it('gives up on a text over the limit and shows both sides whole', () => {
    const big = Array.from({ length: DIFF_LINE_LIMIT + 1 }, (_, i) => `l${i}`).join('\n')
    const out = diffLines(big, 'x')
    expect(out.filter((l) => l.kind === 'removed')).toHaveLength(DIFF_LINE_LIMIT + 1)
    expect(out.filter((l) => l.kind === 'added')).toEqual([{ kind: 'added', text: 'x' }])
  })
})
```

- [ ] **Step 2: Implement**

```ts
/**
 * A line diff for the conflict view: the longest common subsequence over
 * lines, by dynamic programming. Quadratic in lines, which is fine for a
 * document and not for a dump — past `DIFF_LINE_LIMIT` lines on either side
 * it stops pretending and reports one side removed and the other added, so
 * the screen still shows both texts whole rather than hanging.
 */
export const DIFF_LINE_LIMIT = 2000

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  if (a.length > DIFF_LINE_LIMIT || b.length > DIFF_LINE_LIMIT) {
    return [...a.map((text) => ({ kind: 'removed' as const, text })), ...b.map((text) => ({ kind: 'added' as const, text }))]
  }
  // lcs[i][j] = length of the LCS of a[i..] and b[j..]
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0, j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++ }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { out.push({ kind: 'removed', text: a[i] }); i++ }
    else { out.push({ kind: 'added', text: b[j] }); j++ }
  }
  while (i < a.length) out.push({ kind: 'removed', text: a[i++] })
  while (j < b.length) out.push({ kind: 'added', text: b[j++] })
  return out
}
```

(Check the "moved block" expectation against this tie-break; if the algorithm yields the equivalent `added a` first, adjust the *test's* expected order, not the semantics — both are valid LCS outputs; say which in the report.)

- [ ] **Step 3: The renderer and its test**

`line-diff.tsx`: an `<ol aria-label={label} className="font-mono text-xs">` of `<li>` per line, each with a leading `<span aria-hidden>` marker (`+`, `−`, or a space), a visually-hidden word (`Added: ` / `Removed: `) for screen readers, and a background tone by kind. Changed lines only, plus up to two `same` lines of context on each side of a change (collapse longer runs into a `<li>` `… N unchanged lines …`). Test: renders markers and hidden words; collapses context; identical text says `No changes.`

- [ ] **Step 4: Run, lint, build, commit**

```bash
npm test -w apps/dashboard -- test/lib/text-diff.test.ts test/editor/line-diff.test.tsx && npm run lint && npm run build
git add apps/dashboard/src/lib/text-diff.ts apps/dashboard/src/components/editor/line-diff.tsx apps/dashboard/test/lib/text-diff.test.ts apps/dashboard/test/editor/line-diff.test.tsx
git commit -m "feat(dashboard): a line diff for comparing two versions of a document

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 2: The recovery panel — compare, build a result, save it against the latest

**Files:**
- Modify: `apps/dashboard/src/components/editor/use-document-draft.ts`
- Create: `apps/dashboard/src/components/editor/conflict-recovery.tsx`, `apps/dashboard/src/components/editor/metadata-choice.tsx`
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx:489-533` (banner), `:227-269, 334-368` (body rendering)
- Test: `apps/dashboard/test/routes/document-conflict.test.tsx`, `apps/dashboard/test/editor/metadata-choice.test.tsx`

**Interfaces:**
- Consumes: `diffLines`, `LineDiff` (Task 1); `serialise`/`serialiseContent` (`use-document-draft.ts:43-56`); `usePutDocument`; `DocumentBody` (`document-body.tsx`).
- Produces, on `useDocumentDraft`'s return value:
  ```ts
  conflictMetadata: DocumentMetadata | null    // what the refused save carried; null when no conflict
  baseline: string                              // already state; now returned — the text the local edit started from
  resolved: (saved: DocumentView) => void      // after a successful resolved save: sets draft/baseline/head, clears conflict + discarded
  ```
  and the panel:
  ```ts
  export function ConflictRecovery({ slug, env, document, draft, baseline, conflictMetadata, onResolved, onCancel }): JSX.Element
  export type MetadataSide = 'yours' | 'latest'
  export function MetadataChoice({ yours, latest, choice, onChange }): JSX.Element   // one row per differing field, radios named `${field}: yours` / `${field}: latest`
  ```

- [ ] **Step 1: Failing route tests**

`apps/dashboard/test/routes/document-conflict.test.tsx`, reusing `document.test.tsx`'s helpers verbatim (copy `HERO`, `THEIRS`, `somebodyElseSavesFirst`, `recordIfMatch`, `retype`, `saveButton`, `editor`, `preferJsonView` — or export them from a shared `test/routes/document-helpers.ts` and import in both files). The MSW `GET documents/*` answers from `state.documents`, so "someone else saved" is `state.documents.set(id, { ...row, content: { title: 'Theirs' }, contentHash: hash({ title: 'Theirs' }), version: 2 })` *before* the local save, so the real PUT handler refuses it (the header earned the 409).

```ts
function theirsLanded(content = { title: 'Theirs' }, extra = {}) {
  const id = documentId('landing/hero', 'en-US')
  const row = state.documents.get(id)!
  state.documents.set(id, { ...row, ...extra, content, contentHash: hash(content), version: 2 })
}

it('offers to compare, and shows both sides against the version that was loaded', async () => {
  const { container } = await renderRoute(HERO)
  retype(container, '{\n  "title": "Mine"\n}')
  theirsLanded()
  await userEvent.click(saveButton())
  await screen.findByText(CONFLICT)
  await userEvent.click(screen.getByRole('button', { name: 'Compare and resolve' }))
  const panel = await screen.findByRole('region', { name: 'Resolve the conflict' })
  expect(within(panel).getByRole('list', { name: 'Their changes' })).toHaveTextContent('Removed: "title": "Hello"')
  expect(within(panel).getByRole('list', { name: 'Their changes' })).toHaveTextContent('Added: "title": "Theirs"')
  expect(within(panel).getByRole('list', { name: 'Your changes' })).toHaveTextContent('Added: "title": "Mine"')
  expect(panel).toHaveTextContent('Latest saved is v2')
  // The result starts as yours.
  expect(within(panel).getByRole('textbox', { name: 'Result' })).toHaveValue(expect.stringContaining('Mine'))
})

it('saves the result against the latest version and returns to the editor on it', async () => {
  const sent = recordIfMatch()
  ...open the panel as above; edit the result to {"title": "Both"}...
  await userEvent.click(screen.getByRole('button', { name: 'Save resolved version' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Resolve the conflict' })).toBeNull())
  expect(sent.headers.at(-1)).toBe(`W/"${hash({ title: 'Theirs' })}"`)
  expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({ title: 'Both' })
  expect(screen.queryByText(CONFLICT)).toBeNull()
  expect(editor()).toHaveTextContent('Both')
  expect(within(topBar()).getByText('v3')).toBeInTheDocument()
})

it('keeps the result and refreshes the comparison when someone saves again before the resolved save', async () => {
  ...open the panel; then theirsLanded({ title: 'Again' }) with version 3; click Save resolved version...
  expect(await within(panel).findByRole('alert')).toHaveTextContent('moved on again')
  expect(within(panel).getByRole('textbox', { name: 'Result' })).toHaveValue(expect.stringContaining('Both'))
  await userEvent.click(within(panel).getByRole('button', { name: 'Refresh comparison' }))
  await waitFor(() => expect(panel).toHaveTextContent('Latest saved is v3'))
  ...save again → succeeds with If-Match of v3's hash...
})

it('resets the result to theirs or to yours, asking first when the result was edited', async () => {
  ...edit the result; click 'Reset to latest' → confirm dialog 'Discard your result?'; confirm → result is THEIRS...
  ...click 'Reset to yours' (result now equals latest, untouched since reset → no dialog) → result is yours...
})

it('cancels back to the local draft with the conflict still shown', async () => {
  ...Cancel → panel gone; editor still shows Mine; CONFLICT banner still there; Reload still offered...
})

it('shows a refused result beside the result and keeps it editable', async () => {
  ...bind landing/hero to a schema requiring title (seed like document-schema.test.tsx does), make the result {"title": 5}...
  await userEvent.click(screen.getByRole('button', { name: 'Save resolved version' }))
  expect(await within(panel).findByRole('alert')).toHaveTextContent('title')
  expect(within(panel).getByRole('textbox', { name: 'Result' })).not.toHaveAttribute('readonly')
})

it('shows both sides of the metadata and saves the chosen side', async () => {
  ...retype content AND change the title field to 'Mine title'; theirsLanded({...}, { title: 'Their title' }); save → conflict; open panel...
  const row = within(panel).getByRole('group', { name: 'Title' })
  expect(row).toHaveTextContent('Mine title')
  expect(row).toHaveTextContent('Their title')
  await userEvent.click(within(row).getByRole('radio', { name: 'Latest' }))
  ...Save resolved version → the PUT body carried title 'Their title' (record the body as document-versions.test.tsx's recordPut does)...
})

it('says so and keeps the result when the latest cannot be read', async () => {
  ...server.use GET documents/* → 403 once; open panel → alert 'Could not read the latest saved version.' + Retry; result still yours...
})
```

Also the markdown case: one test on `/p/acme/content/docs/intro?locale=en-US` that the panel shows the markdown editor as the result (`getByRole('textbox', { name: 'Result' })` is CodeMirror's contenteditable — `retype` works on it).

- [ ] **Step 2: The hook**

In `use-document-draft.ts`:
- `const [conflictMetadata, setConflictMetadata] = useState<DocumentMetadata | null>(null)`; in `save`'s conflict branch set it to the `metadata` argument; clear it on successful save and on `reload`.
- `resolved(saved: DocumentView)`: `const text = serialise(saved); setDraft(text); setBaseline(text); setHead(saved.contentHash); setConflict(false); setConflictMetadata(null); setDiscarded(null); setServerProblems([]); setSaved(true)`.
- Return `baseline`, `conflictMetadata`, `resolved`.

- [ ] **Step 3: The panel**

`conflict-recovery.tsx`:

- On mount, `fetchLatest()`: `api.GET(ONE, …)` (import `ONE`-style path from `hooks/documents.ts` or add `readDocument(slug, env, key, locale): Promise<DocumentView>` there, uncached) → `latest` state; error → `latestError` with Retry; never touches the query cache.
- Derived: `theirs = serialise(latest)`, `yours = draft`, `base = baseline`.
- Layout: `<section aria-labelledby=… >` titled "Resolve the conflict"; a sentence `Latest saved is v${latest.version} by ${author}` (reuse `author()` from `version-list.tsx`); two `LineDiff`s (`label="Their changes"` before=base after=theirs; `label="Your changes"` before=base after=yours); `MetadataChoice` when any field differs between `conflictMetadata` and `latest`'s metadata (title, order, tags, searchable, schema — compare as `MetadataForm` would serialise them; read `metadata-form.tsx:32-49` for `DocumentMetadata`); the result: `<DocumentBody type={document.type} value={result} onChange={setResult} onValidity={…} label="Result" diagnostics={problems} />`.
- Buttons: `Reset to yours`, `Reset to latest` (each through a `ConfirmDialog` "Discard your result?" when `result !== yours && result !== theirs`), `Cancel`, `Save resolved version` (disabled while `latest` is missing, while saving, or while the JSON result is invalid).
- Save: `usePutDocument(slug, env).mutateAsync({ key, locale, ifMatch: latest.contentHash, body: { type, content: parsed-or-text, ...chosenMetadata, message: `Resolved a conflict with v${latest.version}` } })`. On success → `onResolved(saved)`. On `ApiError` code `conflict` → `movedAgain = true` (alert: `This document moved on again while you were resolving. Refresh the comparison and check your result.`) with `Refresh comparison` → `fetchLatest()` (result untouched). On 422 with `content.*` fields → `problems` for the result editor (reuse `aboutTheBody` from `use-document-draft.ts`); other fields → the alert.
- Metadata choice default: `yours` for every field.

`metadata-choice.tsx`: one `<fieldset>` per differing field with `<legend>` the field label, the two values shown as text, radios `Yours` / `Latest`. Test: renders only differing fields; radios change the choice; arrays shown joined with `, `; `null` shown as `—`.

- [ ] **Step 4: The editor**

`document-editor.tsx`: the conflict banner's `action` becomes two buttons — `Compare and resolve` (opens the panel: `setResolving(true)`) and `Reload` (as today). While `resolving`, render `<ConflictRecovery …>` in place of the body/form/preview area (keep the top bar and the aside so the person can still read the panels), and hide the Save button's form submission (`canSave` false while resolving). `onResolved={(saved) => { draft.resolved(saved); setResolving(false); void refetch() }}` — the `refetch` is what updates `doc` and lets `MetadataForm` reset to the saved metadata *after* the local state already matches it. `onCancel={() => setResolving(false)}`.

- [ ] **Step 5: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard
git commit -m "feat(dashboard): resolve a conflicting save without losing either side

A refused save used to offer a reload that threw the local edit away
(with a way to get the text back). It now also offers a comparison:
what they changed and what you changed, both against the version you
loaded, a result you can edit, and a save made against the latest
version — so a second competing save is refused and the result kept,
rather than either person's work being overwritten. Metadata is shown
side by side because the concurrency token covers content only.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 3: Docs

**Files:**
- Modify: `README.md:651-657` (the `If-Match` bullet gains the recovery: Compare and resolve, what the two lists show, Save resolved version, what the token covers and does not), `README.md:1886-1887` (client-facing: unchanged contract; one sentence that the token is content-only, so a client resolving a conflict re-reads the document for metadata)
- Modify: `docs/feature-status.md:34` (Conflict recovery: `partial` → `implemented` for the dashboard; Evidence adds `apps/dashboard/test/routes/document-conflict.test.tsx`, `test/lib/text-diff.test.ts`; Remaining: "Field-level comparison for JSON; automatic merging; a token that covers metadata (deferred by the review)")

- [ ] **Step 1: Edit, format, lint, commit**

```bash
npx prettier --write README.md docs/feature-status.md && npm run lint
git add README.md docs/feature-status.md
git commit -m "docs(editor): how a conflicting save is resolved, and what the token covers

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Verification focus (from the review, mapped)

| Review item | Where proven |
| --- | --- |
| Two sequential conflicts | Task 2 "moved on again" test |
| Content/metadata combinations | Task 2 metadata test + `MetadataChoice` unit test |
| Invalid reconciled JSON | Task 2 refused-result test; Save disabled while the result does not parse |
| Cancel/discard behaviour | Task 2 cancel and reset tests |
| Lost permissions | Task 2 "latest cannot be read" test |
| Account changes | the panel is state under `DocumentEditor`, keyed by `document@locale` in the route; session end clears the query cache and the `_app` guard redirects, unmounting the editor — no storage to clear (decision 6; state it in the README bullet) |
| Unchanged ordinary-save behaviour | the five existing conflict tests in `document.test.tsx` untouched |
