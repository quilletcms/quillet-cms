# Changelog

All notable changes to Quillet are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). A `vX.Y.Z` tag publishes the
matching section as the GitHub release notes and `iegork/quillet:X.Y.Z` on Docker Hub.

## [Unreleased]

### Added

- A revoked API key can be removed from a project by its owner, in Settings › Keys with the
  **Remove** button a revoked row now carries, or with
  `POST /api/v1/projects/{project}/keys/{keyId}/remove`. Revoking stays the first step and
  keeps the row as a record; removing is the second, and a key that still works is refused
  with a 409 `not_revoked`.
- A freshly minted key shows its **Key ID** beside its **Secret**, each in a field of its
  own with a **Copy** and a **Download** button: both halves are needed to authenticate, and
  the moment of minting is when both go into a CI secret or an `.env` file. Each half
  downloads as its own text file, named after the key.

## [1.2.0] - 2026-10-29

Connected apps for AI assistants, and a password you can change or set from the Account page.

### Added

- **Connected apps**, at `/account/connected-apps` on the Account page: the AI assistants —
  Claude Desktop, Claude Code, ChatGPT, or another MCP client — that reach Quillet through an
  MCP server, each holding a personal access token minted for it. **Connect an app** picks the
  app, mints a token named for it with a 90-day expiry by default, shows the secret once, and
  shows the set-up to paste for that app: `QUILLET_API_URL` and `QUILLET_MANAGEMENT_KEY`, the
  two settings the Quillet CLI already reads. Each connection lists when it connected, when it
  was last used and when it expires; **Revoke** signs the app out at its very next request, and
  a revoked connection stays listed until **Remove** takes it off the list. Quillet's own MCP
  server is not published yet: the page mints the credential it will sign in with.
- A token can be minted for an app: `POST /api/v1/auth/tokens` takes an optional
  `app` (`claude-desktop`, `claude-code`, `chatgpt` or `other`) and `PersonalTokenView`
  carries it, `null` for a token minted for a terminal. The Tokens section lists only those,
  and Connected apps only the others.
- A revoked token can be removed with `POST /api/v1/auth/tokens/{id}/remove`
  (`auth.removeToken`). Revoking stays the first step and keeps the row as a record; a token
  that still works is refused with a 409 `not_revoked`. Session only, like the other token
  routes.

- A signed-in person can change their password, under **Password** on the Account page or
  with `POST /api/v1/auth/password`. The current password is verified first and a wrong one
  is refused under that field; the new one is held to the rule registration enforces. The
  route is session only, like the token routes, and rate limited like sign-in. An account
  that signs in with GitHub or Google and has no password yet is offered **Set a password**
  instead, with no current password to give: the signed-in session is the proof, as it is
  for minting a token, and from then on the email and the password are a way in too. The
  person's `GET /api/v1/auth/me` answer gains `hasPassword`, which says which of the two
  the page should offer.
- The Account page is in sections, listed in a panel beside it the way a project's settings
  are: **Tokens** at `/account/tokens` and **Password** at `/account/password`, with
  `/account` landing on Tokens so every existing link still works. In a narrow window the
  panel folds behind **Show Account**.

## [1.1.1] - 2026-10-25

Renamable and deletable projects, the running version in the dashboard, and the environment
switcher back in the header on a phone.

### Added

- A project's slug can be renamed by its owner, in Settings › Project or with
  `PATCH /api/v1/projects/{slug}`. The old slug stays an alias: API, delivery and asset URLs
  written with it, pictures inside content included, keep working, and no other project can
  take it. Settings › Project lists the old slugs under **Old slugs**, where removing one
  (`DELETE /api/v1/projects/{slug}/previous-slugs/{old}`) makes those URLs answer 404 and frees
  the slug. `ProjectView` gains `previousSlugs`.
- A project can be deleted by its owner, in Settings › Project after typing its name, or with
  `DELETE /api/v1/projects/{slug}`. Everything in it goes: environments, documents and
  versions, assets and their files, keys, webhooks, imports, search entries and members. Its
  slug and old slugs are free again.
- The dashboard says which build of Quillet is running, at the bottom of the account menu:
  the version a release tags the image with and, when the image recorded it, the commit.
  `GET /api/v1/about` answers the same for a session or a CLI key. A new `BUILD_REVISION`
  variable carries the commit; the Docker image fills it from its `REVISION` build argument,
  which the release workflow already passes.

### Changed

- Closed registration is closed by every route. While `AUTH_REGISTRATION=closed`, the
  dashboard's `/register` page is "Page not found" instead of a redirect to sign-in,
  `POST /api/v1/auth/register` answers 404 instead of 403, as if the route did not exist, and
  a GitHub or Google sign-in no longer creates an account for a member on first use: someone
  with no account yet is sent back to sign-in with `oauth_no_account`, while an existing
  account is still signed in and linked by its verified email.

### Fixed

- On a phone the environment switcher stays in the header instead of moving into the account
  menu, where it could not be found; the project's and the environment's names truncate to
  share the row. Quick open still moves into the menu below 640 px.
- Promote can turn the direction round in a project with two environments. Each select used
  to hide the environment the other held, which left From and To one option each; both now
  list every environment, choosing the other side's swaps the two, and a ⇄ button between
  them does the same.

## [1.1.0] - 2026-10-21

A redesigned dashboard, and a preview for every file in Media.

### Added

- A file preview in Media: a Preview button on every tile and list row, and the picture in a
  file's details, open a large dialog with the full image, the PDF, the video or audio player,
  or the first 200 KB of a text file, with Open in new tab and Download.
- Quick open: "Search content" in the header, or ⌘K / Ctrl K, finds a document or a section.
- A status filter (Any, Published, Changed, Draft) and a Sort by select on the content index;
  every earlier `?sort=` address still works.
- `AUTH_GOOGLE_ALLOWED_DOMAINS=*` admits any Google account, for instances that want Google
  sign-in without a Workspace restriction.
- A project says when it is ready after it is created, and where to start.

### Changed

- The dashboard has one shell. A header holds the project switcher, the environment, search,
  the theme and an account menu; the sections are tabs; a left panel appears only where it
  helps (the content tree, Media's folders, the Settings sections), and becomes a sheet below
  1024 px. The editor, the component builder and version mode share one page bar with the
  status, the locale, History, Preview, Save and Publish.
- Every index page has a page header, and its list is a table card that stacks into rows on a
  phone. The brand violet marks the one action on each screen that moves work forward.
- The sign-in, create-account and create-project pages are redesigned; create-project is a page
  of settings rows with a slug that follows the name.
- "Preview on website" is now Preview › On website in the editor, beside Content preview.
- Settings are pages in the panel: Project as settings rows with one Save changes, and Search
  saving the moment it changes.
- The container image is built and smoke-tested only for a release, not on every pull request.

### Fixed

- Minting the first personal access token from Account's empty state no longer loses the
  one-time secret.
- Choosing the current project in the project switcher no longer drops the environment.
- The locale and reference pickers' lists stay in view near the bottom of a short window.
- Images a browser cannot draw (TIFF, HEIC) show their type's icon instead of a broken picture.
- Content positioned inside the page no longer makes the whole shell scroll at 1024 px.
- The API asks Mongoose for the updated document with `returnDocument: 'after'`, so the dev
  server no longer prints a deprecation warning on every webhook poll.

## [1.0.0] - 2026-10-19

The first public release.

### Added

- A management API under `/api/v1`: projects, environments, locales, documents with versions
  and explicit publishing, folders, schemas and components, a content index, environment
  comparison and promotion, and a full-fidelity export and import of a project.
- A delivery API under `/d/v1`: published content only, read with a delivery key, with
  `ETag` and `Cache-Control` on every answer, reference and asset inlining, locale fallback,
  search, and draft preview for a website.
- A dashboard served by the same process: a Markdown and JSON editor, the component builder,
  the media library with image variants and private files, the editorial work queue, webhooks
  with their delivery log, and settings for members, keys and personal access tokens.
- Sign in with a password, with GitHub restricted to allowed organisations, or with Google
  restricted to allowed Workspace domains; registration can be closed.
- Webhooks signed with a rotating secret, delivered with retries and a per-subscription pause.
- Asset storage on a mounted disk or any S3-compatible bucket, with an optional CDN in front
  of the API.
- One Docker image carrying all three surfaces, and a Helm chart that deploys it.
