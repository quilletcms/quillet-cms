# CMS next iteration: priorities and implementation handoff

- Date: 2026-09-17
- Status: proposed scope, organized for implementation in another worktree.
- Baseline reviewed: `main` / `origin/main` at `e421824`.

## Goal

An editor can find unfinished work, reuse media safely, understand what
publication changes, and recover from a competing edit without developer
assistance.

Focus on the CMS API and dashboard. CLI, SDK, and other package development are
deferred. There is currently no CI; verification for this iteration is local.

This document updates the priorities in the
[earlier feature review](2026-09-15-feature-review.md) using the current main
branch. It is a product backlog and handoff, not a completed technical design or
an assertion that the proposed features are already implemented.

## Implementation handoff

- Start implementation in a separate worktree based on current `main`. Recheck
  changes since `e421824` before selecting a task.
- Read `docs/feature-status.md` and inspect its linked tests.
- Ensure the implementation worktree includes this document's commit, either
  through its merge into main or by carrying the document over explicitly.
- Implement the four deliverables below as independently reviewable changes.
  Resolve the design decisions listed for each before changing its interfaces.
- Update the feature-status index and relevant API documentation with each
  completed feature. Preserve compatibility or document the migration explicitly.
- This handoff contains no code changes. Existing verification evidence was
  inspected; the main branch's tests were not rerun during prioritization.

## Current baseline: build on what exists

| Area | Already on reviewed main | Remaining opportunity |
| --- | --- | --- |
| Technical review R1–R5 | Fixes merged; resolutions recorded in the technical review | Do not recreate these fixes as feature work |
| Publishing impact | API and confirmation dialog show affected content, fallback locales, and publication blockers | Close the documented live-reference omission; improve navigation and completeness indicators |
| Translation status | Source, Missing, Partial, and Translated states in API and dashboard | Source-change freshness and an aggregate work queue |
| Shared media | Project-wide assets, reuse, folders, private links, usage lookup, deletion protection, and upload dialog | Privacy consistency and metadata specific to each use |
| Conflict handling | Conditional saves, conflict notification, and recovery of discarded edits | Comparison and deliberate reconciliation |
| Feature inventory | `docs/feature-status.md` | Keep it current rather than creating a second inventory |

## Recommended iteration scope

| Order | Deliverable | Type | Expected outcome |
| --- | --- | --- | --- |
| 1 | Shared media and privacy | Polish plus a focused new capability | Reuse files without privacy surprises or globally coupled alt text |
| 2 | Publishing polish | Complete an existing feature | Understand the live content affected by a publish |
| 3 | Editorial work queue and translation freshness | New view over existing features, plus review tracking | Find unfinished and outdated content without opening every entry |
| 4 | Conflict recovery | Complete an existing feature | Reconcile competing edits without losing local work |

Schema-change impact is next after these four. Move it ahead of the work queue
if model changes repeatedly block the content population work.

## 1. Shared media and privacy

### User experience

1. The editor opens the existing media picker from a content field and selects
   or uploads a file. Keep reuse and upload in the same flow.
2. If an upload duplicates an existing asset with different visibility, show
   “This file already exists as Public. You requested Private.” Keep the upload
   unresolved until the editor chooses an action.
3. Offer “Use existing public file” or Cancel. Offer a separate “Review file
   visibility” action for an authorized editor; show usages before changing the
   shared asset. Never change visibility merely because an upload requested it.
4. In the content field, show the chosen asset plus “Use default description.”
   Turning that off reveals a description for this use and locale. Caption is
   another optional field. A decorative-image choice explicitly suppresses alt
   text and explains that it does not change other uses.
5. In Media details, show shared metadata, visibility, and the existing usage
   list. Label shared changes as applying across the project, including other
   environments.
6. A visibility change opens an impact confirmation. Show affected entries and
   explain possible broken public images or exposure. Preserve the existing
   warning that cached public copies cannot be recalled by the origin.

### Implementation approach

- Extend duplicate handling in `AssetsService.upload` to compare requested and
  existing visibility before returning success. Prefer a structured conflict
  response carrying an error code, existing asset ID, and both visibility values.
  Handle the same case after a concurrent-upload uniqueness conflict too.
- Teach the upload queue to distinguish an action-required conflict from a
  retryable upload failure. Reuse the existing asset explicitly after selection;
  do not retry the same conflicting upload indefinitely.
- Preserve project-wide deduplication. Selecting Private does not create a
  second logical asset unless that policy is deliberately redesigned later.
- Add optional usage metadata to the asset reference model. Proposed shape:
  `{ "$asset": "id", "alt": "Local description", "caption": "Local caption", "decorative": false }`.
  Treat this as a contract proposal to validate against current reference
  detection and JSON Schema rules before adoption.
- Absence of an override means inherit; an explicit empty value must not be
  replaced through a truthiness check. `decorative: true` produces empty alt text.
  Define locale resolution before applying the asset-level default.
- Normalize asset-reference parsing in one shared server helper so reference
  extraction, validation, deletion guards, and delivery all recognize the extended
  shape. Keep plain references backward-compatible.
- Return effective metadata in delivery and use the same precedence in built-in
  preview. The stored asset remains unchanged by edits to a document's reference.
- Reuse usage queries for impact reporting. Keep authorization and visibility
  changes on the server; UI confirmations do not establish access rights.
- Reuse the existing asset-change cache invalidation for shared metadata changes.
  Usage overrides follow ordinary document save/publish and version history.

**Verification focus:** duplicate uploads in both privacy directions and under
concurrency; explicit empty/decorative values; locale fallback; older references;
usage extraction and delete protection; role restrictions; all affected environments.

### Problem

Assets are already shared across a project's environments. The same file may
be used in many documents and locales, but the interface must make the effects
of reuse clear.

The reviewed upload code returns an existing asset for duplicate bytes without
reconciling the requested visibility. An upload requested as Private can
therefore return an existing Public asset. Alt text is currently shared asset
metadata, even when different pages need different descriptions.

### Scope

**First slice: privacy and reuse consistency**

- Detect and explicitly report duplicate-upload visibility mismatches.
- Require a deliberate resolution; do not silently change the existing asset
  or silently treat the upload's privacy choice as satisfied.
- Show affected documents, locales, and environments before changing visibility.
- Keep the public-to-private cached-copy warning prominent.
- Explain that private links expire but are usable by anyone holding them while
  valid. Explain private-asset access when configuring delivery-key scopes.
- Improve links from existing usage information to the relevant content.

**Second slice: metadata for each use**

- Keep file bytes, privacy, filename, and default alt text on the shared asset.
- Allow optional localized alt text and caption on a particular use of the asset.
- Offer an explicit decorative-image choice.
- Make inherited defaults and overrides visible in the editor.

### Design decisions to settle

- Define a backward-compatible reference shape for usage metadata. Existing
  `{ "$asset": "id" }` content must retain its meaning.
- Distinguish absent alt text, an explicit empty value, and a decorative image.
  Define how each interacts with locale fallback and asset defaults.
- Define the duplicate mismatch response and available resolutions. Do not
  introduce global file replacement as an incidental solution.
- Identify every consumer of an asset reference: form and JSON editors,
  validation, extraction, delivery, previews, generated types, and existing
  server sync behavior. Preserve the latter without expanding package scope.

### Acceptance criteria

- A Private upload cannot silently resolve to a Public file.
- A duplicate upload cannot unexpectedly alter existing usages' visibility.
- Editors can see which content a visibility change affects, across environments.
- One shared image can have different descriptions in two documents and locales.
- A decorative image does not accidentally inherit nonempty default alt text.
- Existing references render unchanged unless deliberately edited.

### Defer

Cross-project sharing, global file-byte replacement, media version history,
image editing, crop/focal-point controls, per-file link revocation, and
configurable project privacy defaults.

## 2. Publishing polish

### User experience

1. Clicking Publish opens the existing confirmation and loads its impact report.
2. Show which version will publish, affected live entries and locales, and blockers.
   Make each affected entry a link that can open separately without discarding
   the current draft.
3. If reporting is bounded, say “Showing the first N affected entries” or explain
   the supported reference depth. Do not present a partial count as the total.
4. A blocker points to a field or related entry and explains the corrective action.
   A failed impact request offers Retry; it does not enable blind confirmation.
5. Confirming publishes the reviewed saved version. If that version changed in
   the meantime, ask the editor to refresh the report rather than silently
   publishing newly saved content they did not review.
6. Show success and update the editor's publication state. Keep errors and the
   user's draft available if publication is refused.

### Implementation approach

- Inspect `PublishImpactService`, the dependency queries it uses, and the
  published version records. Derive incoming live references from published
  bodies/reference metadata, not solely from current document heads.
- Share locale and dependency semantics with delivery/invalidation where
  possible. Add a regression where a draft removes a reference but its live
  version retains it, including translated and fallback readers.
- Keep impact reporting read-only and bounded. Extend the response with explicit
  completeness information if the existing truncation flag cannot describe its
  limits. Avoid recursively loading unlimited graphs.
- Inspect the current publish input contract. If it cannot name the reviewed
  version, add an optional expected-version precondition for the dashboard and
  reject a mismatch. Preserve existing API behavior for callers omitting it.
- Revalidate publication inside the existing transaction. Do not use a cached
  impact result as a replacement for validation.
- Add safe navigation to `PublishDialog`, preserving search parameters for
  environment and locale. Reuse existing unsaved-change handling.

**Verification focus:** live-versus-draft references, locale fallback, cycles and
report limits, concurrent saves after preview, failed impact reads, refusal on
confirmation, keyboard navigation, and return-to-editor state.

### Problem

Publishing-impact reporting already exists. The feature index records a gap:
a document whose draft dropped a reference still held by its published version
can be omitted from the impact list. Live-reader impact must follow what is
published, not only the current draft.

### Scope

- Close that documented omission and test the interaction with locale fallback.
- Make affected content navigable from the publish confirmation.
- Preserve the editor's location and unsaved state when following those links.
- Clearly label truncated or bounded results so a displayed count does not imply
  an exhaustive dependency analysis when it is not one.
- Keep blockers actionable, with field paths or links to the relevant content.

### Acceptance criteria

- A live reference remains represented even after its draft removes it.
- The dialog explains affected locales and the limits of the report accurately.
- Editors can investigate an affected entry and return without losing work.
- Actual publication still validates current state; an earlier preview is not
  treated as authorization to bypass checks.

### Defer

Named releases, scheduling, approvals, coordinated rollback, and real-site preview.

## 3. Editorial work queue and translation freshness

### User experience

1. Extend the content index with saved views: All content, Unpublished changes,
   Missing translations, Partial translations, and Needs review.
2. Show locale, completeness, review status, and publication state as separate
   facts. A translated entry can still need review and have unpublished edits.
3. Filters for folder, locale, and content type remain in the URL. Opening an
   entry and returning restores the list and filters.
4. In the editor, explain why review is needed, for example “The source changed
   since this translation was reviewed.” Show the source version and offer a
   comparison or a direct link to inspect it.
5. “Mark reviewed” records the source revision the editor actually inspected.
   Require local changes to be saved first and allow review of an unchanged
   translation when the source change does not require rewriting it.
6. A source change arriving during review leaves the translation needing review
   and offers a refresh. Reviewing does not publish either locale.

### Implementation approach

- Keep existing completeness computation and add separate review metadata.
  Suggested record: source locale, source revision/hash, translation revision/hash,
  reviewer, and review time, scoped to the document and environment.
- Use stable content revisions rather than timestamps alone. The initial policy
  can conservatively flag any source-content change, but disclose it and avoid
  reacting to unrelated metadata if metadata is outside the translation contract.
- Base the initial workflow on drafts, matching the existing status API. Make
  that explicit in labels and documentation. Published completeness remains a
  separate concern.
- Add an authenticated review operation with expected source and translation
  revisions. Verify both atomically with the write so concurrent changes cannot
  produce a false reviewed state. Follow the existing editor authorization model.
- A subsequent translation edit invalidates the review unless an explicit save-
  and-review operation records both resulting revisions consistently.
- Extend listing/query services with bounded server-side filters. Choose between
  batched computation and maintained status summaries using representative data;
  do not silently filter only the current client-side page.
- If summaries are stored, define refresh triggers for source/translation saves,
  schema/shared-field changes, locale changes, deletion, and restoration, plus
  a way to rebuild them. Do not use an unmaintained counter as authoritative state.
- Reuse TanStack query-key factories; invalidate list and editor status after a
  save or review. Avoid per-row network requests.

**Verification focus:** completeness and freshness combinations, unchanged review,
source/translation races, source removal, default-locale changes, pagination,
URL persistence, permissions, and bounded database/network work.

### Problem

The content index and translation-status panel exist, but editors still need a
way to find unfinished work across the environment. Translation completeness
does not establish whether a translation reflects the latest source content.

### Scope

- Extend the existing content index with useful views for unpublished changes,
  missing or partial translations, and translations needing review.
- Add filters for content type, locale, and folder, represented in shareable URLs.
- Track which source revision a translation was reviewed against.
- Provide an explicit review action and show why an entry needs review.
- Keep intentionally shared fields out of translation-completeness counts.
- Use aggregate queries or maintained summaries; avoid one status request per row.

### Design decisions to settle

- Define which source changes mark a translation for review. Start with a
  documented conservative rule if field-level relevance is too costly.
- Keep completeness and freshness distinct: a complete translation may still be
  outdated, and a partial translation can also require review.
- Define whether source tracking uses drafts or published versions and label it
  consistently with the existing draft-based completeness API.
- Define who can mark an entry reviewed and how concurrent source edits are handled.
- Handle source deletion, restoration, and default-locale changes explicitly.

### Acceptance criteria

- An editor can find incomplete or outdated translations without opening each entry.
- Reviewing a translation records the source revision actually reviewed.
- A subsequent relevant source change makes that review stale.
- Queue filters survive navigation and can be shared as a URL.
- The list remains bounded and paginated as content grows.

### Defer

Block alignment across locales, automatic translation, and translation assignments.
Add a view for schema-invalid content after schema-change impact is implemented;
do not make that later feature a dependency of this queue.

## 4. Conflict recovery

### User experience

1. When Save returns a conflict, preserve the complete local edit and open an
   explicit recovery action from the conflict banner.
2. Show “Your edits” and “Latest saved,” with the originally loaded version
   available as context. Identify content and metadata changes separately.
3. Let the editor copy changes into an editable result. Provide clear reset-to-
   yours and reset-to-latest actions; confirm any action that discards manual
   reconciliation. JSON may start with text comparison rather than field-level UI.
4. Show validation problems in the result and keep it editable. Cancel returns
   to the original local draft rather than reloading the server version.
5. “Save resolved version” submits against the latest version shown. A second
   conflict preserves the result and lets the editor refresh the comparison.
6. On success, close recovery, update the editor's base revision, and retain the
   normal explicit publish step.

### Implementation approach

- Extend the draft-state model with explicit base, local, latest, and reconciled
  values. Keep the initial base available until a successful save or deliberate
  discard; fetching latest must not overwrite the local draft.
- Reuse the existing version-reading API and `If-Match` save contract. Inspect
  whether the current concurrency token covers editable metadata as well as
  content; extend the revision contract if necessary rather than claiming
  metadata protection from a content-only hash.
- Treat reconciled content as a normal validated save producing a new draft
  version. A comparison view must not introduce an unguarded overwrite endpoint.
- Keep structured content as editable JSON in the first slice if a reliable
  field-level comparison would enlarge the scope. Markdown and text use the
  same comparison workflow with their existing editors.
- Keep recovery state local to the authenticated editing session. Clear it on
  identity changes; do not introduce persistent browser storage implicitly.
- Bound loaded comparison bodies and handle missing versions or permission loss
  without replacing the user's local result.

**Verification focus:** two sequential conflicts, content/metadata combinations,
invalid reconciled JSON, cancel/discard behavior, lost permissions, account
changes, and unchanged ordinary-save behavior.

### Problem

Conditional saves already prevent normal writes from silently overwriting newer
content. The missing workflow is comparing and reconciling those changes.

### Scope

- Preserve the local draft when a conflicting save is refused.
- Show the local draft and latest server version, using the originally loaded
  version to explain what changed where.
- Provide explicit reconciliation choices with an editable result.
- Submit the result against the latest version's concurrency token.
- Treat another intervening save as another conflict while preserving the result.

### Design decisions to settle

- Define the initial comparison interface for structured content versus Markdown
  and plain text. A clear text comparison is an acceptable first slice.
- Define how content and editable metadata participate in recovery together.
- Ensure all conflict messages and actions preserve privacy across session loss
  and account changes, building on the existing cache-isolation fix.

### Acceptance criteria

- Two editors can recover their edits without reconstructing the whole document.
- Reload, retry, and a second conflict do not silently discard the local result.
- Arrays and overlapping changes receive explicit handling.
- Ordinary saves retain the existing server-side concurrency protection.

### Defer

Automatic merging, real-time collaboration, and collaborative cursors.

## Quality criteria for every deliverable

- Explain independent copies versus shared references at the point of selection.
- Keep project, environment, locale, and publication state clear in the editor.
- Explain permission restrictions before an unavailable action is attempted;
  retain server-side enforcement.
- Place actionable errors beside the relevant field or operation.
- Preserve list filters and navigation context when opening and returning from content.
- Verify keyboard interaction, narrow screens, loading, empty, and failure states.
- Run relevant API, dashboard, and browser tests locally. For wire-format changes,
  regenerate and verify the OpenAPI contract and dashboard types.
- Verify meaningful failure cases and concurrency behavior, not only the happy path.

## Next after this iteration

### Schema-change impact

Check a proposed schema against existing entries, list failures with links to
repair them, and rerun validation before publication. Support manual repair
first; defer scripted migrations. Raise this priority if changing models is a
frequent obstacle while populating projects.

**UX:** the builder offers “Check affected content” before publishing a schema.
Show counts and a paginated list grouped by failure, with links to entries and
their failing fields. Keep the proposed schema draft intact while users repair
entries. Label when a report is stale after further edits; rerun it explicitly.

**Implementation:** validate entries against the proposed schema and its resolved
dependencies using a bounded scan and the same locale/shared-field rules as
normal writes. Report the schema revision and evaluated entry revisions. For
larger projects, use a resumable job with progress instead of a long HTTP request.
Keep publication checks authoritative even if a previous scan passed. Separate
proposed-schema validation from mutations; never apply defaults silently.

**Verify:** added required fields, removed or changed fields, component dependencies,
translations with fallback, changed entries during the scan, report limits, and
zero writes from a dry run.

### Recoverable document deletion

Add a Trash view and restore-as-draft flow. Define retention, permanent deletion,
key collisions, and validation against changed schemas. Assess existing
soft-deletion behavior before designing storage changes. Media recovery is a
separate storage and retention decision.

**UX:** Trash shows deleted entries with key, locale, deletion time, and actor.
Restore previews the outcome and creates a draft. If the key is occupied, explain
the collision and require an explicit alternative; if the old content no longer
validates, offer a repair step without making it live. Permanent deletion names
the history being removed and requires a deliberate confirmation.

**Implementation:** first inventory existing soft-deleted rows, version retention,
and reference guards. Add authorized paginated trash reads and a transactional
restore path that reuses normal binding/reference/schema checks. Do not restore
publication automatically. Define retention and purge semantics before adding a
background purge process; protect live dependencies and enforce owner/editor
permissions explicitly.

**Verify:** restoration with occupied keys, changed schemas, missing references,
concurrent restoration, expired retention, and no automatic publication.

### Project activity log

Record publication, deletion/restoration, media visibility changes, schema
publication, membership changes, and key changes. Link events to their resources.
Keep credentials and full sensitive content out of log payloads.

**UX:** expose an Activity view with actor, action, resource, environment, and time.
Filter by actor and action; link to the relevant entry or retained identifier if
the resource is gone. Show useful summaries rather than raw request payloads.

**Implementation:** introduce a project-scoped append-only event model with a
stable action vocabulary and bounded metadata. Where the underlying mutation is
transactional, record its audit event in the same transaction. Decide retention
and access policy, index for cursor pagination, and redact credentials. Avoid
duplicate events from transaction retries and report only committed operations.

**Verify:** rollback produces no committed-change event, retries do not duplicate
events, cross-project reads are refused, deleted resources remain identifiable,
and secrets never appear in recorded fields.

### Readiness for broader team use

Give account recovery, password changes, invitations, session revocation,
registration policy, and backup/restore verification their own milestone.
Bring these forward before onboarding users who depend on self-service recovery.

| Capability | User experience | Implementation direction |
| --- | --- | --- |
| Account recovery | Request recovery with a generic response; set a new password through an expiring link | Single-use hashed recovery tokens, bounded attempts, expiry, and explicit session revocation policy; choose a delivery mechanism before committing scope |
| Password change | Enter current password and a new password; clearly state which sessions will end | Verify current credentials, update the password hash, revoke selected sessions, and audit the change without recording passwords |
| Invitations | Owner invites an address with a role; recipient sees the project and role before accepting | Project-scoped single-use invitation tokens, expiry, verified recipient identity, and authorization recheck on acceptance |
| Session management | List active sessions and revoke one or all others | Add per-user session lookup and minimal device/time metadata; revoke server-side and keep cookie/cache behavior consistent |
| Registration policy | Operator chooses whether accounts can be created freely or by invitation | Explicit deployment policy enforced at registration endpoints as well as in the UI; specify bootstrap-owner behavior |
| Backup and restore | Operator follows a documented restore procedure and sees validation results | Coordinate database and asset backups, define recovery objectives, test restoration in an isolated environment, and verify references and indexes |

Each row is a separate feature requiring its own detailed design. Do not bundle
all account lifecycle work into the current content iteration.

### Later capabilities

Real-site preview, environment promotion, named releases, scheduling, advanced
media editing, broader integrations, and CLI/SDK package development.

These are deliberately not implementation-ready tickets in this iteration.
For the main CMS candidates, the intended direction is:

| Capability | User experience | Implementation direction |
| --- | --- | --- |
| Real-site preview | Open the current document and locale on the actual website with an obvious draft indicator | Per-environment preview URL and short-lived scoped draft access; no management credential in the browser URL |
| Environment promotion | Compare source and target, inspect changes, select entries, then promote with an explicit publish choice | Follow the existing promotion specification: target conflict checks, validation, transactional application, and provenance |
| Named releases | Collect exact versions, review the combined result, publish together, and inspect release history | Immutable release membership and explicit reference-version semantics; validate and publish atomically within defined batch limits |
| Scheduling | Choose a release time and timezone, see pending work, cancel or reschedule | Durable scheduled jobs, idempotent execution, authorization policy at execution, and visible failure/retry state |
| Advanced media editing | Adjust a crop or focal point while seeing which use it affects | Non-destructive transformation parameters with validated bounds and deterministic variant keys; distinguish per-use settings from shared defaults |

Broader integrations and package development remain unscoped backlog categories.
Do not create API or UI commitments for them as part of this handoff.

## End-to-end acceptance scenario

An editor reuses a shared image with a localized description, resolves a
duplicate-upload privacy mismatch, finds an outdated translation, updates and
reviews it, reconciles a competing edit, checks publishing impact, and publishes.

Verify the resulting content through direct API requests and the built-in
preview. No CLI or SDK package is required to complete this iteration.

## References

- [Earlier feature review](2026-09-15-feature-review.md)
- [Technical review and resolutions](2026-09-15-project-review.md)
- `docs/feature-status.md` on main: implementation status and linked evidence.
- `apps/api/src/assets/assets.service.ts`: duplicate uploads and shared metadata.
- `apps/api/src/documents/publish-impact.service.ts` on main: impact reporting.
- `apps/api/src/documents/translations.service.ts` on main: draft completeness.
- `apps/dashboard/src/components/editor/document-editor.tsx`: existing conflict flow.
