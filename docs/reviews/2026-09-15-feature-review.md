# Feature review and product improvements

Date: 2026-09-15  
Status: recommendations for prioritization; not an approved implementation plan.

## Overall assessment

Quillet's feature set is coherent and broad enough to support a useful CMS.
Its strongest idea is combining repository-managed content with
dashboard-authored content while giving both the same schemas, localization,
versioning, and delivery API.

Prioritize completing the main workflows: understanding a change's impact,
previewing the real website, publishing confidently, and keeping translations
current. Use Quillet's own documentation and landing website as the acceptance
case, as proposed in the original product design.

This review is based on repository specifications, the README, and source
inspection. It does not establish usability through hands-on dashboard testing.
Feature status describes what was observed during the review and should be
rechecked before implementation.

## Foundations to preserve

| Feature | Why it works | Important qualification |
| --- | --- | --- |
| Pages built on documents and components | Reuses validation, localization, versioning, and publishing | Editors should not need to understand the storage model |
| Separate save and publish | Gives editors control over what becomes live | Publishing shared content can affect pages that were not republished |
| Inline blocks and shared references | Supports both independent page sections and reusable content | Make the different editing consequences explicit |
| Scoped repository sync | Lets a repository manage selected folders alongside dashboard-only content | Show which channel manages a folder |
| Project-wide assets | Avoids copying files between environments | Make cross-environment impact visible when changing assets |
| Environment promotion design | Defines transactional changes, comparison, and conflict checks | Designed; implementation was not found in this checkout |

## Prioritized improvements

These priorities concern product workflows. They are separate from the R1–R5
security and implementation fixes in the [technical review](2026-09-15-project-review.md).

| ID | Improvement | Suggested stage |
| --- | --- | --- |
| F1 | Show publishing impact and dependencies | First complete website workflow |
| F2 | Preview drafts on the actual website | First complete website workflow |
| F3 | Make translation completeness and freshness visible | Editorial confidence |
| F4 | Simplify vocabulary and insertion choices | Alongside the affected workflows |
| F5 | Make schema changes actionable | Editorial confidence |
| F6 | Improve conflict recovery | Editorial confidence |
| F7 | Maintain one feature-status index | Documentation follow-up |

### F1 — Show publishing impact and dependencies

**Current behavior:** publishing referenced content can change a live page
without saving or republishing that page. The README demonstrates this with a
shared hero component.

**Problem:** an editor may understand the change to the entry they are editing
without knowing how many other pages or locales will change.

**Suggested first scope:** add a publish summary showing:

- Affected live pages and locales.
- Referenced content that remains unpublished.
- Schema and validation problems that block the operation.
- A route to preview the resulting content.

Example: “Publishing Spring hero updates 12 live pages across 2 locales.”

**Success criterion:** an editor can identify what will change before confirming
publication, including indirect changes through shared references.

**Later:** named releases grouping exact document versions, with deliberate
publication and rollback. Define whether releases also pin referenced versions;
otherwise the group does not fully describe what readers receive. Scheduling
and approval workflows can follow demonstrated demand.

### F2 — Preview drafts on the actual website

**Current behavior:** the built-in preview renders content using semantic field
roles. It is useful for inspecting structure, but it does not reproduce a
customer's frontend implementation. The pages specification already lists
external preview as future work.

**Suggested first scope:**

- Configure a preview URL per environment.
- Provide short-lived, scoped access to draft content without exposing a
  management credential.
- Open the correct document and locale automatically.
- Clearly distinguish “Content preview” from “Website preview.”

**Success criterion:** an editor can preview the same draft and locale on the
actual website before publication, with no manual key copying.

**Priority rationale:** a reliable preview-and-publish loop for one real website
is a stronger product milestone than adding more editor field types.

### F3 — Make translation completeness and freshness visible

**Current behavior:** per-field fallback fills missing translations from the
default locale. Arrays are replaced as a whole across locales, and shared-field
rules inside block lists are currently inert.

**Problem:** a rendered page can appear complete while still containing fallback
text. A previously completed translation can also become outdated after its
source changes.

**Suggested first scope:**

| State | Meaning |
| --- | --- |
| Missing | No translation exists |
| Partial | Required translatable content still falls back to the source |
| Translated | Required translations are supplied |
| Needs review | Relevant source content changed since translation review |

Track the source revision a translation was reviewed against. Show source and
translated content side by side, including inherited fields. Define completeness
against translatable fields so intentionally shared fields do not count as
missing translations.

**Success criterion:** an editor can find incomplete and outdated translations
without inspecting every document or inferring completeness from its preview.

**Later model decision:** consider stable block IDs to align blocks across
locales. Specify insertion, deletion, reordering, and intentionally different
localized layouts before changing array fallback semantics. This is a separate
data-model change, not a small UI enhancement.

### F4 — Simplify vocabulary and insertion choices

**Current behavior:** the model distinguishes schemas, components, instances,
embedded components, references, documents, pages, and singletons. Earlier
designs reserve “schema” mainly for technical views, while the newer content
index brings “Schemas” into navigation.

**Suggested vocabulary to evaluate:**

| User-facing term | Meaning |
| --- | --- |
| Content types | Definitions and their fields |
| Content | Pages, articles, and reusable entries |
| Blocks | Inline sections within a page |
| Shared content | Entries reused through references |

This is a proposed interface vocabulary, not a request to rename API fields,
reserved paths, or database entities.

When inserting content, explain the behavior directly:

- **Independent copy:** edits affect this page.
- **Shared reference:** publishing changes affects every page using it.

**Success criterion:** a new editor can choose between independent and shared
content and predict which pages their edits affect. Navigation, dialogs, and
documentation use the same terms.

### F5 — Make schema changes actionable

**Current behavior:** component history and instance validation exist. Existing
content, including a version restored from history, can fail validation against
the current schema.

**Suggested first scope:** connect these capabilities into a change-impact
workflow:

1. Preview a schema change's effect on existing entries.
2. List affected entries with the relevant validation failures.
3. Offer explicit defaults or edits where appropriate.
4. Rerun validation before publication.

Example: “Making Summary required leaves 37 entries incomplete.”

**Success criterion:** an editor can discover and repair affected content before
publishing a breaking schema change. Restoring an older version presents an
editable recovery path when it no longer satisfies the schema.

**Later:** scripted migrations with a preview of changes and an audit trail.
Avoid silently rewriting existing content when a schema changes.

### F6 — Improve conflict recovery

**Current behavior:** optimistic concurrency prevents a normal save from
overwriting a newer version. The UI offers reload and a way to recover discarded
edits, but reconciliation remains manual.

**Suggested first scope:**

- Preserve the local draft throughout conflict handling.
- Compare local changes with the latest saved version.
- Offer explicit choices for conflicting fields.
- Consider merging non-overlapping structured-field edits using the originally
  loaded version as the common base.

**Success criterion:** two editors changing different fields can resolve the
conflict without losing either person's work or manually copying the entire
document. Arrays and overlapping edits receive explicit conflict handling.

**Defer:** real-time collaborative editing until the simpler recovery flow has
been validated with actual use.

### F7 — Maintain one feature-status index

**Problem:** detailed specifications make it easy to confuse a designed feature
with a working one. Several documents also supersede parts of earlier designs.

Create a short index with:

- Feature and intended user outcome.
- Status: implemented, partially implemented, designed, or deferred.
- Separate API and dashboard status where they differ.
- Authoritative specification and any superseding design.
- Verification evidence and remaining work.

**Success criterion:** a contributor can identify what is available and which
specification governs it without reconstructing the history of all plans.

## Suggested roadmap

### Stage 1 — One complete website

Prove the workflow with Quillet's own site:

**Define a content type → author content → translate → preview the actual site →
publish → verify published content.**

Prioritize real-site preview and publishing impact. Verify delivery using the
site's existing cache or manual refresh behavior. There is currently no CI;
verify this workflow locally. Verify the SDK/CLI portions
in their own repositories; this review did not inspect those repositories.

### Stage 2 — Editorial confidence

Add translation status, conflict recovery, and schema-change impact. Simplify
vocabulary as these workflows are refined.

### Stage 3 — Controlled releases

Implement the designed environment promotion workflow, then evaluate grouped
publication and rollback. Add scheduling or approvals when a concrete editorial
workflow requires them.

### Stage 4 — Broader integrations

Reassess MCP, additional SDK languages, advanced search, and interpolation
against actual usage. Basic content discoverability can be brought forward if
it becomes a bottleneck; a broader integration roadmap should not delay the
core website workflow.

## Source documents

- [README and documented workflows](../../README.md)
- [Original CMS design](../superpowers/specs/2026-09-09-quillet-cms-design.md)
- [Component builder design](../superpowers/specs/2026-09-12-quillet-component-builder-design.md)
- [Components in content](../superpowers/specs/2026-09-14-quillet-components-in-content-design.md)
- [Content index design](../superpowers/specs/2026-09-14-quillet-content-index-design.md)
- [Pages and preview design](../superpowers/specs/2026-09-14-quillet-pages-design.md)
- [Environment promotion design](../superpowers/specs/2026-09-12-quillet-environment-promotion-design.md)
- [File storage design](../superpowers/specs/2026-09-12-quillet-file-storage-design.md)

The recommendations above are proposals. They do not change the existing
specifications or expand the separately agreed R1–R5 implementation pass.
