# Feature status

One row per feature: what it is for, whether it works, and where that is
proven. Status words mean exactly this:

- **implemented** — the route or screen exists and a listed test exercises it.
- **partial** — some of the outcome works; the Remaining column says what does not.
- **designed** — a specification exists and no code does.
- **deferred** — named in a review or spec and intentionally not started.

API and dashboard get separate statuses where they differ. The authoritative
specification is the one linked; a later spec that supersedes part of an
earlier one is named in the same cell.

Update this table in the same commit as the change it describes.

| Feature | Outcome for the user | API | Dashboard | Specification | Evidence | Remaining |
| --- | --- | --- | --- | --- | --- | --- |
| Documents, versions, save/publish | Edit content, keep history, choose what goes live | implemented | implemented | [CMS design](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/documents.e2e-spec.ts`, `publishing.e2e-spec.ts`; `apps/dashboard/test/routes/document-versions.test.tsx`, `apps/dashboard/test/versions/publish-controls.test.tsx` | — |
| Locales with per-field fallback | A translation inherits what it does not supply | implemented | implemented | [CMS design §4.9](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/merge.spec.ts`, `delivery.e2e-spec.ts`; `apps/dashboard/test/editor/translations.test.tsx`, `fallback-badge.test.tsx` | Arrays fall back whole; shared-field rules inside lists are inert ([feature review F3](reviews/2026-09-15-feature-review.md)) |
| Translation status | See which locales are missing or partial | implemented | implemented | [Feature review F3](reviews/2026-09-15-feature-review.md), [stage 1 plan](superpowers/plans/2026-09-16-quillet-editorial-confidence-stage-1.md) | `apps/api/test/translations.e2e-spec.ts`; `apps/dashboard/test/editor/translations-panel.test.tsx` | Needs-review state; block IDs; partial count in the index |
| Schemas (components) and validation | Define content types; refuse bodies that do not match | implemented | implemented | [Components design](superpowers/specs/2026-09-11-quillet-components-design.md) | `apps/api/test/schemas.e2e-spec.ts`, `validate.spec.ts`; `apps/dashboard/test/schema-form/` | Schema-change impact workflow ([F5](reviews/2026-09-15-feature-review.md)) |
| Component builder | Build a component without writing JSON Schema | implemented | implemented | [Component builder design](superpowers/specs/2026-09-12-quillet-component-builder-design.md) | `apps/api/test/meta-validation.spec.ts`, `components.e2e-spec.ts`; `apps/dashboard/test/builder/` | — |
| Components in content (inline and referenced) | Reuse a block by copy or by reference | implemented | implemented | [Components in content](superpowers/specs/2026-09-14-quillet-components-in-content-design.md) | `apps/api/test/references.e2e-spec.ts`; `apps/dashboard/test/editor/used-by-panel.test.tsx` | Insertion dialog does not yet explain copy vs. reference consequences ([F4](reviews/2026-09-15-feature-review.md)) |
| Publishing impact | Know which live documents a publish changes before confirming | implemented | implemented | [Feature review F1](reviews/2026-09-15-feature-review.md), [stage 1 plan](superpowers/plans/2026-09-16-quillet-editorial-confidence-stage-1.md) | `apps/api/test/publish-impact.e2e-spec.ts`; `apps/dashboard/test/versions/publish-dialog.test.tsx` | Named releases, scheduling, approvals; a route to preview the resulting content (website preview, [F2](reviews/2026-09-15-feature-review.md)); a draft that dropped a reference its live version holds is not listed |
| Pages and built-in preview | Author a page; preview it by field role | implemented | implemented | [Pages design](superpowers/specs/2026-09-14-quillet-pages-design.md) | `apps/api/test/pages.spec.ts`, `meta-validation.spec.ts`; `apps/dashboard/test/lib/preview/`, `apps/dashboard/test/editor/preview-pane.test.tsx` | Website (external) preview is future work in the spec ([F2](reviews/2026-09-15-feature-review.md)) |
| Content index | Find and sort every document in an environment | — | implemented | [Content index design](superpowers/specs/2026-09-14-quillet-content-index-design.md) | `apps/dashboard/test/content/` | Partial count (needs a read per key) |
| Environments | Separate prod from staging content | implemented | implemented | [CMS design §4.4](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/environments.e2e-spec.ts`; `apps/dashboard/test/settings/environments.test.tsx` | — |
| Environment promotion | Move a set of changes between environments transactionally | designed | designed | [Promotion design](superpowers/specs/2026-09-12-quillet-environment-promotion-design.md) | — | Everything; the batch publish transaction (`publishing.publish`) is the foundation |
| Repository sync | Manage selected folders from a git repository | implemented | — | [CMS design](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/sync.e2e-spec.ts` | Dashboard does not show which channel manages a folder ([feature review, foundations table](reviews/2026-09-15-feature-review.md)) |
| Delivery API and cache | Serve published content fast, with ETags | implemented | — | [CMS design](superpowers/specs/2026-09-09-quillet-cms-design.md) | `apps/api/test/delivery.e2e-spec.ts`, `delivery-cache.spec.ts` | — |
| Assets: storage, private files, folders, media library | Upload once, use across environments | implemented | implemented | [File storage](superpowers/specs/2026-09-12-quillet-file-storage-design.md), [private assets](superpowers/specs/2026-09-14-quillet-private-assets-design.md), [asset folders](superpowers/specs/2026-09-15-quillet-asset-folders-design.md), [media file structure](superpowers/specs/2026-09-15-quillet-media-file-structure-design.md) | `apps/api/test/assets.e2e-spec.ts`, `assets-private.e2e-spec.ts`, `folders.e2e-spec.ts`; `apps/dashboard/test/media/` | — |
| Webhooks | Tell another system what changed | designed | designed | [Webhooks design](superpowers/specs/2026-09-12-quillet-webhooks-design.md) | — | Everything; no route, collection or worker exists, only two comments naming the spec |
| Conflict recovery | Two editors do not lose each other's work | partial | implemented | [Feature review F6](reviews/2026-09-15-feature-review.md), [CMS next iteration §4](reviews/2026-09-17-cms-next-iteration.md) | `apps/api/test/documents.e2e-spec.ts` (If-Match); `apps/dashboard/test/routes/document.test.tsx`, `document-conflict.test.tsx`, `test/lib/text-diff.test.ts` | Field-level comparison for JSON; automatic merging; a token that covers metadata (deferred by the review) |
| MCP, additional SDKs, advanced search | Broader integrations | deferred | deferred | [Feature review, stage 4](reviews/2026-09-15-feature-review.md) | — | Reassess against usage |
