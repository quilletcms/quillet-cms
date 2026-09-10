# Quillet v1 deployment — execution rulings

Decisions made while executing `2026-09-11-quillet-v1-deploy.md` (branch `feat/v1-deploy`). Spec §12.1–§12.3 is binding; §12.4 (CI) was skipped on the user's instruction (Notion Quillet 12). A real deployment (amd64 build, registry push, `helm install`, DNS/cert, managed Mongo/Redis, rollback rehearsal) is offered to the user and never run unasked.

Format: `R<n> (<task>)` — what was decided — why — what it costs if wrong.

## Task 1

- **R1** — Ruling: the out-of-brief migrate fix stays as its own commit (blocking, tested) — cost if wrong: none.
- **R2** — Ruling: image size (617 MB; dashboard runtime deps hoisted + packages/eslint-config listing lint tools as `dependencies`) is not chased in this plan — reviewer weighs whether a one-line prune belongs here; otherwise → Q13 — cost if wrong: a larger pull.
- **R3** — Ruling: fix round 1 also takes the two size levers the reviewer named, gated by the smoke: `packages/eslint-config` deps → devDependencies (private package), and `prod-deps` installs only apps/api's tree (`npm ci --omit=dev -w apps/api --include-workspace-root=false`); if the smoke fails on the second, revert it and record why — cost if wrong: one revert.
## Final whole-branch review

- **R4** — Ruling (final): ONE fix wave = I1 (`fail` guard in _helpers.tpl), I2 (both READMEs qualified), NOTES.txt logs-on-failure-path wording, `mongodb.arbiter.enabled: false`, `automountServiceAccountToken: false` on both pods. The ingress body-size filter stays as is (the reviewer judged the careful fix riskier than the bug; the integer case is valid for both parsers) → Q13 note. Everything else → Q13/Q12 — cost if wrong: one scoped re-review.
- **R5** — Ruling (final): the seven "still owed" items (amd64 build, registry push, real helm install, DNS/cert, managed Mongo/Redis, rollback rehearsal) are offered to the user at finishing, never done unasked.
