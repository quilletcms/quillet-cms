# Quillet

Quillet is a headless CMS: content is authored per locale, versioned on every
save, and published explicitly, so what a site serves changes only when someone
says so. It has two HTTP surfaces — a management API under `/api/v1` for
authoring, keys and publishing, and a cached public read API under `/d/v1` that
serves published content with locale fallback and `ETag`-based conditional
requests.

This repository is the API, its OpenAPI contract and the dashboard
(`apps/dashboard`). The browser SDK and the CLI are separate.

## Prerequisites

- **Node 26.** The version is pinned in `.nvmrc`, so `nvm use` picks it up.
- **Docker**, for Mongo, Redis and MinIO.

## Getting started

```bash
nvm use                      # Node 26
docker compose up -d         # Mongo (a single-node replica set), Redis and MinIO
npm install
cp .env.example .env         # then put a real SESSION_SECRET in it
```

`SESSION_SECRET` has to be at least 32 characters; `openssl rand -base64 48`
produces something suitable. It signs the session cookie, so rotating it
invalidates every session at once. `npm run dev` reads `.env` for you; the API
itself reads only the process environment, so a deployment passes real variables
in and needs no file:

```bash
npm run dev
```

The API is then on `http://localhost:3000`:

| Path                  | What it is                                             |
| --------------------- | ------------------------------------------------------ |
| `/`                   | The dashboard, when `apps/dashboard` has been built    |
| `/api/v1/*`           | Management API: auth, projects, keys, content, publish |
| `/api/v1/about`       | Which build is running: version and, if known, commit  |
| `/d/v1/:project/:env` | Delivery API: published content, cached                |
| `/healthz`            | Liveness. 200 while the process runs, drain included   |
| `/readyz`             | Readiness. 503 while draining, or a dependency is down |
| `/api/docs`           | Swagger UI, in development only                        |

Other scripts, all from the repository root:

```bash
npm test          # every suite (needs `docker compose up -d`)
npm run lint      # eslint per package, then a repo-wide prettier check
npm run build     # compile every workspace
npm run migrate   # build every index, idempotently (see Deployment notes)
npm run openapi   # regenerate openapi.json from the running route decorators
npm run format    # apply prettier

npm run e2e -w apps/dashboard   # the browser suite (see Browser verification)
```

`npm test` boots an in-memory Mongo replica set per Jest worker but uses the
**real Redis** from `docker-compose.yml`, so the containers have to be up.

The asset store's contract suite is the one exception to "the containers have
to be up": it runs the `disk` adapter always and the `s3` adapter only when
`TEST_S3_ENDPOINT` names a bucket, logging one line and skipping that half
otherwise, so a checkout without Docker still passes. Prove the S3 adapter
with:

```bash
TEST_S3_ENDPOINT=http://localhost:9002 npm test -w apps/api -- store.contract
```

It writes under a random `contract-…` prefix of the compose bucket and deletes
it afterwards. Point it at a real bucket and it would do the same there, so
do not.

### A note on published ports: Redis 6381, MinIO 9002

`docker-compose.yml` publishes Redis on **6381**, not 6379, and MinIO on
**9002** (console **9003**), not 9000: the machines this was built on already
had unrelated containers on 6379, 6380 and 9000. `REDIS_URL` and
`ASSET_S3_ENDPOINT` in `.env.example` match. Tests take the same defaults and
can be pointed elsewhere with `TEST_REDIS_URL` and `TEST_S3_ENDPOINT`.

**Two suite runs can share one Redis.** Everything Quillet writes there —
sessions, rate-limit counters, the delivery cache, the transform locks — lives
under `REDIS_KEY_PREFIX`, and the test harness gives each _run_ a namespace of
its own (`q:t<random>w<worker>:`) rather than a database. Cleanup between suites
deletes that namespace and nothing else, so a second run started beside the
first cannot touch it, whatever database either was pointed at.

This used to be the other way round, and the advice here used to be wrong in a
way worth knowing about if you are reading an older branch: the harness replaced
the database in `TEST_REDIS_URL` with the Jest worker number and then flushed
it, so "give the other run a different database number" did nothing at all —
worker 1 of both runs landed on database 1 regardless. It never failed as a
visible collision; it failed as **spurious `401`s and `429`s** in suites with
nothing to do with either run, because a session had been flushed out from under
a request or a counter reset by the other one.

`TEST_REDIS_URL` is still honoured in full, database included, if you would
rather keep runs on separate databases or separate servers anyway.

MinIO's images come from `quay.io/minio/*` rather than Docker Hub, which no
longer serves `minio/minio` anonymously. The credentials are fixed at
`quillet` / `quillet-local` and are not secrets: the contract suite has to run
from a fresh checkout. A one-shot `minio-init` sidecar creates the
`quillet-test` bucket, the way `mongo-init` initialises the replica set.

## Testing the prototype

A walk through the dashboard in a browser, about half an hour from a fresh
checkout. Every address, button and sentence below is the one on screen; each
step is one action, followed by what you should see. Two `curl` steps use the
key a step above prints once.

1. **Start the stack.** `docker compose up -d`, then `npm run dev` — the API answers on http://localhost:3000 (`curl http://localhost:3000/readyz` prints `{"status":"ok","mongo":"up","redis":"up"}`) and the dashboard on http://localhost:5173.
2. **Open http://localhost:5173** — you are sent to **Sign in** (`/login`).
3. **Press "Create one"** under the form — **Create account**. Fill Name, Email and a Password of at least 12 characters, press **Create account** — back on **Sign in** with the notice "Account created — sign in to continue."
4. **Sign in** — **Projects**, "No projects yet", with a **Create a project** button.
5. **Create the project:** Name `Handbook`, Slug `handbook`. **Locales** is a search over the catalogue rather than a text field: type `en-US` and press Enter — the chip **English (United States) en-US** appears and **Default locale** follows the first pick — then type `de-DE` and press Enter for **German (Germany)** (typing aims at the first match, and `German` alone offers six countries). **Environments** below it already holds one chip, **Prod** — type `staging` into the box beside it and press **Add** for a second, and leave **Default environment** on `Prod (prod)`. Press **Create project** — `/p/handbook/content`. Across the top is the project header: the mark (a link to **All projects**), the project switcher reading **Handbook**, the **Environment** select on **Prod** with **Staging** in its list, **Search content** (Ctrl/Cmd+K), the theme toggle and a round button with your initials, the **Account menu**, which holds your name and email, **Account**, **Sign out** and, at the bottom, which build of Quillet is running (`Quillet 1.1.1 · 0b5b73f`: the version and the commit, when the image recorded one). Under it are the section tabs **Content**, **Media**, **Components**, **Promote** and **Settings**; the left panel holds the Content tree, and the page is **Content**, with **Start here** and a **New** menu. Below 1024 px the panel folds behind a **Show Content** button at the start of the tabs and opens as a sheet; below 640 px **Search content** moves into the account menu, and the project's and environment's names truncate to share the row.
6. **New → Document:** Key `landing/hero`, Type **Structured**, press **Create document** — the editor opens at `/p/handbook/content/landing/hero` on `{}`; the tree opens the `landing` folder (an **Up one level** link over its one row, `hero`), and the page bar across the top of the editor holds, left to right, the breadcrumb "landing / hero", a **Draft** pill whose tooltip reads "Version 1", the locale switcher on **en-US**, then **History**, **Preview**, **Save** and **Publish**. Below 1280 px History and Preview show only their icons, with their names as tooltips.
7. **Replace the text** with `{"title": "Hello", "cta": "Go"}` and press **Save** (or Ctrl/Cmd+S) — "Saved." above the editor, and the pill's tooltip reads "Version 2" (version 1 is the empty document the dialog created).
8. **Press Publish**, then **Publish** in **Publish this document?** — the pill reads **Published**, and a ⋮ button before Publish (**Publishing actions**) holds **Unpublish**.
9. **Press Pretty-print**, then delete the colon after `"title"` — a red sentence above the editor, "Line 2, column 11: a colon was expected after the property name.", a marker under the spot in the text, and Save unavailable. Put the colon back and press **Save** — "Saved.", and the tooltip still reads "Version 2": reformatting is not a change to the content, so no version is added.
10. **A Markdown document:** press **Up one level**, then **New** → **Document**: Key `guides/intro`, Type **Markdown**, **Create document** — a **Visual** editor with a formatting toolbar, and a **Source** tab beside it. Type `# Introduction` and press Enter: the `#` becomes a heading as you type. Press **Image** to put a picture in from the media library or to upload one into it. Switch to **Source** to see the Markdown that will be stored — a **Preview** pane sits beside it (two tabs of the same names on a window 1024 px wide or narrower), and **Expand** gives either the whole width. **Save**.
11. **A plain-text document:** **Up one level**, **New** → **Document**: Key `notes/plain`, Type **Plain text** — a monospaced text area and nothing else; type a line and **Save**.
12. **Open `landing/hero` again and press the locale switcher** in the page bar (it reads **en-US**), then choose **de-DE (not translated)** — "This document has no de-DE translation yet." over the en-US document, read-only.
13. **Press "Start the de-DE translation"** — the editor opens on `{}` and the panel **2 fields inherited from en-US** lists `title` and `cta`, each with an **Inherited from en-US** badge.
14. **Press `title` in that panel** — it leaves the list (**1 field inherited from en-US**) and `"title": "Hello"` is in the text; change it to `"Hallo"` and **Save** — "Saved."
15. **Open `guides/intro` in `de-DE`** the same way — the same offer, this time with an **Inherited from en-US** badge over the read-only body: a Markdown or text document falls back as a whole.
16. **Press the Components tab** — "No components yet", "A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere.", and a **New** menu. Choose **Component**: the builder opens at `/p/handbook/components/new` on an empty field list under the component's own settings, with the **Name** box enabled and focused. Type `cta` and **Save** — nothing was written until then, and the address is now `/p/handbook/components/cta`, at version 1.
17. **Build the CTA:** Title `CTA`. **Add field** — Name `label`, Type **Text**, tick **Required**. **Add field** — Name `link`, Type **Link**, tick **Required**. **Preview field** `label`. **Save** — "Saved.", and the page bar's pill has "Version 2" in its tooltip (version 1 is the empty component the first **Save** wrote). **Publish** — **Published**.
18. **Build the hero:** **Components** → **New** → **Component**, Name `hero`, **Save** — version 1 at `/p/handbook/components/hero`. Title `Hero`. **Add field** `title` (Text, **Required**), `cta` (Text), `blurb` (**Rich text**), `image` (**Image**, Accept `image/*` then **Add type**), `sku` (Text, **untick Translatable**). Preview field `title`. **Save**, **Publish** — **Published**, at version 2.
19. **Press Versions** in the builder's page bar — **Versions of Hero** over `_schemas/hero (en-US)`, a **From / To** pair already reading "From v1 to v2": _Settings: title "" → "Hero" · preview none → title_, _Added `title` (Text)_, _Added `cta` (Text)_, _Added `blurb` (Rich text)_, _Added `image` (Image)_, _Added `sku` (Text)_, with **Show JSON** under them. Each row has the same disclosure — **What changed in v2** — and **Restore as new draft** is at the foot. Close it.
20. **Bind from the Details panel:** open `landing/hero` (en-US). Under **Details** the **Schema** select reads **None** and lists `cta` and `hero`; choose `hero` and **Save** — the editor gains a **Form / JSON** toggle and opens on **Form**, with a `title` box, a `cta` box, a rich text area for `blurb`, an `image` field reading **Choose an image**, and a `sku` box. The version does not move: a binding is not a change to the content.
21. **Fill the shared field:** type `HB-001` in `sku` and **Save** — the pill reads **Changed since published**, its tooltip "Version 3 · version 2 is published". **Publish** — **Published**, at version 3.
22. **Bind from the folder:** press `landing` in the breadcrumb, then **New** → **Document** — the Key box is pre-filled with `landing/`; make it `landing/_index`, **Create document** — the editor says "Folder settings. Set `defaultSchema` to a schema name to validate every JSON document in this folder."; type `{"title": "Landing", "defaultSchema": "hero"}` and **Save** — at the root of the tree the folder is now called **Landing**. Back in `landing/hero`, the Schema select's first option reads **Inherit from folder**; choose it and **Save** — it reads **Inherited from folder: hero** and the form is still there.
23. **Press Components** — the `hero` row reads **5 fields**, **2 instances** and **Published**. Press the count — the builder opens on its **Instances** tab, "Every document this component is in force for, and whether it still matches.", with a **Draft / Published** toggle and both rows of `landing/hero` — `en-US` labelled **Hello** by its preview field, `de-DE` labelled by its key because its body was written before the component existed — each **Valid**.
24. **Problems in the JSON view:** back in `landing/hero`, press **JSON** and delete the `"title"` line — **1 problem** under the editor: `title` "Missing `title`.", with a marker in the text; press the row and the cursor goes to it. Press **Save** anyway — the API refuses it and the same sentence stays in the list, with no banner.
25. **Problems in the form view:** put the line back and press **Form** (while the text is not JSON the tab is unavailable and says "Fix the JSON first."); clear the `title` box and **Save** — "Missing `title`." under the box. Type the title back.
26. **Build the page:** **Components** → **New** → **Component**, Name `page`, **Save**. Title `Page`. **Add field** `title` (Text, **Required**); **Add field** `hero`, Type **Reference**, Target **Hero** (the select also offers **Any component**, and `page` itself — a reference is a pointer, so it may point at its own kind); **Add field** `sections`, Type **Block list**, **Allowed components** **Hero** then **CTA**, **Maximum items** `20`. Preview field `title`. **Save**, **Publish** — the library lists three components and the `page` row reads **3 fields**, **Not used yet** and **Published**.
27. **A page to put them in:** the **Content** tab → **New** → **Document** `pages/_index` (Structured), type `{"defaultSchema": "page"}`, **Save**. **Up one level**, **New** → **Document** `pages/home` — it opens on the **Form** rather than on `{}`, because the dialog seeded it from the folder's component: the JSON tab reads `{"title": ""}`. Type `Home` in `title`, press the `hero` picker and choose `landing/hero`.
28. **Add two blocks:** press **Add block** — a menu of **Hero** and **CTA**. Choose **Hero**: the block draws `title`, `cta`, `blurb`, `image` and `sku`. Type `Everything is 20% off` and `Shop now`, write a line in `blurb`, press **Choose an image** → **Upload**, pick a PNG and press **Choose**, and type `SPR-2026` in `sku`. Press **Add block** → **CTA**: `label` `Questions?`, then **Link to** **A document in this project** and choose `landing/hero` (the picker lists json documents only — a link's `ref` has to name one the API can check). **Save**, **Publish** — the JSON tab shows each block carrying `_component`, the image as `{"$asset": "…"}` and the link as `{"ref": "landing/hero"}`.
29. **A shared field is not translated:** open `landing/hero` and switch the locale to **de-DE** — the form draws `title`, `cta`, `blurb` and `image`, and where `sku` would be it says **Shared across locales.** The panel beside it reads **1 field inherited from en-US** and lists `cta` alone: `sku` is not untranslated, it is shared. **Publish** — **Published**, at version 1.
30. **Switch back to en-US** — the **Used by** panel lists `pages/home` with `hero` and `sections.1.link` under it: the slot the page holds it in, and the block whose link points at it. Hover the `hero` row in the tree and press its ⋮ (**Actions for hero**) — **Rename (F2)** and **Delete (Del)** are unavailable, each carrying the reason "Used by 1 document"; a rename is a copy and a delete, and the API refuses both with a 409 rather than leave a page pointing at nothing.
31. **A delivery key:** **Settings** → **Keys** → **New key**: Name `Website`, Kind **Delivery**, Environment `Prod (prod)`, press **Create key** — **Your new key** shows the **Key ID** (`qk_…`) and the **Secret** once, each with a **Copy** and a **Download** of its own. Copy both halves, then press **I have copied the secret** — the key is in the table with a **Revoke** button and no secret.
32. **Read it through delivery:** `curl -s -u 'qk_…:qs_…' http://localhost:3000/d/v1/handbook/prod/content/pages/home` — `content.hero` is the hero's body inlined, `{"title":"Hello","cta":"Go","sku":"HB-001"}`, and `_meta.refs[0].key` is `landing/hero`; each section carries `_component`, the image is inlined with its `url` and `variants` and is listed in `_meta.assets` as `sections.0.image`, and the CTA block's `link.ref` is still the plain key `landing/hero` — a link wants the target's address, so delivery leaves it alone and keeps it out of `_meta.refs`. Add `?locale=de-DE` — `content.hero.title` is `Hallo` and `_meta.refs[0].resolvedLocale` is `de-DE`, while the page itself reports `"fallbackLocale":"en-US"` and `"fallbacks":["*"]`: it has no de-DE version of its own.
33. **The shared field, and the delete that is refused:** `curl -s -u 'qk_…:qs_…' 'http://localhost:3000/d/v1/handbook/prod/content/landing/hero?locale=de-DE'` — the body is `{"title":"Hallo","cta":"Go","sku":"HB-001"}` and `_meta.fallbacks` is `["cta"]`: `sku` came from `en-US` and is **not** listed, because it is not untranslated, it is shared. Then press **Components** and open the `hero` row's ⋮ — **Delete** is unavailable, reading "Used by 2 instances".
34. **A conflicting edit:** open `landing/hero` in two tabs, both on **JSON**. In the first, change `cta` and **Save**. In the second, change `title` and **Save** — a red banner, "This document moved on — Someone else saved this document — reload to see their version, then reapply your change.", with **Reload** inside it.
35. **Press Reload** — **Discard your changes?** names `landing/hero`; press **Discard and reload** — the first tab's text, and a notice "Your previous edits were discarded." with **Restore them** beside it; press that — your text is back, unsaved, and **Save** now lands.
36. **Press History** — a sheet lists v5 down to v1, **Published** on v3, each with who wrote it ("you") and the note it was saved with, if any. Press **View** on `v1` — "Viewing v1 — the current draft is v5" with **Back to draft** and **Restore as new draft**; press Restore — refused, "Could not restore this version — title: Missing `title`.": v1 is the empty document the dialog created, and the folder's schema now requires a title.
37. **Open History again and press View on `v2`** — "Viewing v2 — the current draft is v5"; press **Restore as new draft** — back on the draft at `v6`, whose History entry reads "Restored v2".
38. **Keyboard:** on any project page press Tab once — **Skip to content** appears in the top-left corner; Enter puts focus in the content area. Reload and Tab on instead, past the header and the section tabs into the left panel, until a row of the tree has focus (the folders come first, `_schemas` among them): ↓ and ↑ move between rows, → opens a folder (focus lands on its first row), ← goes up a level, Enter opens a document (its row stays focused and is marked as the current page), F2 opens **Rename this document**, Delete opens **Delete this document?**, and Shift+F10 opens the row's menu — **Rename (F2)** and **Delete (Del)**; Escape closes each and puts focus back on the row.
39. **A locale the project does not have:** change the address to `…/content/landing/hero?locale=fr-FR` — "This project has no fr-FR locale." with an **Open the en-US version** link, and nothing fetched behind it.
40. **Roles:** register a second account in a private window. As the owner: **Settings** → **Members** → **Add member**, that email, Role `viewer`, **Add member** — the person is listed with a `viewer` badge. Signed in as them: **Settings** says "Only an owner can change this", there is no **Keys** in the Settings panel, **Members** says "You can't see the member list", and editing a document then pressing **Save** answers with a banner above the editor, "Could not save this document — This needs the editor role."
41. **Locales from the list:** as the owner again, **Settings** → **Project**. The **Locales** box holds the two chips the project was created with; type `fr-` — the list narrows to the sixteen French regions (the bare `fr` also matches a few names that contain those letters, such as "Suid-Afrika" and "Frysk", because the search reads English name, native name and tag) — choose **French (France)** and press **Save changes** — "Saved." above the form, and `GET /api/v1/projects/handbook` now lists `fr-FR`. Then press the ✕ on the **German (Germany)** chip and **Save changes** again — refused under the box, "Remove the 1 document in de-DE first. Among them: landing/hero." (the translation of step 14), with no banner and nothing changed; choose **German (Germany)** from the list again to put the chip back (no save needed: the refused save changed nothing, so the form is back to what the API holds).
42. **Delete an environment:** **Settings** → **Environments** → **New environment**: Key `staging`, Name `Staging`, **Create environment** — the row is in the list and `Staging` is in the header's **Environment** select. Switch the select to **Staging**, mint a delivery key on it (**Settings** → **Keys** → **New key**, Environment `Staging (staging)`), then **Settings** → **Environments** and press **Delete** on the Staging row — **Delete staging?** names `Staging · staging` and counts what goes, "Its 0 documents and 1 key go with it. This cannot be undone.", with **Delete environment** held until it can say so. Press it — the row is gone, the address is back on `?env=prod`, the select reads **Prod**, and in **Keys** the staging key is **Revoked**, its Environment column reading **Environment deleted** — it reached one environment that no longer exists, not every one of them.

## The first project, end to end

Everything below is a real transcript against a fresh `npm run dev`. Each
request is one `curl`; the only state carried between them is the session
cookie in `cookies.txt` and the key secrets the API prints once.

**1. Register, and sign in.** Registration creates the user; login sets the
session cookie the management API authenticates with.

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct horse battery staple","name":"Ada Lovelace"}'
# {"id":"6aa1ffdd3469a49719765199","email":"ada@example.com","name":"Ada Lovelace"}

curl -s -X POST http://localhost:3000/api/v1/auth/login -c cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct horse battery staple"}'
# {"id":"6aa1ffdd3469a49719765199","email":"ada@example.com","name":"Ada Lovelace"}
```

**2. Create a project.** The caller becomes its owner, and its environments are
created with it in the same transaction.

```bash
curl -s -X POST http://localhost:3000/api/v1/projects -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"slug":"handbook","name":"Handbook","defaultLocale":"en-US","locales":["en-US","de-DE"]}'
# {"id":"...","slug":"handbook","name":"Handbook","defaultLocale":"en-US","locales":["en-US","de-DE"],"settings":{},"createdAt":"..."}

curl -s http://localhost:3000/api/v1/projects/handbook/environments -b cookies.txt
# [{"id":"...","key":"prod","name":"Prod","isDefault":true,"createdAt":"..."}]
```

An owner can rename the slug later, in **Settings › Project** or with
`PATCH /api/v1/projects/handbook` and `{"slug":"guide"}`. The old slug becomes
an alias in `previousSlugs`: API, delivery and asset URLs written with it,
pictures inside content included, keep answering, and no other project can take
it. **Old slugs** in the same screen (or
`DELETE /api/v1/projects/guide/previous-slugs/handbook`) removes one, after which
those URLs answer 404 and the slug is free again.

**Delete project**, the last row of **Settings › Project** (owners only), removes
the project with everything in it once its name is typed into the confirmation:
environments, documents and versions, assets and their files, keys, webhooks,
imports, search entries and members. It cannot be undone. Every URL under the
slug and its old slugs answers 404 afterwards, and the slugs are free again. The
API route is `DELETE /api/v1/projects/{slug}`, which answers 204.

Name them yourself with `environments`, a list of `{ key, name? }`, and say
which one is the default with `defaultEnvironment`:

```bash
curl -s -X POST http://localhost:3000/api/v1/projects -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"slug":"shop","name":"Shop","defaultLocale":"en-US","locales":["en-US"],
       "environments":[{"key":"prod"},{"key":"staging"}],"defaultEnvironment":"prod"}'

curl -s http://localhost:3000/api/v1/projects/shop/environments -b cookies.txt
# [{"id":"...","key":"prod","name":"Prod","isDefault":true, ... },
#  {"id":"...","key":"staging","name":"Staging","isDefault":false, ... }]
```

The key rules are the ones `POST …/environments` enforces — lowercase letters,
digits and hyphens, two to sixty-four characters, and never one the delivery
API has taken (`assets`) — so a key this route accepts is one that route would
have accepted too. A repeated key is a 422 on `environments.N.key`; a
`defaultEnvironment` that is not in the list is a 422 on its own field; an
empty list is refused, because a project with no environment could hold no
content. A missing `name` is the key with its first letter capitalised, which
is the same rule for every environment and not a table of conventional names.

`POST …/environments` adds one later, and takes two optional fields the
project form does not: `cloneFrom`, the environment to start it as a copy of,
and `includeDrafts`, whether to copy each document's current draft as a second
version beside the published one. Both are described where they belong —
[Promoting between environments](#promoting-between-environments).

Omit both fields and the project gets one environment, `prod`. It used to be
`main`, and a project created before that changed still has it and still
works: nothing resolves an environment by name — the default is the row
carrying `isDefault`, and every other one is addressed by the key in the URL.

**3. Mint two keys.** A CLI key writes and publishes across environments; a
delivery key only reads published content, and only from the environment it
names. The `secret` is in the response and nowhere else — it is stored hashed.

```bash
curl -s -X POST http://localhost:3000/api/v1/projects/handbook/keys -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Laptop CLI","kind":"cli","scopes":["content:read","content:write","content:publish"]}'
# {"keyId":"qk_dxnoxZsypHTVeNp-", ... ,"secret":"qs_DdrqymOmFr3hCNo_..."}

curl -s -X POST http://localhost:3000/api/v1/projects/handbook/keys -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Website","kind":"delivery","scopes":["content:read"],"env":"prod"}'
# {"keyId":"qk_etwgYxH37-__sZ3B", ... ,"env":"prod","secret":"qs_2tb5Je0MJerwhg0..."}
```

Keys authenticate with HTTP Basic — `keyId` as the user, `secret` as the
password:

```bash
CLI='qk_dxnoxZsypHTVeNp-:qs_DdrqymOmFr3hCNo_...'
DELIVERY='qk_etwgYxH37-__sZ3B:qs_2tb5Je0MJerwhg0...'
```

**4. Save a document.** A save appends a version and moves the draft head. It
does not publish.

```bash
curl -s -X PUT \
  "http://localhost:3000/api/v1/projects/handbook/envs/prod/documents/guides/intro?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"md","content":"# Introduction\n\nWelcome to the handbook.","title":"Introduction","tags":["guide"]}'
# {"key":"guides/intro","locale":"en-US","type":"md","version":1,"publishedVersion":null, ... }
```

Which is why delivery still has nothing to serve:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  "http://localhost:3000/d/v1/handbook/prod/content/guides/intro" -u "$DELIVERY"
# 404
```

**5. Publish, and read it back.** Publishing marks the version live and
invalidates the delivery cache for that environment.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/prod/publish" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"guides/intro","locale":"en-US"}]}'
# {"results":[{"key":"guides/intro","locale":"en-US","version":1,"publishedAt":"...","status":"published"}]}

curl -s -i "http://localhost:3000/d/v1/handbook/prod/content/guides/intro" -u "$DELIVERY"
# ETag: W/"aace0321bbfceab8..."
# Vary: Authorization
# Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=60
#
# {"key":"guides/intro","locale":"en-US","type":"md","content":"# Introduction\n\nWelcome to the handbook.",
#  "_meta":{"resolvedLocale":"en-US","fallbackLocale":null,"fallbacks":[],"version":1,"publishedAt":"...","contentHash":"aace0321..."}}
```

`_meta` reports how the answer was resolved. Asking for a locale with nothing of
its own comes back with the body that filled the gap, and says so:

```bash
curl -s ".../d/v1/handbook/prod/content/guides/intro?locale=de-DE" -u "$DELIVERY"
# {"key":"guides/intro","locale":"de-DE", ... ,"content":"# Introduction\n\nWelcome to the handbook.",
#  "_meta":{"resolvedLocale":"en-US","fallbackLocale":"en-US","fallbacks":["*"], ... }}
```

## Schemas and references

A **schema** says what a JSON document's body must look like. A **reference** lets
one document point at another, which the delivery API then inlines — so a page
holds a component rather than a copy of it. Both are ordinary documents: a schema
lives at `_schemas/<name>`, is versioned and published like everything else, and
is pushed by the CLI with no new machinery.

This section continues the transcript above, in the same project and with the
same two keys. One more variable, because every management request below is
addressed to the same environment:

```bash
E=http://localhost:3000/api/v1/projects/handbook/envs/prod
```

**1. Write two schemas.** Draft 2020-12, saved as `json` documents. `page` gives
its `hero` property an `x-quillet.ref`: the property holds a reference, and the
target must be a `hero`.

```bash
curl -s -X PUT "$E/documents/_schemas/hero?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Hero","content":{"type":"object","required":["headline"],
       "additionalProperties":false,"properties":{
         "headline":{"type":"string","minLength":3},
         "blurb":{"type":"string","x-quillet":{"widget":"textarea"}}}}}'
# {"key":"_schemas/hero","locale":"en-US","type":"json","title":"Hero", ... ,"version":1,"publishedVersion":null, ... }

curl -s -X PUT "$E/documents/_schemas/page?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Page","content":{"type":"object","required":["title"],
       "additionalProperties":false,"properties":{
         "title":{"type":"string"},
         "hero":{"type":"object","x-quillet":{"ref":"hero"}}}}}'
# {"key":"_schemas/page", ... ,"version":1,"publishedVersion":null, ... }
```

`_schemas/` is reserved the way `_index` is: it is on the management API and in
the dashboard tree, and delivery neither serves it nor lists it.

**2. Bind a folder.** A document can name its own schema, but a folder can name
one for everything under it. `defaultSchema` in `landing/_index` binds every
`json` document in `landing/` that does not say otherwise.

```bash
curl -s -X PUT "$E/documents/landing/_index?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"title":"Landing","defaultSchema":"page"}}'
# {"key":"landing/_index", ... ,"schema":null,"effectiveSchema":null,"schemaSource":null, ... }
```

The `_index` itself stays unbound — it is the settings carrying the default, not
a body the default describes.

**3. Save something that does not fit.** The save is refused, with one message
per failing field, keyed by the path in the request that caused it. Every failure
is reported at once, not just the first.

```bash
curl -s -i -X PUT "$E/documents/landing/spring?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"hero":null}}'
# HTTP/1.1 422 Unprocessable Entity
#
# {"error":"validation_failed","message":"Could not save the document.",
#  "fields":{"content.title":"Missing `title`.","content.hero":"Must be an object."}}
```

Nothing was written: there is no version 1 of `landing/spring` yet.

**4. Create the component, then the page that references it.** The component
names its schema directly. The page inherits `page` from the folder, and its
`hero` is a reference — checked at save time against what the schema demands.

```bash
curl -s -X PUT "$E/documents/components/heroes/spring-sale?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","schema":"hero","title":"Spring sale","content":{
       "headline":"Spring sale","blurb":"Everything in the shop, 20% off until April."}}'
# {"key":"components/heroes/spring-sale", ... ,"schema":"hero","effectiveSchema":"hero","schemaSource":"document", ... }

curl -s -X PUT "$E/documents/landing/spring?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Spring","content":{
       "title":"Spring at Quillet","hero":{"$ref":"components/heroes/spring-sale"}}}'
# {"key":"landing/spring", ... ,"schema":null,"effectiveSchema":"page","schemaSource":"folder","version":1, ... ,
#  "content":{"title":"Spring at Quillet","hero":{"$ref":"components/heroes/spring-sale"}}}
```

`effectiveSchema` is the schema in force and `schemaSource` says who decided it —
the document itself, or the folder.

**5. Publish the four of them.** A publish is one decision, so a batch that
publishes a schema and the documents measured against it is accepted.

```bash
curl -s -X POST "$E/publish" -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"_schemas/hero","locale":"en-US"},{"key":"_schemas/page","locale":"en-US"},
       {"key":"components/heroes/spring-sale","locale":"en-US"},{"key":"landing/spring","locale":"en-US"}]}'
# {"results":[{"key":"_schemas/hero","locale":"en-US","version":1,"publishedAt":"...","status":"published"},
#             {"key":"_schemas/page", ... },
#             {"key":"components/heroes/spring-sale","locale":"en-US","version":1, ... },
#             {"key":"landing/spring","locale":"en-US","version":1, ... }]}
```

**6. Read the page.** Delivery replaces each `{"$ref": ...}` with the published
body of the document it names, resolved into the same locale under the same
fallback rules, and `_meta.refs` reports what was reached.

```bash
curl -s -i "http://localhost:3000/d/v1/handbook/prod/content/landing/spring" -u "$DELIVERY"
# ETag: W/"62903f5ebebb587df2236b89832948693f323894b0bbb80eb0d4988b2c02ea11"
#
# {"key":"landing/spring","locale":"en-US","type":"json",
#  "content":{"title":"Spring at Quillet",
#             "hero":{"headline":"Spring sale","blurb":"Everything in the shop, 20% off until April."}},
#  "_meta":{"resolvedLocale":"en-US","fallbackLocale":null,"fallbacks":[],"version":1,"publishedAt":"...",
#           "contentHash":"62903f5ebebb587df2236b89832948693f323894b0bbb80eb0d4988b2c02ea11",
#           "refs":[{"path":"hero","key":"components/heroes/spring-sale","resolvedLocale":"en-US","version":1}],
#           "assets":[]}}
```

`?refs=` chooses how deep to follow, 0 to 5, 3 by default; `refs=0` leaves every
reference exactly as written.

**7. Republish the component.** The page is not touched — no save, no publish —
but the body it serves is, and so is its `ETag`. The hash is taken over the
inlined body, which is what makes that work.

```bash
curl -s -X PUT "$E/documents/components/heroes/spring-sale?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","schema":"hero","title":"Spring sale","content":{
       "headline":"Spring sale, extended","blurb":"Everything in the shop, 20% off until May."}}' > /dev/null
curl -s -X POST "$E/publish" -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"components/heroes/spring-sale","locale":"en-US"}]}'
# {"results":[{"key":"components/heroes/spring-sale","locale":"en-US","version":2, ... ,"status":"published"}]}

curl -s -i "http://localhost:3000/d/v1/handbook/prod/content/landing/spring" -u "$DELIVERY"
# ETag: W/"5a8fe4ab38688c63a9c85edc7f2938e4674e40319a25cc817af7072d7d232a74"
#
# {"key":"landing/spring", ... ,
#  "content":{"title":"Spring at Quillet",
#             "hero":{"headline":"Spring sale, extended","blurb":"Everything in the shop, 20% off until May."}},
#  "_meta":{ ... ,"version":1,"contentHash":"5a8fe4ab...",
#           "refs":[{"path":"hero","key":"components/heroes/spring-sale","resolvedLocale":"en-US","version":2}],
#           "assets":[]}}
```

`_meta.version` is still 1 — that is the page's own version, and the page did not
change. `_meta.refs[].version` is the component's, and it moved.

**8. Try to delete the component.** Ask first who is using it, then delete it
anyway and watch the API refuse.

```bash
curl -s "$E/references/components/heroes/spring-sale" -u "$CLI"
# {"usedBy":[{"key":"landing/spring","locale":"en-US","path":"hero"}]}

curl -s -i -X DELETE "$E/documents/components/heroes/spring-sale?locale=en-US" -u "$CLI"
# HTTP/1.1 409 Conflict
#
# {"error":"in_use","message":"This document is referenced by other documents; remove those references first.",
#  "usedBy":[{"key":"landing/spring","locale":"en-US"}]}
```

The same refusal applies to a `sync/bulk` deletion, and it fails the whole push
rather than part of it. A rename is a write plus a delete, so it is guarded by
the same rule.

**9. Take the types.** One `.d.ts` for the whole environment, generated from the
published schemas — `?draft=1` generates from the drafts instead. The `ETag` is
taken from the versions it read, so a build that already has the file pays a 304.

```bash
curl -s -i "$E/types" -u "$CLI"
# Cache-Control: no-store
# ETag: W/"00ca6dd7c2f5f764..."
# Content-Type: text/plain; charset=utf-8
#
# /** Generated by Quillet from project `handbook`, environment `prod`. Do not edit. */
#
# export type Ref<T> = { $ref: string } | T
#
# export interface Hero {
#   _component?: 'hero'
#   headline: string
#   blurb?: string
# }
# export interface Page {
#   _component?: 'page'
#   title: string
#   hero?: Ref<Hero>
# }
#
# export interface Schemas {
#   hero: Hero
#   page: Page
# }
#
# export interface Lakes {}
```

A reference property is a `Ref<T>`: `{ $ref: string }` before delivery inlines
it, and the target afterwards. `Schemas` names every schema in the environment,
so a consumer can index it by name. Every interface leads with `_component`, the
name of the schema it came from — the API compiles that name into each schema as
a `const` — which is what lets a site tell one block of a list from another; see
[Components](#components).

Finally, `list` reports the binding too, so a consumer can tell what shape an
item's body has without reading it:

```bash
curl -s "http://localhost:3000/d/v1/handbook/prod/list?prefix=landing/" -u "$DELIVERY"
# {"prefix":"landing/","locale":"en-US","folders":[],
#  "items":[{"key":"landing/spring","locale":"en-US","type":"json","title":"Spring","order":0,"tags":[],
#            "schema":"page","version":1,"publishedAt":"...","contentHash":"c5a8bbe5..."}]}
```

`GET /d/v1/:project/:env/search?q=…` answers the published pages that answer a
question, best first. Each hit names the document, the heading the answer was
found under and that heading's `anchor`, with a plain-text `snippet` around the
match — so a site links straight to the place rather than to the page, and marks
the terms itself. `prefix` and `tags` filter as they do on `list`; `limit` and
`offset` reach the first 200 results and no further. A locale with nothing
published for a key is answered from the project's default locale, and that hit
carries `fallbackLocale`. Only published content is ever searched: `preview` and
`at` are refused.

A document is searchable unless its own **Searchable** setting says otherwise,
or the published `_index` of a folder above it does — a folder's setting takes
effect when that `_index` is published, exactly as its `defaultSchema` does, and
a document's own setting takes effect as soon as it is saved. A whole project
can be switched off in **Settings › Project**, which deletes its index; turning
it back on rebuilds it. **Rebuild search index** there is the repair for the one
thing the index cannot fix by itself — a crash between a publish and the index
write. It rebuilds the project's default environment and names it on the button,
because the route behind it is per environment and that is the one a site is
almost always reading, and it is allowed five times an hour per environment.

A site reading through `@quillet/sdk` asks the same question as
`q.search('promotion', { prefix: 'docs/', limit: 10 })`, and renders the page a
hit points into with `renderMarkdown(md, { headingIds: true })` — which puts on
each `h2` and `h3` the very `id` that hit's `anchor` names. `headingSlug` and
`headingSlugs` build those ids on their own for a consumer that renders its own
HTML, and under Next.js every search read is tagged
`quillet:search:<project>/<env>` — one tag for every query, because one event is
what retires them all.

### In the dashboard

Components have a screen of their own — the library and the builder — described
under [Components](#components). What follows is what the _document_ editor does
with the component a document is bound to.

A document is **bound** to a schema from the Details panel beside the editor:
the _Schema_ select lists every schema in the environment, and its first option
is the inherit one — "Inherited from folder: hero" for a document already
getting one that way, "Inherit from folder" for a document giving up its own,
and "None" where neither applies. The API reports which schema is in force but
not which ancestor supplied it, so the folder is never named. An `_index`
document has no select at all: `defaultSchema` is a key in its own JSON body,
and the editor says so in one line above the text. Nor does a `_schemas/`
document, which is the rule rather than something a rule describes.

The **JSON view** checks the draft against the schema as it is typed: each
problem is a marker on the text and a `path — message` row in the list under the
editor, and pressing a row puts the cursor on the field it is about. Those are
advisory — Save stays enabled, because the server is the one that decides — and
a refusal that comes back replaces what the browser thought, path by path. A
Form/JSON toggle sits above the editor of any json document with a schema, and
both views are views of one draft; the choice is remembered per document. The
Form tab is available for everything the builder can write — every field type of
the table under [Components](#components), embedded components and block lists
included — and unavailable for a schema outside that grammar, saying why in one
sentence: "Arrays of objects are not editable as a form yet.", "Block lists may
only list components; an inline object in `oneOf` is not editable as a form
yet.", "Components nested deeper than 5 levels are not editable as a form yet."
While the text is not JSON at all it says "Fix the JSON first." instead.

A **reference** property is a picker: a searchable list of the documents bound to
the schema the slot demands — or of every json document, where the schema asks
for `*` — shown by title over key, with a Clear beside it. The other direction
is the **Used by** panel, which lists every document pointing at the one being
edited and the slot each points from. While that list is not empty
the tree's rename and delete are taken away with the reason on the button — a
rename is a copy and a delete, and the API refuses both with a 409 rather than
leave a page pointing at nothing.

The **Media** page (`/p/<project>/media`) is a project's files — shared by every
environment, so the page ignores the environment switcher. Files are organized
into folders, whose whole structure sits in the left panel — the same place the
Content page puts its document tree — with the folder being viewed lifted as a
card and the content area holding only files. A breadcrumb above the grid shows the
current path as well, and each crumb navigates back up.
Files and folders already in the library are filed by dragging them onto a
folder in the panel or a crumb, and into any folder rather than only the one
being viewed, because the whole structure is on screen. Dragging works on the
Media page alone, not in the asset picker, and every drag gesture has a
keyboard equivalent. Uploading is deliberate: **Upload files** opens an empty
dialog and the files go in there, dropped onto it or chosen with its Add files
button. Nothing on the page itself
takes a dropped file. In the dialog you choose a destination folder from a tree
of the project's folders, set a Public/Private choice for the batch, and enter
alt text for each file. The same bytes uploaded twice are one file, and
the row says so. After the dialog closes, uploads proceed two at a time, each
with a progress bar and, if refused, the reason under it: a file over the
deployment's cap is refused before a byte is sent, in the same sentence the API
would use; a file the API will not take — an unrecognised type, an executable
renamed `.png`, an SVG with a script in it — is refused with the API's sentence
from `fields.file`; a full project is refused with the quota sentence. A row
whose bytes the project already holds with the _other_ visibility is not a
failure and is not retried: it stops with the API's sentence and three actions
— **Use existing public file** (which takes the file as it is and finishes the
row), **Review file visibility**, which opens that file's details on the Media
page, and **Cancel**. Inside the editor's picker, where a second dialog has
nowhere to go, Review is a link to the Media page in a new tab. A
project with no files yet still offers the upload controls, above an empty
grid. A folder's ⋯ menu in the panel offers **Rename**, **Move to…** — which
opens a tree picker that disables the folder itself, its descendants, and any
moves that would breach the depth cap — and **Delete**, which is refused if the
folder holds files or child folders, naming what is inside. **New folder** is a
quiet button under the folders it makes. Below 1024 px the panel folds behind
**Show Media** and opens as a sheet. A file tile opens
a sheet: the preview, the name, the description and the visibility (the three
things about a file that change), the size and dimensions, the URL with a copy of it
and of `{ "$asset": "<id>" }`, and **Used by** — every document in every
environment that embeds the file, each a link. The form says what it is editing: name,
description and visibility belong to the file and are shared by every use of
it, in every environment. Flipping a file from public to
private warns that a cached copy elsewhere may go on being readable for up to a
year, even though the origin stops answering at once. Saving a changed
visibility asks first, over the list of documents that use the file — the same
answer Used by reads — and says what the direction costs: what a private flip
cannot recall, and what a public one exposes. Delete is taken away
while Used by is not empty, with the reason on the button; the API's 409 is
what refuses, and the dashboard says it early. To see a file at full size,
press the expand button in a tile's corner (at the end of the name in the
list), or the preview at the top of its sheet: a dialog shows the picture, the
PDF, the player or the opening of a text file, with **Open in new tab** and
**Download**.

In the editor, a schema property marked `x-quillet.widget: "image"` or `"file"`
is drawn as a field holding the chosen file's thumbnail, name and size, with
Change and Clear. Under it are the things that belong to _this_ use rather than
to the file: **Use default description** (ticked, showing what that default is),
which unticked reveals a description for this use; a **Caption**; and
**Decorative image**, which suppresses the description here and says that other
uses of the file keep theirs. All three survive a Change, because swapping the
picture is not a change to what the page says about it. Choosing opens the
**asset picker**, a searchable listbox of
the project's files filtered by the property's `accept` (sent to the API as the
listing's own `mime` filter) and `maxBytes`, with an Upload button and a drop
target of its own. The JSON view's toolbar has "Insert file…", which opens the
same picker and writes the pointer at the cursor — on any json document except
a `_schemas/` one, where a `$asset` is not something the API will store.

The **Webhooks** page (`/p/<project>/settings/webhooks`) is owner-only and is
where a project says what to tell the outside world. Each row is one
subscription: its URL, the events it wants as chips, the environments it is
filtered to or "All", whether it is on, off or paused, and the last attempt as
"Delivered · 204 · 3 minutes ago". A webhook the delivery worker paused after
twenty consecutive failures carries the reason in full and a Resume beside it.
Creating one shows the secret exactly once, with the verification snippet the
API serves on the view — the same string its own test suite signs against — and
a Copy for each; rotating shows the next one the same way, after a confirmation
that says the old secret keeps working for twenty-four hours. "Send test event"
posts a `ping` while the request is open and answers with what the endpoint
said, in milliseconds. The webhook's name opens its **deliveries**: thirty days
of them, newest first, filtered by status, paged with Load more, each row
opening onto the payload, every attempt with its code and duration, and the
four kilobytes the endpoint replied with — shown as text, never rendered.
Redeliver sends the same payload again as a new row, because the one that
failed is the record of what happened.

**Project settings** (`/p/<project>/settings`) is where a project's locales are
chosen — from a list, not typed. The _Locales_ box searches the API's catalogue
(`GET /api/v1/locales`: every ISO 639-1 language with a written form, in each
region a site actually publishes for — `en-US`, `en-GB`, `pt-BR`, `uk-UA`) by
English name, native name or tag; each choice becomes a chip with its own
Remove, and _Default locale_ is picked among the chips. On the create form the
first locale picked becomes the default until somebody chooses otherwise. A tag
outside the catalogue is refused by the API under the field it was in, naming
the tags it means; a tag a project already had before the catalogue existed is
kept as long as nothing touches it. A locale that still has documents — in any
environment — cannot be removed: the API answers 409 `in_use` with "Remove the
12 documents in de-DE first." and the first of those documents, and the
dashboard puts that sentence under _Locales_. While the catalogue is still
loading the chips are drawn from the project's own tags and stay removable; if
it fails to load, the sentence and a **Try again** go under the field rather
than into a banner, because a list that did not arrive is not a save that
failed.

A project's **environments are chosen when it is created**, on the same form as
its locales and in the same shape: a list, and a select naming which of them is
the default. The Environments box takes a key at a time — there is no catalogue
to search, because an environment is a name somebody invents for a copy of
their own content — and checks it against the API's own grammar and reserved
list before it becomes a chip, so a typo is answered while the cursor is still
in the box. The form starts on `prod` alone, and the API names each environment
after its key, so nothing on this form asks anybody to type "Staging" under
`staging`. Removing the chip the default names moves the default to whatever is
left rather than leaving the form refusing itself.

**Environments** (`/p/<project>/settings/environments`) lists them, adds one,
and — for owners, and never for the default one — deletes one. Deleting is the whole
environment: every document and version in it, and every key bound to it,
which is revoked and stays in the key list reading "Environment deleted"
rather than the "Every environment" a key bound to none reads (the API sends
`env: null` with `envDeleted: true`, which is what tells the two apart). Before
asking, the dialog counts what goes ("Its 42 documents and 2 keys go with it.")
from `GET …/environments/{env}`, and holds the button until it can say so; a
count that failed is retried inside the dialog, which is where the only news
about it can be read. If the environment being deleted is the one the switcher
shows, the dashboard moves to the project's default environment, which is
`prod` for every project created without environments of its own.

**Previewing a draft on your own site.** Set **Website preview URL** on an
environment — Settings › Environments › **Edit** — to the address on your site
that turns a preview token into a page, such as
`https://www.example.com/api/preview`. Then **Preview** → **On website**, in
the editor's page bar, opens a new tab on that address with a fifteen-minute
token for the document and locale you are looking at. Without a URL the item is
unavailable and the menu says why under it. The same menu's other item,
**Content preview**, opens the built-in pane beside the editor: it draws the
body from its schema, in the dashboard, with no site involved — the two are
different things and are named differently for that reason.

Four things the v1 follow-ups changed are visible on these screens:

- **The caller's role comes from the project.** `ProjectView.role` says what
  the signed-in person may do, so a settings screen answers a non-owner before
  it asks for anything: **Keys** is absent from the Settings panel for anybody
  but an owner and says "You can't manage API keys" when reached by address,
  **Members** says "You can't see the member list" to a viewer, and the project
  form says "Only an owner can change this". A write is still the API's to
  refuse — a viewer who edits a document and saves is told "Could not save this
  document — This needs the editor role." above the editor, not in the Details
  column.
- **Every save carries `If-Match`.** The editor sends the hash of the version it
  loaded, then of each version it saved, so a document changed elsewhere is
  refused with a 409 rather than overwritten. The screen says "This document
  moved on" with **Reload** in the box; with anything unsaved the reload asks
  "Discard your changes?" first, and afterwards offers the discarded text back
  ("Your previous edits were discarded." — **Restore them**). A restore from
  History sends no `If-Match`, on purpose: it is writing old bytes over new ones.
  Beside Reload the box offers **Compare and resolve**, which is the way out
  that keeps both sides: it reads the latest saved version and shows "Their
  changes" and "Your changes" as two line-by-line lists, each measured against
  the version this editor loaded, over a **Result** you can edit in the
  document's own editor. The result starts as yours; **Reset to yours** and
  **Reset to latest** ask "Discard your result?" once it is neither. **Save
  resolved version** is an ordinary conditional save made against the version
  the panel is showing — so somebody saving a third time is refused in turn
  ("This document moved on again…" — **Refresh comparison**) with the result
  untouched, a body the schema refuses comes back marked in the result editor,
  and a latest version nobody may read says so with **Retry** rather than
  replacing anything. The token covers the **content and nothing else**: a
  title, order, tags, searchability or schema binding changed by somebody else
  is neither detected nor refused by `If-Match`, so the panel shows both sides
  of every metadata field the two disagree about and takes an answer per field
  rather than claiming a protection the hash does not provide — and the Details
  form beside it is unavailable while the panel is open, so there is no second
  place to type a title that would not be sent. The comparison is state in the
  open editor, which the route mounts per environment, document and locale and
  never writes to the browser — so switching environment, document or locale
  closes it, and so does the end of the session.
- **A translation is checked on what a reader would get.** A non-default locale
  is validated against its fields merged over the default locale's draft — in
  the browser as it is typed and by the API on save — so a translation started
  as `{}` under a schema with required fields is accepted, and a field the
  default locale is missing is reported under its own path as "Inherited from
  en-US: Missing `summary`." from both ends.
- **Version history pages.** `GET …/versions/{key}` answers fifty at a time and
  without bodies; the History sheet drains every page, and only the version
  viewer asks for bodies.

Smaller ones, in the same release: a `?locale=` the project does not have is a
state ("This project has no fr-FR locale.") rather than an empty switcher; a JSON
parse error is said in plain words ("Line 2, column 11: a colon was expected
after the property name.") with a marker in the text; an untranslated Markdown
or text document carries the **Inherited from en-US** badge over its read-only
body; each document row in the tree has a menu (⋮, or Shift+F10) offering
**Rename (F2)** and **Delete (Del)**, and the open document's row is marked as
the current page; the first Tab on any project page is **Skip to content**, and
following a section link moves focus to what arrived.

**Finding what is left to do.** The content index has a **View** beside the
search box: _All content_, and four views of unfinished work — _Unpublished
changes_, _Missing translations_, _Partial translations_, _Needs review_. All
content is the list it has always been, narrowed in the browser. The other four
are answered by the API over the whole environment rather than over the rows a
page happens to hold, so what they say is true of the environment and not of the
screen: they carry **Locale** and **Content type** filters of their own (the
content type is the component a key is bound to), they page with **Show more**
rather than draining, and every one of them is a link somebody can send — the
view and both filters live in the address. Each row is one _locale of a key_,
with completeness, review and publication as separate badges, because a
translated entry can need review and still hold unpublished edits; a missing
locale's row opens the screen that offers to start it. Everything here is
**measured on drafts**, and every screen that shows it says so.

The editor's **Translations** panel says the same thing for the document in
front of you: a _Needs review_ or _Reviewed_ badge beside each locale's
completeness, and for the locale on screen the sentence that says why — "Needs
review: the source changed since this translation was reviewed (reviewed against
v1; the source is v2 now)." — with **Open the source** in a new tab and **Mark
reviewed**. Mark reviewed records the two version numbers actually on screen;
it asks you to save first, and if the source moved while you were reading it the
review is refused and the banner offers a **Refresh** rather than recording a
review of something nobody read. Opening an entry from a view and coming back
puts you where you were: **Back to list** above the editor restores the view and
its filters, remembered per project and environment for the life of the tab.

**What the dashboard looks like.** The mark is a Q whose tail is a quill nib,
white on a violet-to-cyan tile, and it is one shape rather than a folder of
them: `apps/dashboard/src/components/brand/mark.ts` holds the geometry and the
two colours, and `logo.tsx` draws it on screen from the palette's `--brand`
tokens, which carry that same pair. It starts every header, inside a project
and outside one, and sits over both auth forms and on the chrome-less status
pages — the only screens in the dashboard with nothing else on them to say what
failed to open.

The files a browser asks for are committed, and there is nothing to run to get
them: `apps/dashboard/public/` holds `favicon.svg`, a three-size `favicon.ico`,
a full-bleed `apple-touch-icon.png` and the two PNGs `site.webmanifest` names,
and Vite copies the folder to the root of `dist` on every build. It also holds
a `robots.txt` that disallows everything, because the dashboard is behind a
session and a crawler following a project link would only ever collect sign-in
pages — and a real file there is what stops the SPA fallback answering that
address with HTML.

`npm run icons -w apps/dashboard` is how those five images are _redrawn_, from
the same constants the screen uses, so the tab and the header cannot drift. It
is the one thing to remember after changing the mark, and deliberately not a
build step: it rasterises five files that change about as often as the company
name, and paying for that on every `npm run build` would put a rasteriser on
the deploy path to no end. Forgetting it is caught rather than shipped —
`test/brand.test.tsx` fails when the path the component draws is not the path
in the committed `favicon.svg`.

The palette's dark half — every token, every `dark:` variant — is now reachable:
every header, inside a project and outside one, carries a **Theme** menu offering
Light, Dark and System, System being the default and a live subscription to
`prefers-color-scheme` rather than a reading taken once. The choice is kept in
`localStorage` under `quillet.theme`, `system` being stored as the absence of a
value, and `index.html` reads it in a script before the bundle so a dark theme
never starts with a white flash. Both themes are axe-clean on every screen, and
`a11y.spec.ts` now audits every one of them twice to keep it that way.

The editors are the one place a palette is not enough. CodeMirror paints its own
surface, and left alone `@uiw/react-codemirror` installs a light one and gives a
brace, a bracket, a comma and a colon no colour at all — so they take the
_page's_ text colour, which in the dark theme is white on the editor's white.
`src/components/editor/code-theme.ts` supplies both halves instead, out of the
same tokens as everything else: the surface is `--background`, structural
punctuation keeps `--foreground` because the shape of a document should be the
most legible thing in it, and every token that has a tag has a `--code-*`
colour, measured at 5.5:1 or better against the surface in both themes. The
three surfaces that mount CodeMirror — the JSON view, the Markdown source and a
code field — pass `theme="none"` and this instead.

A Markdown document is edited as what it means rather than as what it says. The
Visual editor keeps a ProseMirror document in memory and serialises it into the
Markdown string on every keystroke, so what is stored is plain GitHub-Flavored
Markdown — the bytes the CLI pulls and pushes, and the bytes the SDK renders —
and never a second format. Source is one tab away and is the same CodeMirror
view it always was. A document that uses Markdown the visual editor cannot
represent — raw HTML, footnotes, math — opens in Source with a sentence saying
so, and loses nothing: it is never parsed, never rewritten and never reported as
changed. An image inserted from the media library is written as the asset's
delivery _path_ — `/d/v1/<project>/assets/<id>`, with no host in front of it, so
a body keeps its pictures when the CMS moves or a backup is restored somewhere
else; a site resolves it against wherever it reaches the CMS, which is what the
SDK already does for everything else. The API records it as a reference either
way, so deleting a file a Markdown document uses is refused and "Used by" names
the document. Private files cannot be used: their URLs are signed and expire.

And the browser tab is named after the page rather than after the product:
"landing/hero · Handbook · Quillet" for an open document, "Projects · Quillet"
for the list, the product alone for a route that never became a page.

## Components

A **component** is a reusable shape of content — a hero, a call to action, a page
made of sections. It is the same thing the previous section calls a schema: the
dashboard says component, and the API, the files and the code keep saying schema,
because that is what the thing is underneath.

Four things the API does for a component that it does not do for a bare schema.

**1. A component says how it is presented.** The root carries a `title` (1–80
characters), an optional `description` — which becomes the doc comment in the
generated types — a `preview` field naming the text field that labels an
instance, an explicit field `order`, and `singleton` where there is only ever
one instance:

```bash
curl -s -X PUT "$E/documents/_schemas/hero?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Hero","content":{"type":"object","title":"Hero",
       "description":"The block at the top of a landing page.",
       "required":["headline"],"additionalProperties":false,"properties":{
         "headline":{"type":"string"},
         "prose":{"type":"string","x-quillet":{"widget":"richtext"}},
         "cta":{"$ref":"cta"}},
       "x-quillet":{"preview":"headline","order":["headline","prose","cta"]}}}'
```

The order is content rather than key position on purpose: `contentHash`
canonicalises objects by sorted key, so a save that only reordered fields would
hash equal to the head and be dropped as a no-op — and `sync/diff` would report
a repository that reordered two fields as unchanged.

**2. Components compose.** A property that is a bare `$ref` embeds another
component's structure inline; an array whose `items` is a `oneOf` of bare
`$ref`s is a **block list**, and each item says which component it is with the
reserved `_component` property. The API adds `_component` to every compiled
schema as a `const` of its own name, so the `oneOf` is decidable and the
generated types have a discriminant:

```json
"sections": [ { "_component": "hero", "headline": "…" }, { "_component": "cta", "label": "…" } ]
```

A block list that names **several** components requires the marker on every
block: which component a block is decides whose rules it is under — whether a
field is prose to sanitise or source to leave alone — and every way of guessing
is wrong for somebody's body. A block that names none is refused with _"Say
which component this block is."_ One consequence worth knowing before it
happens: growing a list from one allowed component to two makes the blocks
already stored under it unsavable until each one carries `_component`. Adding
the property to them is the whole migration, and until it is done the API
refuses the save loudly rather than sorting the blocks by guesswork.

Embedding is bounded at five levels along `$ref` edges and a component may not
contain itself; both are refused on save, in both directions, with the edge
named:

```bash
# {"error":"validation_failed","message":"Could not save the document.",
#  "fields":{"content.properties.s.$ref":"`page` would contain itself through `section`."}}
```

A **group** — an inline object with fields of its own — is not a component: it
is one level of nesting inside this schema, it has no `_component`, and a body
that puts one there is refused with _"`_component` names a component; this
field is a group."_ That is how a reader tells the two apart, since both are
objects in the body.

**3. Some fields are not translated, and some are cleaned up.** A field marked
`x-quillet: { "translatable": false }` is shared: it exists in the default
locale only, a body for another locale that holds one is refused, and every
merge takes the default locale's value there — without listing it as a fallback,
because it is not untranslated, it is shared. A `richtext` field is sanitised on
save against a fixed allow-list, so what is stored, served and shown back is the
same string:

```bash
curl -s -X PUT "$E/documents/landing/spring?locale=en-US" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"headline":"Spring","prose":"<p onclick=\"steal()\">Hi<script>steal()</script></p>"}}'
# {"key":"landing/spring", ... ,"content":{"headline":"Spring","prose":"<p>Hi</p>"},
#  "preview":"Spring", ... }
```

**4. A component knows what uses it.** `GET …/schemas` reports each one's title,
field count, what it embeds, whether it is a singleton, both version numbers and
how many documents it is in force for; deleting one is refused while anything is
bound to it:

```bash
curl -s -i -X DELETE "$E/documents/_schemas/hero?locale=en-US" -u "$CLI"
# HTTP/1.1 409 Conflict
#
# {"error":"in_use","message":"This component is in use.",
#  "usedBy":[{"key":"landing/spring","locale":"en-US"}]}
```

Deleting the _folder_ that binds them is refused the same way — `DELETE
…/documents/landing/_index` answers 409 `This folder binds documents to a
component.` with the same `usedBy` — and so is **saving** that `_index` without
its `defaultSchema`, which takes the same binding away from the other side and
is asked of the same reader. Naming a different component instead is fine: the
documents move to it. No operation may leave a document whose
stored body was written under a binding without that binding: a bound body is
sanitised on the way in and again at publish, and an unbound one is stored and
served exactly as it was sent. Delete the documents, or bind them directly, and
the `_index` goes.

**That costs a round trip, and the README would rather say so than have it found
out.** A `sync/bulk` batch applies its writes before its deletions, so emptying
an `_index` and deleting the documents it binds cannot be one push: the write
that empties it is measured while those documents are still there, and is
refused. It is two requests, in that order — delete the documents, then the
`_index` — exactly as it is two steps by hand.

Every one of those bindings is read from the row at the project's **default
locale** — a key's from its default-locale row, a folder's from the
default-locale `_index`, a component from `_schemas/<name>`, which exists only
in the default locale. So moving the default locale would move all of them at
once, and `PATCH /api/v1/projects/{slug}` refuses it with 409 `in_use` while any
binding would change, naming the rows it is read from:

```bash
# A project is changed by its owner, so this one is the session cookie rather
# than a key: an API key never has the owner role.
curl -s -X PATCH "$API/projects/handbook" -b cookies.txt \
  -H 'Content-Type: application/json' -d '{"defaultLocale":"de-DE"}'
# {"error":"in_use",
#  "message":"Changing the default locale to de-DE would move what 5 documents are bound to: a component, a folder default and a key binding are all read from the row at the default locale. Nothing was changed.",
#  "usedBy":[{"env":"prod","key":"_schemas/cta"},{"env":"prod","key":"_schemas/hero"},
#            {"env":"prod","key":"_schemas/page"},{"env":"prod","key":"landing/_index"},
#            {"env":"prod","key":"pages/_index"}]}
```

A project with no components and no folder defaults moves its default locale
freely. One that has them cannot: a schema exists only in the default locale and
so cannot be prepared at the new one, which makes the move a migration rather
than a form field. Each document also records the component its stored body was
written under, so content that already exists stays bound even if a row it
inherited from ever moves anyway.

**The third cost, and it surprises people:** a binding is a property of a key,
read from that key's default-locale row _whether or not that row has been
deleted_. So a translation outlives the deletion of the `en-US` row it inherited
from, still bound to the component, and the component cannot be deleted while it
is there — `DELETE …/documents/_schemas/note` answers 409 `in_use` naming a
`de-DE` row whose `en-US` half is gone. Deleting the remaining translations is
what frees it. The alternative was to unbind those rows, and an unbound row is
one ordinary save from storing and delivering a `<script>` that was sanitised
the moment before.

A **singleton** lives at the reserved key `_singletons/<name>`, is bound to its
component by that key alone, and — unlike `_schemas/` — is served and listed by
delivery, which is how a site reads its settings:

```bash
curl -s "http://localhost:3000/d/v1/handbook/prod/content/_singletons/settings" -u "$DELIVERY"
# {"key":"_singletons/settings","locale":"en-US","type":"json","content":{"title":"Acme"}, ... }
```

### The builder

Nobody writes the JSON above by hand. The **Components** tab opens the library
(`/p/<project>/components?env=`), and **New** → **Component** opens the builder
itself at `/p/<project>/components/new` with nothing in it — the
**Name** box enabled and focused, "Lowercase letters, digits and dashes; this
becomes the type name." under it. Nothing is written until **Save**, which is
the point of a route rather than a dialog: the whole shape is built first and
then decided on. That save creates version 1 at
`/p/<project>/components/<name>` and takes you there. It is a form throughout:
the component's own settings, then a list of fields, then **Add field**. A name this environment already holds is
refused under the box — "A component with this name already exists in this
environment." — and **Save** is unavailable while it is, because `PUT` is an
upsert: a save that went through would replace that component rather than make
this one. The page bar is the document editor's — the breadcrumb, a **Draft**, **Published** or **Changed since
published** pill with the version in its tooltip, then **Versions** in place of
History, the ⋮ **Publishing actions** menu once there is something published,
**Save** and **Publish**. On New component there is nothing to publish yet, so
there is no pill and **Save** is the one primary button.

The settings are **Name** (fixed once the component exists: "A component keeps
the name it was created with." — a rename is a different operation, because
every instance, every embedding component and the generated types say it),
**Title**, **Description** (which becomes the doc comment in the generated
types), **Preview field** — "Which field labels an instance in listings and
pickers.", a select over the component's own text fields with "None" first — and
**Singleton**, whose consequence is written under it: "One instance, at
`_singletons/<name>`. The library opens it instead of creating instances."

A field's row collapses to its label, its type and its **Required** and **Not
translated** badges, with **Edit** and **Remove**; expanded it holds **Name**
("Letters, numbers and underscores; this is the key in the stored body."),
**Label**, **Help**, **Type**, **Required** ("A body without this field is
refused."), **Translatable** ("Off keeps one value across every locale.") and
whatever the type itself needs. Rows are dragged with a pointer or moved from
the keyboard — the handle says "Alt+Up and Alt+Down move this field; drag it
with a pointer.", and each move is announced. Removing a field that instances
have says how many before it does it: the builder changes what a save will
accept, never what is already stored.

A field is one of twenty-two types, in five groups:

| Group     | Types                                                             |
| --------- | ----------------------------------------------------------------- |
| Text      | Text, Long text, Markdown, Rich text, Code                        |
| Values    | Number, Integer, Boolean, Select, Date, Date and time, URL, Email |
| Media     | Image, Video, File                                                |
| Links     | Link, Reference                                                   |
| Structure | List, Group, Component, Block list                                |

Five of them are worth saying in words. **Code** carries a language, from a
fixed list. **Image**, **Video** and **File** hold a file from the project's
media library: their settings are **Accept** — "The types an upload may have.
Any type the project allows, where this is empty." — and **Largest file (MB)**,
and the instance stores `{"$asset": "<id>"}`. **Link** holds either a web
address or the key of a json document in this environment, and the instance's
form offers exactly that choice: **A web address** or **A document in this
project**. **Reference** points at another document, which delivery inlines; its
**Target** select offers "Any component" first and this component among the
rest, because a pointer may point at its own kind. **Component** embeds another
component's fields inline, and **Block list** is a list whose items may each be
one of several components — "Up to 20. A block is one of these, and says which
in `_component`." — which is how a page is made of sections. Both leave this
component out of their own target lists, and in an environment that holds
nothing else the select says "This environment has no other component to allow
yet." Inside a block list the Translatable checkbox is inert and says so:
"Inside a block list, blocks are translated whole."

The **JSON** tab beside **Builder** is the same draft as the wire format —
"This is the component's JSON Schema, which is what the API stores and the CLI
pulls. Checked against the specification as you type; the server has the final
word." Anything the builder can write round-trips between the two without loss.
A component carrying a keyword the builder has no control for opens in the JSON
tab with the **Builder** tab unavailable and a sentence naming the keyword and
the field — "This component uses `examples` on `label`, which the builder has no
control for. Edit it as JSON." — and while the text is not JSON at all it says
"Fix the JSON first." The builder never rewrites a component it could not open.

### The library

The **Components** page (`/p/<project>/components`, and `/p/<project>/schemas`
redirects to it keeping `?env=`) is the `_schemas/` folder as a table:
"Reusable shapes of content. An instance is a document made from one; a page
component makes pages." Each row is a component's title over its name in mono —
`name · makes pages` for a page component; then how many fields it declares;
what uses it, counting the documents bound to it directly and through a folder
alike, in every locale — "2 instances", pages for a page component, or "Not used
yet"; and where it stands, as the content index says it: "Published", "Changed"
once the draft has moved on past the published version, or "Draft" while
nothing is published. The count is a link to the component's **Instances** tab:
"Every document this component is in force for, and whether it still matches.",
one row per document and locale, each labelled by its preview field (and by its
key where the row has no preview value of its own, which is what a body written
before the component existed has), badged **Valid** or with a count of
problems, and each a link into the editor. A **Draft / Published** toggle says
which bodies are being measured.

Each row's ⋮ holds **Open**, **New instance**, **Duplicate**, **Versions** and
**Delete**. **New instance** asks for a **Folder** and a **Key** — "A document
with Page's fields, which the editor opens as a form." — and seeds the body from
the component, every required field at its default or the emptiest value of its
type, so the first save is not a refusal; the folder list is made of the folders
the environment's documents make, so a folder holding nothing but its `_index`
is not yet one of them. A **singleton**'s row offers **Open instance** instead,
its Used by column reads "Singleton · not created yet" until there is one, and
its instance is `_singletons/<name>` — whose editor says, where the Schema
select would be, "This is the one instance of the Site settings component."

**Versions** opens **Versions of Hero** over the component's own history: a
**From / To** pair for any two versions and a **What changed in v2** disclosure
on every row, both drawing the same sentences —

```
Settings: title "" → "Hero" · preview none → title
Added title (Text)
Added cta (Text)
Added blurb (Rich text)
Added image (Image)
Added sku (Text)
```

— with **Show JSON** beside them for the two bodies side by side, and **Restore
as new draft** at the foot. **Delete** is unavailable while anything uses the
component, with the reason on the item ("Used by 2 instances"); the API's 409 is
the rule, and the dashboard says it early. **Download types** in the page header
hands over the generated `.d.ts`, published or draft.

### What the generated types look like

`GET …/types` — and **Download types** — write one interface per component, the
component's `description` as its doc comment, and the declarations a body needs.
For the `cta`, `hero` and `page` of the walkthrough above:

```ts
export type Ref<T> = { $ref: string } | T

export type Link =
  { label?: string; href: string; ref?: never } | { label?: string; ref: string; href?: never }

export type Asset =
  { $asset: string; alt?: string; caption?: string; decorative?: boolean } | ResolvedAsset

export interface Cta {
  _component?: 'cta'
  label: string
  link: Link
}
export interface Hero {
  _component?: 'hero'
  title: string
  cta?: string
  blurb?: string
  image?: Asset
  sku?: string
}
export interface Page {
  _component?: 'page'
  title: string
  hero?: Ref<Hero>
  sections?: ((Hero & { _component: 'hero' }) | (Cta & { _component: 'cta' }))[]
}
```

`ResolvedAsset` is declared above them, with the fields file delivery inlines.
An embedded component is the named type; a block list is one intersection per
member, which is what makes `switch (section._component)` exhaustive in both
directions; `Link` and `Asset` are emitted only where a component uses them.
`minItems` and `maxItems` are deliberately left out of the types: the tool turns
a bounded array into one tuple alternative per legal length, so a list of at
most twenty would be twenty-one tuples and a site that appended a block would
stop compiling. A length is a rule the API keeps on save.

### The files a repository holds

**The CLI is not in this repository** (`apps/api` and `apps/dashboard` are);
what follows is the layout it is specified to read and write, and which the API
is already able to serve — every route named here exists and is exercised by the
suites. `quillet.config.ts` says `schemas: true`, which is sugar for one sync
scope entry — `{ prefix: '_schemas/', locales: [defaultLocale] }` — whose files
live under `quillet/schemas/` and carry no locale suffix, because a schema
exists only in the default locale:

```
quillet.config.ts                 sync: [...], schemas: true
quillet.lock                      unchanged; _schemas/<name> entries are ordinary entries
content/                          documents, including content/_singletons/settings.en-US.json
quillet/
  schemas/
    page.json                     the exact body of _schemas/page
    hero.json
    cta.json
  types.d.ts                      GET …/types (published); ?draft=1 for the draft
```

Each file is the body alone. Pushing one is the same `sync/bulk` as everything
else — meta-validated per entry, refused at `documents.N.content.<path>` — so a
team may write `quillet/schemas/page.json` by hand, push it, and see it in the
builder, or build it, pull it and commit it — the route the push goes through is
the one `sync/bulk` has always been. `quillet/types.d.ts` is generated output,
meant to be written on every pull and never pushed; a `default` is in the schema
file, which is the one place defaults live — the API validates them and applies
them nowhere, and delivery serves a body exactly as stored.

## Files and images

An **asset** is a file in a project: bytes that never change, served by
default from a public, keyless URL built on the asset's id — an asset marked
`private` instead is served only against a signed, expiring token; see step 9
below. Uploading the same bytes twice
gives back the same asset rather than a second copy; a raster image can be asked
for scaled and re-encoded through the same URL; and what an asset is _called_ is
editable metadata that never moves the bytes or the URL.

This section continues the transcript above, in the same `handbook` project and
with the same `$CLI` key. Management lives under `$API`, which is the same base
the sections above use:

```bash
API=http://localhost:3000/api/v1
```

**1. Upload a file.** One `multipart/form-data` part called `file`, and an
optional `alt`. The answer is an `AssetView`:

```bash
curl -s -F file=@hero.png -F alt='A workbench under morning light' \
  "$API/projects/handbook/assets" -u "$CLI"
# HTTP/1.1 201 Created
#
# {"id":"dtvjcecnm6oavf6hxet3z5klky",
#  "url":"http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky",
#  "name":"hero.png","mime":"image/png","size":45571,"width":2400,"height":1350,
#  "alt":"A workbench under morning light",
#  "variants":{"widths":[320,640,960,1280,1920],"formats":["webp","avif","jpeg","png"]},
#  "sha256":"cb3abbb6b000b25414bb619e6ccac401a02b3a1bdcd3e29a65a61103346e9c4a",
#  "animated":false,"createdBy":"key:qk_q8yvIwdnenT8dzVL","createdAt":"...","updatedAt":"..."}
```

`mime` is what the bytes **sniffed** as, never what the client declared or what
the extension said: a file the sniffer does not recognise, or that sniffs as
something outside `ASSET_MIME_ALLOWLIST`, is a 422 under the `file` field. An
SVG is read as well as sniffed, and one carrying script, an event handler or an
external reference is refused the same way:

```bash
curl -s -F file=@unknown.bin "$API/projects/handbook/assets" -u "$CLI"
# {"error":"validation_failed","message":"Could not upload the file.",
#  "fields":{"file":"This file type is not recognised."}}

curl -s -F file=@scripted.svg "$API/projects/handbook/assets" -u "$CLI"
# {"error":"validation_failed","message":"Could not upload the file.",
#  "fields":{"file":"This SVG contains scripts, event handlers or external references; remove them first."}}
```

`variants.widths` is the configured `ASSET_IMAGE_WIDTHS` filtered to the widths
that are not larger than the image itself — 2560 is absent above because the
image is 2400 wide — so a consumer can build a `srcset` from the view alone and
never ask for an upscale. It is `null` for an SVG, an animated GIF and anything
that is not a raster image.

**2. Upload it again.** Assets are deduplicated on the sha256 of the bytes
within a project. The second upload is a **200**, not a 201, and hands back the
asset that already exists — same id, same URL, and the name and alt it already
had:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -F file=@hero.png \
  "$API/projects/handbook/assets" -u "$CLI"
# 200
```

Unless the upload named the other `visibility`: then it is a **409**
`visibility_mismatch`, with `requestedVisibility` and the existing `asset` on
the body and nothing stored — not even a change to that asset. Leave the part
off to take the file as it is, whatever its visibility; an upload that never
mentioned it expressed no preference, so a script that pushes the same files
every deploy does not start failing because somebody made one private.

```bash
curl -s -F file=@hero.png -F visibility=private \
  "$API/projects/handbook/assets" -u "$CLI"
# {"error":"visibility_mismatch",
#  "message":"This file already exists as Public. You requested Private.",
#  "requestedVisibility":"private",
#  "asset":{"id":"dtvjcecnm6oavf6hxet3z5klky","name":"hero.png","visibility":"public", ... }}
```

**3. The bytes.** The delivery URL takes no key and no environment: an `<img>`
sends neither.

```bash
curl -I "http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky"
# HTTP/1.1 200 OK
# ETag: "cb3abbb6b000b25414bb619e6ccac401a02b3a1bdcd3e29a65a61103346e9c4a"
# Cache-Control: public, max-age=31536000, immutable
# X-Content-Type-Options: nosniff
# Content-Type: image/png
# Content-Disposition: inline; filename="hero.png"; filename*=UTF-8''hero.png
# Accept-Ranges: bytes
# Content-Length: 45571
# Access-Control-Allow-Origin: *
# Access-Control-Expose-Headers: ETag,Cache-Control,X-Request-Id,Accept-Ranges,Content-Range,Content-Disposition
```

The `ETag` is the sha256 of the bytes, and a year of `immutable` is safe because
the bytes at an asset URL are the bytes: editing an asset never changes them.
`If-None-Match` answers 304, a single `Range` answers 206 on an original, and a
range past the end is a 416 carrying none of the headers above. The filename in
`Content-Disposition` is the one the upload arrived under — not the editable
`name`, which cannot move inside an immutable year. An SVG is served
`image/svg+xml; charset=utf-8` under `Content-Security-Policy: default-src
'none'; style-src 'unsafe-inline'; sandbox`, so even one that slipped past the
scanner can neither run script nor fetch anything.

**4. A scaled, re-encoded copy.** `?w=` and `?f=` on the same URL. The variant
is made once, stored, and served from the store afterwards; its `ETag` is the
original's plus the variant, so a cache can tell the two apart.

```bash
curl -I "http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky?w=640&f=webp"
# ETag: "cb3abbb6b000b25414bb619e6ccac401a02b3a1bdcd3e29a65a61103346e9c4a-w640-webp"
# Content-Type: image/webp
# Content-Disposition: inline; filename="hero.webp"; filename*=UTF-8''hero.webp
# Content-Length: 500

curl -I "http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky?w=2560"
# ETag: "cb3abbb6b000b25414bb619e6ccac401a02b3a1bdcd3e29a65a61103346e9c4a-w2400-png"
# Content-Type: image/png
# Content-Length: 45571
```

A variant is **never** an upscale: `?w=2560` on a 2400-pixel image is the
2400-pixel variant, which is why the two URLs are one cache entry rather than
two holding identical bytes. A width or a format outside the allow-list is a
422 under its own field with `Cache-Control: no-store` — never the original
served under the original's tag, which would put a full-size image behind a URL
that asked for a small one for a year:

```bash
curl -s "http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky?w=999"
# HTTP/1.1 422 Unprocessable Entity
# Cache-Control: no-store
#
# {"error":"validation_failed","message":"Could not read the content.",
#  "fields":{"w":"Use one of: 320, 640, 960, 1280, 1920, 2560."}}
```

`?w=` and `?f=` are ignored — the original is served — on an SVG, an animated
GIF and anything that is not a raster image. `HEAD` answers everything `GET`
does without reading the bytes, and on a variant some replica has already made
it reads nothing either.

**5. Rename it, describe it.** `name`, `alt`, `visibility` and `folderId` are
editable; the bytes and the `ETag` are not. The URL is stable for a `public`
file, but a `private` one is re-signed on every read (see below), so it is not
something a caller should compare or cache.

```bash
curl -s -X PATCH "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky" -u "$CLI" \
  -H 'Content-Type: application/json' -d '{"alt":"A workbench at first light"}'
# {"id":"dtvjcecnm6oavf6hxet3z5klky","name":"hero.png","alt":"A workbench at first light",
#  "url":"http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky", ... }

curl -I "http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky"
# ETag: "cb3abbb6b000b25414bb619e6ccac401a02b3a1bdcd3e29a65a61103346e9c4a"   unchanged
# Content-Disposition: inline; filename="hero.png"; filename*=UTF-8''hero.png   the upload's name
```

**6. List, and what the project is using.** The listing pages by cursor and
carries the project's usage against its quota:

```bash
curl -s "$API/projects/handbook/assets" -u "$CLI"
# {"items":[{"id":"dtvjcecnm6oavf6hxet3z5klky","name":"hero.png","mime":"image/png","size":45571, ... }],
#  "nextCursor":null,
#  "usage":{"bytes":45571,"quotaBytes":5368709120}}
```

The upload cap travels on the project itself, so a dashboard can refuse a file
before sending it: `GET $API/projects/handbook` carries
`"limits":{"assetMaxBytes":26214400}`. An upload over it is a 413 —
`{"error":"payload_too_large","message":"Files may be at most 25 MB."}` — and
one that would put the project over its quota is a 409.

**7. See where it is used, then delete it.** `…/references` answers where an
asset is used, and a delete of one that _is_ used is refused with 409 `in_use`
rather than leaving a page pointing at nothing — the same bargain documents
already make with `$ref`. Both read the list of assets each document records,
which the document write path fills on every save:

```bash
curl -s "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky/references" -u "$CLI"
# {"usedBy":[]}

curl -s -X PUT "$API/projects/handbook/envs/prod/documents/pages/home?locale=en-US" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"hero":{"$asset":"dtvjcecnm6oavf6hxet3z5klky"}}}' >/dev/null

curl -s "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky/references" -u "$CLI"
# {"usedBy":[{"env":"prod","key":"pages/home","locale":"en-US","path":"hero"}]}

curl -s -X DELETE "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky" -u "$CLI"
# {"error":"in_use","message":"This file is used by documents; remove it from them first.",
#  "usedBy":[{"env":"prod","key":"pages/home","locale":"en-US"}]}
```

Take the pointer off the page and the delete goes through. It removes the row,
the original and every variant made from it, and gives the bytes back to the
project's usage:

```bash
curl -s -X PUT "$API/projects/handbook/envs/prod/documents/pages/home?locale=en-US" -u "$CLI" \
  -H 'Content-Type: application/json' -d '{"type":"json","content":{}}' >/dev/null

curl -s -o /dev/null -w '%{http_code}\n' -X DELETE \
  "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky" -u "$CLI"
# 204

curl -s -o /dev/null -w '%{http_code}\n' \
  "$API/projects/handbook/assets/dtvjcecnm6oavf6hxet3z5klky/references" -u "$CLI"
# 404   that id names nothing now
```

Both questions are asked of the **project**, not of one environment: an asset is
project-scoped and the documents that point at it are not, so a pointer in
`staging` keeps the file alive for `prod` and the `env` of each referrer is
named in the answer. An id outside the grammar is refused wherever it appears —
422 `content.<path>`: "Not an asset id." — and a schema document may hold none
at all: "A schema cannot hold an asset."

Where the schema **marks** the slot, the save checks what it points at, one
sentence per way it can be wrong:

```bash
curl -s -X PUT "$API/projects/handbook/envs/prod/documents/pages/home?locale=en-US" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"type":"json","schema":"page","content":{"hero":{"$asset":"<the pdf>"}}}'
# {"error":"validation_failed","message":"This document could not be saved.",
#  "fields":{"content.hero":"\"handbook.pdf\" is not an image."}}
```

`No asset "…".` for one this project does not hold, `is not an image` / `is not a
video` for the family a widget insists on, `is not one of: image/png,
image/svg+xml.` for an `accept`, and `is 30 MB; this field allows at most 10 MB.`
for a `maxBytes`. A pointer in a slot the schema never marked — or in a document
with no schema — is extracted and guarded but not checked, the same permissive
rule an unmarked `$ref` gets.

A pointer may also say what _this_ use of the file is:

```json
{ "$asset": "<id>", "alt": "A tree in spring", "caption": "Spring", "decorative": false }
```

- `alt` absent inherits the file's own description; `alt: ""` is an explicit
  empty for this use, and is kept as one (never re-read through a truthiness
  test). `caption` has nothing to inherit — absent is `null` in delivery.
- `decorative: true` makes the effective description empty whatever `alt`
  holds, and `alt` is kept in the body so turning it off restores it. It
  changes nothing for any other use of the same file.
- Any **other** key means the object is not a pointer at all: it is ordinary
  content that happens to mention a file, it is not extracted, and it does not
  keep the file from being deleted. The three keys are refused at their own
  path when they hold the wrong kind of value — 422
  `content.hero.alt`: "Enter a description of up to 500 characters."

Locale resolution happens first, because a pointer is ordinary body data: a
translation's `{ "$asset", "alt" }` inherits the default locale's `caption`, and
only then does the file's own description fill a still-absent `alt`.

**8. See it on a page.** Publish a document that points at it, then read that
document through the public delivery API: where the pointer stood, the asset
itself.

```bash
curl -s -X POST "$API/projects/handbook/envs/prod/publish" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"pages/home","locale":"en-US"}]}' >/dev/null

curl -s "http://localhost:3000/d/v1/handbook/prod/content/pages/home" -u "$DELIVERY"
# {"key":"pages/home","locale":"en-US","type":"json",
#  "content":{"hero":{"id":"dtvjcecnm6oavf6hxet3z5klky",
#                     "url":"http://localhost:3000/d/v1/handbook/assets/dtvjcecnm6oavf6hxet3z5klky",
#                     "name":"hero.png","mime":"image/png","size":45571,"width":2400,"height":1350,
#                     "alt":"A workbench at first light","caption":null,"decorative":false,
#                     "visibility":"public",
#                     "variants":{"widths":[320,640,960,1280,1920],
#                                 "formats":["webp","avif","jpeg","png"]}}},
#  "_meta":{ ... "refs":[],"assets":[{"path":"hero","id":"dtvjcecnm6oavf6hxet3z5klky"}]}}
```

`alt` is the description _this_ use resolved to — the pointer's own, else the
file's, and `""` for a decorative use — so one file reads differently in two
documents without either of them changing it. `caption` and `decorative` are
this use's too. `_meta.assets` names every pointer the answer met, in walk order and re-based
onto the root exactly as `_meta.refs` is. An id the project does not hold is
`null` in the body, with `"missing":true` on its entry. Assets are inlined at
every depth and **whatever `refs=` says**, `refs=0` included: an asset is a leaf,
there is no depth to bound, and a reader who asked for references to be left
alone still cannot draw an image from an id. At most 500 distinct ids per
answer; past that the pointers are left exactly as written and
`_meta.assetsTruncated` says so.

What is inlined is read from the asset row at request time, so the rename in
step 5 reaches every page showing the file without a publish: the change retires
the cached answer of every document in the project that names the asset — in
every environment, because an asset is project-scoped — and of the documents
that inline _those_, and it moves each page's content `ETag`, so a conditional
request notices. A `?at=` read is pinned to a version of the _document_ and
never to a version of the asset: alt text is not versioned, and an asset deleted
since is reported missing rather than served as a URL that 404s.

**9. Make a file private.** `visibility` is `public` by default; set it to
`private` on upload or with a later `PATCH`. A private file's bytes are served
only against a signed, expiring token that the API mints as part of `url` — an
id alone is not enough:

```bash
curl -s -F file=@confidential.pdf -F visibility=private \
  "$API/projects/handbook/assets" -u "$CLI"
# {"id":"f3n9x2q7w1e5r8t4y6u2i9o3",
#  "url":"http://localhost:3000/d/v1/handbook/assets/f3n9x2q7w1e5r8t4y6u2i9o3?exp=1757894400&sig=Yk9…",
#  "visibility":"private", ... }

curl -I "http://localhost:3000/d/v1/handbook/assets/f3n9x2q7w1e5r8t4y6u2i9o3"
# HTTP/1.1 404 Not Found   no `exp`/`sig` — the same 404 an unknown id gets

curl -I "http://localhost:3000/d/v1/handbook/assets/f3n9x2q7w1e5r8t4y6u2i9o3?exp=1757894400&sig=Yk9…"
# HTTP/1.1 200 OK
```

The token is bound to the asset and the project, lives six to twelve hours, and
is re-minted on every read of the asset through the management API or through
an inlined document — a consumer never mints one itself. That is the whole of
what "private" promises: a link that expires, usable by whoever holds it until
it does. There is no per-reader check, so a signed link forwarded to somebody
else works for them too, for as long as it lives. Because `url` already
carries a query, a `?w=` or `?f=` asked for on a private asset must be appended
with `&`, never a second `?`, or the signature no longer matches what was
signed.

A delivery key only receives a private asset's `url` when it holds the
`assets:private` scope — that scope is what makes delivery sign links for the
key. Without it, `_meta.assets` still names the pointer and the file's details
still arrive, but the inlined object's `url` is `null`, so a page can draw a
placeholder rather than a broken image:

```bash
curl -s -X POST "$API/projects/handbook/keys" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Gated pages","kind":"delivery","scopes":["content:read","assets:private"],"env":"prod"}'
```

A single signed token cannot be individually revoked; rotating
`ASSET_SIGNING_SECRET` (or `SESSION_SECRET`, which it otherwise derives from)
is the only control, and it invalidates every token outstanding at once.
Flipping `visibility` back to `public` does **not** retire a token minted
while the asset was private — the signature covers only the project id, the
asset id and the expiry, not the visibility at mint time — so a link already
shared stays good until it expires, up to twelve hours, through as many
further flips as happen in between. An operator responding to a leaked link
needs to rotate the secret, not just flip the toggle. Flipping a `public` file
to `private` is the one that needs care in the other direction: the origin
stops answering it at once, but a copy already cached by a CDN or a browser
may go on being readable for as long as it was cached — up to a year, since a
public asset is served `immutable`.

**10. Folders.** A project's files can be organised into folders, so a Media
page holding more than a screenful is something an author can browse rather
than only search. Created, renamed, moved and deleted under
`$API/projects/handbook/folders`:

```bash
curl -s -X POST "$API/projects/handbook/folders" -u "$CLI" \
  -H 'Content-Type: application/json' -d '{"name":"Brand"}'
# {"id":"66e4a1f2c9d3b7a812345678","name":"Brand","parentId":null,
#  "createdBy":"key:qk_q8yvIwdnenT8dzVL","createdAt":"...","updatedAt":"..."}

curl -s -F file=@logo.png -F folder=66e4a1f2c9d3b7a812345678 \
  "$API/projects/handbook/assets" -u "$CLI"
# lands in Brand, not at the root — unless those bytes are already in the
# project, in which case this returns the existing file where it already sits
```

A file sits in exactly one folder, or at the root — named on upload by the
`folder` part above, moved afterwards with `PATCH`'s `folderId` (`null` sends
it back to the root) — and `?folder=<id>` (or `?folder=root`) on the listing
shows only what is there. Folders nest five deep; a sixth level is refused
under `parentId` with `"Folders cannot nest more than 5 deep."` A folder that
still holds a file or a subfolder refuses to delete with a 409 `in_use`,
naming what is inside rather than just refusing:

```bash
curl -s -X DELETE "$API/projects/handbook/folders/66e4a1f2c9d3b7a812345678" -u "$CLI"
# {"error":"in_use","message":"This folder is not empty.",
#  "contains":{"files":1,"folders":0}}
```

Moving a file between folders, or restructuring the tree, changes nothing a
site receives: content points at a file by its id, never by its path, so an
asset's folder plays no part in resolving `{ "$asset": "<id>" }` and does not
appear on the delivered `InlinedAsset` at all. Folders are an authoring
concept, for finding a file in the dashboard — not a delivery one.

### Not in this slice

- **The dashboard's Media page**, its upload queue, the asset sheet and the
  picker: the sibling dashboard slice.
- **Tags and video transcoding.** A file is organised by folder (above), not
  by label, and a video is stored and served as it arrived.

## Webhooks

A **webhook** is a project-scoped subscription: a name, an HTTPS URL, the events
it wants, optionally the environments it wants them for, and a secret. When
something it cares about happens — a publish batch commits, a document is
deleted, a schema goes live, an asset changes, an environment is created or
deleted — one delivery is written in the same transaction as the change, and a
worker POSTs a small signed JSON envelope to the URL. The envelope names _what_
changed — `project`, `env`, `key`, `locale`, `version` — and never carries
content: a consumer reacts by forgetting what it cached and reading it again
through delivery, which is what the second half of this section is about.

This section continues the transcript above, in the same `handbook` project and
against the same `$API`. Webhooks are owners only and session only, so these
calls carry the owner's cookie rather than `$CLI` — an API key is refused
whatever its scopes, because ownership belongs to a person.

**1. Create one.** The events come from the catalogue below; `envs` is a list of
environment keys, or absent for every environment.

```bash
curl -s -X POST "$API/projects/handbook/webhooks" -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Marketing site","url":"https://www.example.com/api/quillet",
       "events":["content.published","content.unpublished","content.deleted"],
       "envs":["prod"]}'
# HTTP/1.1 201 Created
#
# {"id":"66f1c0b8a1b2c3d4e5f60718","name":"Marketing site",
#  "url":"https://www.example.com/api/quillet",
#  "events":["content.published","content.unpublished","content.deleted"],
#  "envs":["prod"],"active":true,"paused":null,"lastDelivery":null,
#  "consecutiveFailures":0,
#  "verifySnippet":"import { createHmac, timingSafeEqual } from 'node:crypto'\n…",
#  "createdBy":"user:6aa1ffdd3469a49719765199","createdAt":"...","updatedAt":"...",
#  "secret":"whsec_r4Ld0mVYkQ0v8ItCnUqk1s5m6Ep2xWb7Aq3Zt9Fh1cE"}
```

The `secret` is shown here and never again; rotate for a new one. It is
encrypted at rest under `WEBHOOK_SECRET_KEY` because the server has to sign
with it — which is why losing that variable means rotating every webhook, and
why the response carries the secret exactly twice in a webhook's life: here,
and on a rotate.

The URL is checked at the form as well as at the socket: `https://` only unless
`WEBHOOK_ALLOW_HTTP=1`, no username or password in it, at most 2048 characters,
and never an address in a private, loopback or link-local range — a literal or
a hostname that resolves to one — unless `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`.
A project may hold at most twenty webhooks.

```bash
curl -s -X POST "$API/projects/handbook/webhooks" -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"name":"Internal","url":"https://10.0.0.1/hook","events":["content.published"]}'
# {"error":"validation_failed","message":"Could not save the webhook.",
#  "fields":{"url":"This host resolves to a private address, which webhooks cannot reach."}}
```

**2. Send a test event.** It goes out synchronously through the same attempt
code a real delivery uses — guard, sign, time out, keep an excerpt — and the
finished row comes back, so the answer to "does this work?" is the answer and
not "queued, check the log".

```bash
WEBHOOK=66f1c0b8a1b2c3d4e5f60718

curl -s -X POST "$API/projects/handbook/webhooks/$WEBHOOK/test" -b cookies.txt
# {"id":"01J7QZ3M8T5V9X2K4N6P8R0S2T","event":"ping","env":null,
#  "status":"delivered","attempts":1,"maxAttempts":1,"lastCode":204,
#  "lastError":null,"lastAttemptAt":"...","nextAttemptAt":null,
#  "redeliveredFrom":null,"createdAt":"...","completedAt":"..."}
```

A `ping` gets one attempt and no retry schedule, never counts toward the pause
below — it is the owner testing, not the world failing — but does update the
webhook's `lastDelivery`, because it is the truth about the endpoint. Ten a
minute per webhook, then `429 rate_limited`.

**3. Publish something, and read the log.** A publish batch is one delivery, not
one per document: a release publishing forty pages is one event to a consumer
and one `revalidateTag` loop, and `occurredAt` is honest about the batch going
live at one instant.

```bash
curl -s -X POST "$API/projects/handbook/envs/prod/publish" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"documents":[{"key":"guides/intro","locale":"en-US"}]}'

curl -s "$API/projects/handbook/webhooks/$WEBHOOK/deliveries" -b cookies.txt
# {"items":[{"id":"01J7QZ42R0F8M7C1B9D3E5G7H9","event":"content.published",
#            "env":"prod","status":"delivered","attempts":1,"maxAttempts":6,
#            "lastCode":204,"lastError":null,"lastAttemptAt":"...",
#            "nextAttemptAt":null,"redeliveredFrom":null,
#            "createdAt":"...","completedAt":"..."},
#           {"id":"01J7QZ3M8T5V9X2K4N6P8R0S2T","event":"ping", ... }],
#  "nextCursor":null}
```

Newest first, keyset on the delivery id — a ULID sorts by time — with
`?limit=` (1–100, default 50), `?cursor=` the last id seen, and `?status=` one
of `pending`, `delivering`, `delivered`, `failed`. One delivery on its own
carries what was sent and every attempt it took:

```bash
curl -s "$API/projects/handbook/webhooks/$WEBHOOK/deliveries/01J7QZ42R0F8M7C1B9D3E5G7H9" \
  -b cookies.txt
# {"id":"01J7QZ42R0F8M7C1B9D3E5G7H9","event":"content.published","env":"prod",
#  "status":"delivered","attempts":1,"maxAttempts":6,"lastCode":204, ... ,
#  "payload":{"occurredAt":"...",
#             "data":{"items":[{"key":"guides/intro","locale":"en-US","version":2}]}},
#  "log":[{"at":"...","code":204,"error":null,"durationMs":41}],
#  "response":null}
```

`POST …/deliveries/<deliveryId>/redeliver` sends it again as a **new** row with
a new id and `redeliveredFrom` pointing at this one — new rather than reset,
because the row that failed is the record of what happened and "attempt 7 of 6"
is not a sentence.

**4. What the endpoint receives.** Five headers:

```
Content-Type: application/json; charset=utf-8
User-Agent: quillet/<version>
Quillet-Event: content.published
Quillet-Delivery: 01J7QZ3M8T5V9X2K4N6P8R0S2T
Quillet-Signature: t=1757668445,v1=5257a869e7ecebeda32affa62cdca0fa51cad7e1f6f4e7a0c9b7f3b2d1e0a9f8
```

and one JSON object:

```json
{
  "id": "01J7QZ3M8T5V9X2K4N6P8R0S2T",
  "type": "content.published",
  "project": "acme",
  "env": "main",
  "occurredAt": "2026-09-12T09:14:05.000Z",
  "attempt": 1,
  "data": { "items": [{ "key": "landing/hero", "locale": "en", "version": 7 }] }
}
```

`id` is the delivery id, the same across every attempt of one delivery, so a
consumer deduplicates on it; a redelivery is a new id, because it is a new
request to send again. `attempt` is 1-based and is the only field that differs
between attempts. `env` is the environment's key, or `null` for a project-wide
event (the `asset.*` ones). `data` is per event type: `{ items: [{ key, locale,
version }] }` for `content.published` and `content.unpublished`,
`{ items: [{ key, locale, wasPublished }] }` for `content.deleted`,
`{ items: [{ name, version }] }` for `schema.published`,
`{ asset: { id, mime, size } }` for `asset.created`,
`{ asset: { id }, changed: ["alt"] }` — which of `name`, `alt`, `visibility`
moved — for `asset.updated`, `{ asset: { id } }` for `asset.deleted`, and
`{ environment: { key, name } }` / `{ environment: { key } }` for
`environment.created` and `environment.deleted`. Identifiers only: never a
body, a title, a tag or a setting.

`t` is the unix time in seconds at which the request was signed — the attempt's
time, not `occurredAt` — and `v1` is `HMAC-SHA256(secret, "<t>." + rawBody)` in
lower-case hex, over exactly the bytes on the wire.

**5. Verify every request before acting on it**, and refuse a `t` more than five
minutes from your own clock — the replay window. In Node this is the whole of
it:

<!-- Quoted byte for byte from apps/api/src/webhooks/verify-snippet.ts, and held
     to it by a test, so Prettier must not reflow it. -->
<!-- prettier-ignore -->
```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
```

That text lives in one place in this repository, is served on every webhook view
as `verifySnippet`, is what the dashboard shows beside a new secret, and is run
by a unit test against what the server's own signer produces — so the copy above
cannot drift from the bytes you will be sent.

**6. Rotate the secret** when it leaks, or on a schedule:

```bash
curl -s -X POST "$API/projects/handbook/webhooks/$WEBHOOK/rotate-secret" -b cookies.txt
# { ... ,"secret":"whsec_9xQ2p…"}
```

The old secret signs alongside the new for 24 hours as a second `v1`, so a
consumer that has not deployed the new one yet keeps verifying and one that has
ignores the second entry; rotating again within that day replaces the old one at
once.

**7. What is retried, and when.** Six attempts, at 1 m, 5 m, 30 m, 2 h and 12 h
after each failure — fourteen hours and thirty-six minutes end to end — and then
the delivery is `failed` with a sentence an owner can act on. A 3xx is a failure
that names where it pointed and is never followed. Twenty consecutive failed
attempts pause the webhook, with the reason on its view and every waiting
delivery cancelled; `PATCH { "active": true }` resumes it, clearing the pause and
the counter — redeliver what it missed from the log, which keeps thirty days.

### Consumer cache invalidation

The reason the slice exists: a Next.js (App Router) site that fetches through
delivery under tags and revalidates them when Quillet says so. Both halves are
plain `fetch` and `node:crypto`.

Fetching, tagged by what the envelope will name:

```ts
// lib/quillet.ts — QUILLET_DELIVERY_KEY holds the delivery key as `keyId:secret`,
// the two halves the dashboard showed when it was minted.
export async function getContent(key: string, locale = 'en') {
  const res = await fetch(
    `${process.env.QUILLET_URL}/d/v1/acme/main/content/${key}?locale=${locale}`,
    {
      headers: {
        Authorization: `Basic ${Buffer.from(process.env.QUILLET_DELIVERY_KEY!).toString('base64')}`,
      },
      next: { tags: [`quillet:acme:main:${key}`, 'quillet:acme:main'] },
    },
  )
  if (!res.ok) throw new Error(`Quillet answered ${res.status}`)
  return res.json()
}
```

Receiving, verifying, revalidating:

```ts
// app/api/quillet/route.ts
import { revalidateTag } from 'next/cache'
import { verifyQuilletSignature } from '@/lib/verify-quillet' // the function above

export async function POST(req: Request) {
  const raw = await req.text()
  const header = req.headers.get('quillet-signature') ?? ''
  if (!verifyQuilletSignature(raw, header, process.env.QUILLET_WEBHOOK_SECRET!)) {
    return new Response('Invalid signature.', { status: 401 })
  }
  const event = JSON.parse(raw)
  switch (event.type) {
    case 'content.published':
    case 'content.unpublished':
    case 'content.deleted':
      for (const item of event.data.items)
        revalidateTag(`quillet:${event.project}:${event.env}:${item.key}`)
      break
    case 'schema.published':
    case 'asset.updated':
    case 'asset.deleted':
      revalidateTag(`quillet:${event.project}:${event.env ?? 'main'}`)
      break
  }
  return new Response(null, { status: 204 })
}
```

Revalidate the _key's_ tag for content events, because every locale of it may
have changed and the tag carries no locale. Revalidate the environment-wide tag
for a schema or asset change, because a page that inlines a changed component or
a re-captioned image is cached under the page's key, not the component's — the
same reason the server's own cache follows referrers. A 401 on a bad signature
and a 204 on success; anything else and Quillet retries, which is what a
consumer wants when its own deploy was mid-flight. A site reading through
`@quillet/sdk` revalidates the SDK's own tags instead — `quillet:<key>`,
`quillet:list:<prefix>` and `quillet:<project>/<env>` — built from the same
fields of the envelope.

### Not in this slice

- **Inbound webhooks.** Quillet sends; it does not receive.
- **Per-event payload templating.** The envelope is the envelope; a consumer
  that wants the content reads it through delivery, which is cached and
  authorised.
- **Delivery to anything but HTTP(S)** — no queues, no email.
- **An SDK helper for verification.** `@quillet/sdk` has no verification helper
  yet; the snippet above is plain `fetch` and `node:crypto`, and the SDK will
  wrap exactly it.
- **The CLI's `quillet push --webhooks`.** Deferred with the rest of the CLI;
  `PATCH` already accepts the whole shape, so nothing here forecloses it.

## Previewing drafts on your site

The CMS opens `<previewUrl>?token=…&key=…&locale=…` in a new tab. What that
address does is yours to write, and it is about ten lines. Verify nothing: the
token is checked by delivery, not by you — your route's job is to put it
somewhere your renderer can reach and send the reader to the page.

```ts
// app/api/preview/route.ts  (Next.js App Router)
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const token = searchParams.get('token')
  const key = searchParams.get('key')
  const locale = searchParams.get('locale') ?? 'en-US'
  if (!token || !key) return new Response('Missing token or key.', { status: 400 })

  // Fifteen minutes, which is the token's own life: a cookie that outlived it
  // would leave a reader on a page that has quietly gone back to published.
  ;(await cookies()).set('quillet-preview', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: true,
    maxAge: 900,
    path: '/',
  })
  redirect(`/${locale}/${key}`)
}
```

Then the fetch your pages already make passes the cookie through, and asks for
no cache when it is there:

```ts
export async function getContent(key: string, locale: string) {
  const preview = (await cookies()).get('quillet-preview')?.value
  const url = new URL(`${process.env.QUILLET_URL}/d/v1/acme/main/content/${key}`)
  url.searchParams.set('locale', locale)
  if (preview) url.searchParams.set('preview', preview)

  const res = await fetch(url, {
    headers: {
      Authorization: `Basic ${Buffer.from(process.env.QUILLET_DELIVERY_KEY!).toString('base64')}`,
    },
    // A preview is never cached: not at the edge, not by Next, not by us.
    ...(preview
      ? { cache: 'no-store' as const }
      : { next: { tags: [`quillet:acme:main:${key}`, 'quillet:acme:main'] } }),
  })
  if (res.status === 401 && preview) redirect('/preview/expired')
  if (!res.ok) throw new Error(`Quillet answered ${res.status}`)
  return res.json()
}
```

Three things are worth saying out loud. The delivery key is still required —
the token is not a credential, it only decides _which version_ an authorised
read answers with, so the request needs both. `_meta.preview` is `true` on a
preview answer and absent otherwise, which is what a "You are looking at a
draft" banner should be drawn from rather than from the cookie — the cookie
says a token was presented, and `_meta` says the server accepted it — and not
from `_meta.publishedAt` either: it is `null` whenever the version you are
being shown has not gone live, which includes the draft of a page that is
live today; a preview of a page with no unpublished changes carries the
published instant. And a 401 with
`The preview token is not valid for this request.` is the one answer for
expired, wrong-document and malformed alike — show "this preview has expired,
open it again from Quillet" and do not try to tell them apart, because the API
deliberately does not. A site that would rather not interrupt the reader can
treat that 401 as "show published" instead — drop the `preview` parameter and
read again — which is what an expired token in a cookie that is still being
sent usually means, and what this repository's own documentation site does.

A preview says it is uncacheable and carries nothing to revalidate against:
`Cache-Control: no-store` and **no `ETag`**, where an `at=` read still answers
one. So a preview read is never a 304, an `If-None-Match` on one is wasted
bytes, and the published body already in the delivery cache is neither read nor
written by it. Asking for `preview` and `at` in the same request is refused —
422 under `preview`, "Choose a preview or an instant, not both."

`list` takes `preview=` too, and answers every document with a current version
— drafts included, with `publishedAt: null` wherever that current version has
not gone live (a page holding unpublished changes among them, not only one that
has never been published), and folders drawn from the current `_index`
documents. That is what makes a preview of a page that links to its siblings
show the siblings that do not exist yet.

### Not in this slice

- **One document and one locale per token.** `content` compares both against
  the token's own; a second page is a second press. `list` is checked for the
  project and the environment only, because a listing has no single key to
  compare against and carries no bodies.
- **Revoking one token.** It is stateless by design: fifteen minutes and
  rotating `SESSION_SECRET` are the two controls.
- **A drafted schema change.** The body is the draft, but the component it is
  merged under is the **published** schema — which fields are shared across
  locales is read from what is live — so a schema still sitting in a draft is
  not what a preview measures against.
- **A version other than the current draft.** `?at=` is refused alongside
  `preview`, and there is no third parameter.
- **An iframe beside the editor.** A new tab is the whole gesture; the pane in
  the dashboard is **Content preview** and renders from the schema.
- **Anything in `@quillet/sdk` beyond passing the token through.** The snippets
  above are plain `fetch`, and the SDK will wrap exactly them.

## Promoting between environments

Two environments hold two copies of the same content, and sooner or later a
change made in one has to become the change in the other. **Promotion** is that
move: compare `staging` against `prod`, choose the rows, and write them into
`prod` as new versions in one transaction — optionally publishing them in the
same step. Nothing is ever read out of the target and written back into the
source: the source is read and never written.

Continuing the `handbook` project from the transcript above.

**1. Clone `prod` into `staging`.** An environment can be created as a copy of
another one, which is how a second environment stops being empty. `cloneFrom`
names the source; `includeDrafts` copies each document's current draft as a
second version as well as the published one. History is not copied — every
document starts at version 1 — and the environment does not exist until the
copy is complete, so nothing ever serves half of it.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/environments" \
  -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"key":"staging","name":"Staging","cloneFrom":"prod","includeDrafts":true}'
# {"id":"...","key":"staging","name":"Staging","isDefault":false,"previewUrl":null,"createdAt":"..."}
```

Cloning is an owner's, over a session, as creating an environment already is. A
source of more than 20 000 documents is refused with the sentence that says
what to do instead: create the environment empty and promote it in scopes.

**2. Change something in `staging`.** An ordinary save and an ordinary new
document — promotion adds no second way of writing content.

```bash
curl -s -X PUT \
  ".../projects/handbook/envs/staging/documents/guides/intro?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"md","content":"# Introduction\n\nWelcome to the handbook, revised.","title":"Introduction"}'

curl -s -X PUT \
  ".../projects/handbook/envs/staging/documents/guides/style?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"md","content":"# House style","title":"House style"}'
```

**3. Compare.** The route is addressed at the **target** — the environment a
promotion would write into — and the source is a field of the body. `scope` is
`sync/diff`'s: a list of folder prefixes, each with the locales it covers, and
`""` for the whole environment. Every `key@locale` under it comes back with its
status, both versions and both hashes.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/prod/compare" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","scope":[{"prefix":"guides/"}]}'
# {"from":"staging","to":"prod",
#  "summary":{"added":1,"changed":1,"removed":0,"unchanged":0},
#  "items":[
#    {"key":"guides/intro","locale":"en-US","status":"changed","type":"md","targetType":"md",
#     "title":"Introduction","sourceVersion":2,"sourceHash":"deb891ca...","targetVersion":1,
#     "targetHash":"b26043d4...","metadataDiffers":false,"missingRefs":[]},
#    {"key":"guides/style","locale":"en-US","status":"added","type":"md","targetType":null,
#     "title":"House style","sourceVersion":1,"sourceHash":"ebfb5c74...","targetVersion":null,
#     "targetHash":null,"metadataDiffers":false,"missingRefs":[]}],
#  "nextCursor":null}
```

The four statuses are the whole vocabulary: `added` (in the source, not in the
target), `changed` (in both, different bodies), `unchanged` (in both, the same
body) and `removed` (in the target, gone from the source). The `summary` counts
the whole scope and is computed on the first page only; the rest is a keyset
page of at most 500 rows, drained with `nextCursor`. A scope of more than
20 000 documents on either side is refused rather than answered slowly.

**4. Promote, and publish in the same step.** Each entry carries the
`targetHash` the compare reported as its `baseHash` — "this is the version I
was looking at" — and `baseHash: null` says "there must be nothing here". The
whole call is one transaction: if any entry is refused, nothing is written.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/prod/promote" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","publish":true,"entries":[
        {"key":"guides/intro","locale":"en-US","baseHash":"b26043d4..."},
        {"key":"guides/style","locale":"en-US","baseHash":null}]}'
# {"promotion":"6ab442aa...","results":[
#   {"key":"guides/intro","locale":"en-US","status":"updated","version":2,"publishStatus":"published"},
#   {"key":"guides/style","locale":"en-US","status":"created","version":1,"publishStatus":"published"}]}
```

Without `publish` the promoted versions are drafts in the target and
`publishStatus` is `null`; with it they go live at one instant and the
environment's delivery cache is invalidated, exactly as a batch publish does.
`publish: true` needs `content:publish` as well as `content:write`.

So the website now serves what somebody wrote in `staging`:

```bash
curl -s "http://localhost:3000/d/v1/handbook/prod/content/guides/intro" -u "$DELIVERY"
# {"key":"guides/intro","locale":"en-US","type":"md",
#  "content":"# Introduction\n\nWelcome to the handbook, revised.",
#  "_meta":{"resolvedLocale":"en-US","version":2, ... }}
```

**5. A stale base is a 409, and nothing is applied.** Sending the same
`baseHash` again — now that `prod`'s head has moved — names every conflict and
writes nothing:

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/prod/promote" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","entries":[{"key":"guides/intro","locale":"en-US","baseHash":"b26043d4..."}]}'
# HTTP 409
# {"error":"base_mismatch","message":"Another writer changed these documents; compare again and retry.",
#  "conflicts":[{"key":"guides/intro","locale":"en-US","remoteVersion":2,"remoteHash":"deb891ca..."}]}
```

The other refusals are the ones a batch write already has: `409 in_use` for a
deletion live content still points at, `403 batch_forbidden` for a folder this
actor may not change, and a per-entry `422` naming the field — including
`No schema "hero" in prod; promote _schemas/hero with it.` for a document whose
component the target does not have, which is why a `_schemas/` key and the
documents bound to it can be promoted in one call.

**6. What happened, afterwards.** Every promotion and every clone is recorded
against the environment it wrote into.

```bash
curl -s ".../projects/handbook/envs/prod/promotions?limit=2" -u "$CLI"
# {"items":[{"id":"6ab442aa...","kind":"promote","from":"staging","to":"prod",
#   "actor":"key:qk_...","at":"...","scope":null,"publish":true,
#   "message":"Promoted from staging",
#   "counts":{"created":1,"updated":1,"unchanged":0,"deleted":0,"notFound":0,"published":2}}],
#  "nextCursor":null}
```

`GET …/promotions/{id}` adds the entries. And each promoted version says where
it came from, which is what the history sheet draws as "Promoted from staging
(v2)":

```bash
curl -s ".../projects/handbook/envs/prod/versions/guides/intro?locale=en-US" -u "$CLI"
# {"items":[{"number":2,"message":"Promoted from staging", ... ,
#            "promotedFrom":{"env":"staging","version":2,"kind":"promote"}}, ... ]}
```

Compare, promote and clone share **one rate-limit budget per actor**:
`PROMOTION_RATE_LIMIT` per `PROMOTION_RATE_LIMIT_WINDOW_MS`, a hundred a minute
by default. That is the arithmetic of the largest thing the feature does — the
20 000 documents a scope may cover are forty pages of 500 rows to drain and
forty chunks of 500 entries to promote — with the rest as headroom for a
clone, the audit trail and part of a retry (a Try again re-drains the whole
report by design, so it is never one request). A key bound to a single
environment may do none of the three: both halves read an environment it is
not bound to.

### In the dashboard

The **Promote** tab, between Components and Settings, opens
`/p/<project>/promote`. The header's environment switcher is the **target**, and
the screen never changes it behind your back; **From** is the source, and the two
selects hide each other's environment rather than offering a swap.

Under **Folders** you name what to compare — a folder path like `landing/`, or
an empty one for everything — with the locales each row covers, up to 50 rows.
Press **Compare** and the report arrives as a table: a status chip with an icon
_and_ a word, the key, the locale, the type, the title, `v7 → v3`, and **Show
diff**, which draws the two bodies side by side. A row whose body is identical
but whose title or tags are not says "Metadata differs" and opens a small table
of the five fields that a hash cannot see. A row pointing at a document neither
environment has under this scope says so and offers **Add to scope**. A row that
is `md` on one side and `json` on the other cannot be promoted at all, and its
checkbox says why rather than disappearing.

The whole report is drained before it is filtered, so a selection is made
across all of it and not across a page: the filters, the key box and the
**Select** menu ("Select all added", "Select all changed", "Select all removed
(deletes them in prod)", "Select all shown", "Clear selection") act on
everything that arrived. `Unchanged` is off to begin with, and removed rows are
never caught by "Select all shown" — a deletion is chosen deliberately.

The footer counts what it would promote and asks before doing it: the
confirmation names both environments, how many will be added and changed, and
every deletion in full up to five. **Publish after promoting** is the same
checkbox as the API's `publish`, and it changes the last sentence of the dialog
and the word on its button. A selection larger than 500 goes in chunks of 500,
each its own transaction, with a progress bar — and if one chunk is refused the
screen says which, so nothing is claimed that did not happen. Afterwards the
table is replaced by one row per entry and its outcome.

A refusal lands where it is about: a stale base is a banner with **Compare
again** and a mark on each row that moved, a per-entry 422 is a sentence on that
row, and a folder policy refusal offers **Deselect them**.

**Recent promotions into Prod** sits under the comparison, open by default: the last
ten records, each a line with the instant in UTC, who did it, where from, the
counts and whether it published — and a clone reading "Cloned from prod · 3 410
documents" instead. Opening one shows its entries.

Cloning has its own way in: Settings › **Environments** › **Clone** on any row.
The dialog takes a Key and a Name exactly as the create form does, names the
source in a read-only **From** field, and offers **Include unpublished drafts**.
While it runs it says "Cloning prod… this can take a minute for a large
environment." Beside **New environment** in the same header, **Compare &
promote** opens the promote screen with the environment you are on as the
target.

Every role may open the screen and compare. A viewer gets one sentence where
the footer would be — "Viewers can compare. Ask an editor to promote." — for
the reason the Keys link is absent rather than disabled.

### Not in this slice

- **A CLI command.** `quillet promote` is designed (§13 of the promotion
  design) and not built; nothing in these routes has to change for it.
- **Scheduling, approvals or named releases.** A promotion is a thing somebody
  does now, and the record says who did it.
- **Merging two edits of one document.** A promotion replaces the target's body
  with the source's; conflicting edits are a `base_mismatch` and a decision for
  a person, not a three-way merge.
- **Promoting assets.** Assets are project-scoped and shared by every
  environment already, so there is nothing to move: a promotion copies the
  pointers and the URLs byte for byte.
- **A promotion that publishes without re-checking.** `publish: true` measures
  every body against the **target's published schema**, inside the same
  transaction — so a promotion can be refused for a rule the source never had.

## Backing up and restoring a project

`quillet backup` reads a whole project out through the management API — every
environment, every document with its version history and publish pointer, every
media folder and every asset with its bytes — and writes it as a versioned
archive. Putting one back is three calls, because an archive's bytes can be
gigabytes and a single request has no resume and no way to verify anything
before it writes it.

```bash
# 1. Stage: the archive's JSON, minus the asset bytes. Nothing is written into
#    the project yet — this is where every refusal lives.
curl -s -X POST "$API/api/v1/projects/handbook/import" \
  -H 'Content-Type: application/json' --data-binary @archive.json
# {"id":"66f1c0b8a1b2c3d4e5f60718","expiresAt":"...",
#  "assets":{"needed":["b7k2m9x4q1w8e5r3t6y2u1i8o4"],"reused":[]},
#  "environments":["prod","staging"]}

# 2. Bytes: one raw PUT per file the answer asked for, hashed against the
#    archive's own sha256 and sniffed as an upload is. Resumable — GET the
#    import to see what is still missing.
curl -s -X PUT "$API/api/v1/projects/handbook/import/66f1.../assets/b7k2m9x4q1w8e5r3t6y2u1i8o4" \
  -H 'Content-Type: application/octet-stream' --data-binary @assets/b7k2m9x4q1w8e5r3t6y2u1i8o4

# 3. Commit: one transaction per environment.
curl -s -X POST "$API/api/v1/projects/handbook/import/66f1.../commit" \
  -H 'Content-Type: application/json' -d '{}'
# {"committed":["prod","staging"],
#  "counts":{"documents":42,"versions":97,"assets":6,"published":18},
#  "warnings":[]}
```

**What "as it was" means.** The commit writes the archive's own version numbers,
content hashes, messages, authors and timestamps, its asset ids and its publish
pointers — including a publish pointer that is _not_ at the draft head, which is
the one shape a restore built out of `sync/bulk` and `publish` can never
reproduce. `createdBy` is copied as the string it was and never trusted for
anything: authorisation is the importer's, and history merely records what the
archive said. Only five fields are recomputed, with the same functions a save
uses, because they are the body read a second way rather than facts about the
past: `refs`, `publishedRefs`, `assets`, `preview` and the schema binding.

**What it refuses.** A target environment that holds any document at all,
deleted ones included (409 `not_empty`) — a restore reproduces a state, and
merging one into live content is what promotion is for; a locale the project
does not have; a version history with a gap in it, or one whose `contentHash`
does not match the body beside it when recomputed here; a `{"$ref": …}` at a key
the same environment's archive does not carry, or a `{"$asset": …}` at a file
neither the archive nor the project holds; and an asset id this project — or
another project on this instance, because an asset id is the primary key of the
whole collection — is already using for something else, or is already holding
the archive's bytes under an id of its own (409 `asset_conflict`, with the
reason given per id).
Bodies are **not** re-validated against the schemas: a restore puts back what
was valid when it was written, and what the schemas now in force refuse comes
back under `warnings` instead of refusing the restore.

A staged import lives an hour and can be abandoned with `DELETE`, which removes
its staged rows and every byte it uploaded that no asset row has come to name;
a sweeper does the same for one nobody finishes. The exception is what a partial
commit already wrote — after a 207 the asset rows are in, and the environment
that succeeded is serving those files, so abandoning the retry leaves them
alone. The body limit for the stage call alone is `IMPORT_MAX_BYTES`
(256MB by default) rather than `JSON_BODY_LIMIT`, because an archive's metadata
is every version of every document with its body; the CLI sends it gzipped and
the API decodes it before measuring. Importing needs `editor`, or a key holding
`content:write` **and** `content:publish` — the commit sets publish pointers —
and a key bound to one environment may import only into that one.

## Browser verification

The dashboard's screens are checked in a real browser, at two widths, against a
real API: `apps/dashboard/e2e` drives Chromium through Playwright, photographs
every screen in each of its four states, and audits each one with axe.

**Prerequisites.** `docker compose up -d`, and Chromium once per machine:

```bash
npx playwright install chromium     # ~100 MB, into Playwright's own cache
```

Then, from the repository root:

```bash
npm run e2e -w apps/dashboard
```

Nothing else has to be running. Playwright starts the API and Vite itself and
stops them again; the API is given `apps/dashboard/e2e/api.env`, which points it
at a database of its own — `quillet-e2e`, dropped at the start of every run — and
at Redis database 2, so a run cannot disturb anything a dev server is using. The
file is committed and holds no secrets: every value in it addresses a container
from `docker-compose.yml`. It also points the asset store at `.e2e-assets/` at
the repository root — gitignored, and emptied at the start of every run beside
the database drop, under the same guard: only a path named for the suite is
ever removed.

The one thing to know: `reuseExistingServer` is on, so a dev server **you**
already have on :3000 or :5173 is used as it is, with whatever environment it
was started with. Stop those first if you want the isolated database.

`E2E_API_PORT` moves the API the suite starts off :3000 — for a machine where
3000 is already taken (`E2E_API_PORT=3100 npm run e2e -w apps/dashboard`). When
it is set, the suite gives the API that `PORT` and an `ASSET_PUBLIC_URL` on the
same origin, and Vite a `VITE_API_ORIGIN` pointing at it, over anything in the
shell or the root `.env`; the specs' own delivery reads follow it too. When it
is unset, none of the three is passed and the servers start with whatever the
shell and `.env` say, as before. That API is not meant to be reachable from
anywhere but this machine: its session secret is filler and its rate limits are
raised, so never run the suite on a port something forwards to the outside.

The worker's shared seed — two projects, an owner and an editor — is read-only
and binds no folder to a component. A spec that needs the form view, a
component's refusal or its instance count calls `bindLandingSchema(request,
slug, name)` from `e2e/seeders.ts` on a project of its own: it writes
`landing/_index` with `defaultSchema`, which changes what every document under
`landing/` is. That is the only seeder; a spec that wants a component built
through the form builds it through the form.

The suite is twelve files:

| File                       | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flow.spec.ts`             | One person registers, creates a project, writes and publishes a document, translates one field of it, mints a delivery key — and a `GET /d/v1/…?locale=de-DE` with that key reports `fallbacks: ["cta"]`.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `states.spec.ts`           | Every screen of §9.1 in its loading, empty, error and populated state. At 1024 px each populated screen must also fit without a horizontal scrollbar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `a11y.spec.ts`             | Zero `wcag2a`/`wcag2aa` violations on every screen — the Webhooks page included, in both themes — plus the keyboard path through the document tree to Save, and exactly one settings section marked as the current page across five links.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `components.spec.ts`       | The Components library's own gestures: the old `/schemas` address redirecting, a component's instances listed in a sheet and linked into the editor, the types file handed to the browser as a download and a failed one reported on the page, a name the API would refuse said before the request, an instance seeded from the component and opened as a form, a duplicate made as a draft of its own, a delete refused while an instance exists and taken after the confirmation names it.                                                                                                                                                            |
| `editor-schema.spec.ts`    | A document that breaks its schema is told so while it is typed and again when the API refuses the save, in one list that points at the field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `form-view.spec.ts`        | One draft behind both views, a 422 landing under the field it is about, and the one sentence a schema no form can be drawn from gets instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `references.spec.ts`       | A reference picked in the form is inlined by delivery, listed under Used by, and refuses to be renamed or deleted while it is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `media.spec.ts`            | A real JPEG through the chooser and a PNG by drop, the same bytes recognised as one file, an executable and an oversize file refused under their rows, alt text saved, the URL copied and fetched as a WebP variant, the image placed in a page from the form, named under Used by, refused a delete until the page lets go, then deleted with its URL gone.                                                                                                                                                                                                                                                                                            |
| `component-states.spec.ts` | Every screen the schemas and references work added — the Components library, both editor views, the New component screen, the picker, Used by, the refusal — and the Media page, the detail sheet, the asset picker and the image field, and the Webhooks page, the create dialog, the secret reveal and the deliveries sheet, in each state each has, at both widths, fitting 1024 px and axe-clean in every state but the wait.                                                                                                                                                                                                                       |
| `followup-states.spec.ts`  | The states the v1 follow-ups added — the role refusals on Keys and Members, a save refused above the editor, the conflict's reload and the edit it offers back, a translation's inherited problem, the unknown-locale state, a schema closure cut off at its bound, a history of more than one page — photographed at both widths and axe-clean.                                                                                                                                                                                                                                                                                                        |
| `project-settings.spec.ts` | The locale picker searched from the keyboard on both project forms, a locale the API will not let go refused under its field, an environment deleted with its counts named first and a count that failed retried inside the dialog — each photographed in its states at both widths and audited. It does not open Keys afterwards, so the **Revoked** badge is a state no spec in this suite renders.                                                                                                                                                                                                                                                   |
| `webhooks.spec.ts`         | An owner creates a webhook pointing at an HTTP receiver in the test process, copies the secret, sends a test event and sees "Delivered — … 204"; a publish arrives at the receiver named by its event and delivery headers, carrying `attempt: 1`, with a signature that verifies under the snippet the dashboard showed; the endpoint then answers 503, a redelivery fails, and the sheet says "Failed · 503" with the API's sentence. A second walk rotates the secret, turns the webhook off over a delivery that was still waiting and finds it cancelled in the log, then deletes it. An editor is not offered the page and is refused by address. |

Every populated screen is also measured: at 1024 px it must not scroll
sideways, inside the project shell it must not scroll as a whole (only the
content area does), and a dialog or a popup must fit the window both ways.

**The component walk, by hand.** Playwright covers the screens; the slice is
called done on one pass a person makes through them, against the local stack,
because it is the only check that the three halves — builder, API and delivery —
agree about one piece of content. That walk is steps 16 to 33 of **Testing the
prototype** above, and it is the one to repeat: build `cta`, `hero` and `page`
in the builder, make a page of two blocks with an embedded reference, an image
from the media library and a link, translate it, publish both locales, take
**Download types** and see `Cta`, `Hero` and a `sections` list of the two of
them in the file, read the page back from delivery in each locale, and try to
delete the `hero` component — which is refused, naming what uses it.

Do it at 1280 and again at 1024, because three of the things it settles are
things no assertion in the suite can reach. **A drag lands where the insertion
line promised**: the line is a two-pixel border drawn on the row a drop would
land beside, and whether the row it names is the row the field arrives at is a
question about a real pointer. **Five levels of nesting is still a form
somebody can fill in at 1024 px**: the page's block list, a Hero block, its
embedded CTA, that CTA's link and the address inside it — the innermost box is
220 px wide there against 476 px at 1280, and nothing but looking at it says
whether that is a field or a slot. **Pasted rich text comes back cleaned rather
than stored**: paste a paragraph out of a word processor, save, and read what
the editor holds afterwards — it should be the body the API sanitised and
answered with, not the markup that was typed.

Screenshots land in `apps/dashboard/screenshots/`, named
`<screen>-<state>-<width>.png`. They are gitignored on purpose: they are what a
run produced for somebody to look at, not a baseline anything is compared
against. `test-results/` holds a trace for anything that failed —
`npx playwright show-trace apps/dashboard/test-results/<…>/trace.zip`.

## Sign in with GitHub or Google, and closing registration

Both work the way Grafana's do. You register an OAuth client with the provider,
put its id and secret in the environment, and name who may sign in — GitHub
organisations, or Google Workspace domains. There is no organisation-level
credential: at sign-in the person authorises the client, the provider hands
back a token that is _theirs_, and Quillet reads their memberships with it. A
member gets an account on first sign-in while registration is open; once it is
closed, a member who has no account yet is refused too. Anyone not on the list
is refused, even with an existing account. Membership is checked on every
sign-in, so leaving the organisation ends it.

**GitHub.** Settings → Developer settings → OAuth Apps → New. Callback URL
`<BASE_URL>/api/v1/auth/github/callback`. Set `AUTH_GITHUB=on`,
`AUTH_GITHUB_CLIENT_ID`, `AUTH_GITHUB_CLIENT_SECRET` and
`AUTH_GITHUB_ALLOWED_ORGS=your-org`. If the organisation restricts third-party
application access (the default for newer organisations), an owner has to
approve the app once under the organisation's OAuth policy, or every member is
refused as "not in an organisation that is allowed".

**Google.** Google Cloud Console → APIs & Services → Credentials → OAuth client
ID (web application). Authorised redirect URI
`<BASE_URL>/api/v1/auth/google/callback`; Google accepts `http://` only for
`localhost`. Set `AUTH_GOOGLE=on`, the id and secret, and
`AUTH_GOOGLE_ALLOWED_DOMAINS=example.com`. The consent screen may be internal or
external: the domain check is Quillet's own, against the account's hosted
domain, so a personal Gmail account is refused whatever its address. To admit
any Google account instead, personal ones included, set
`AUTH_GOOGLE_ALLOWED_DOMAINS=*`: anybody with a verified Google address can then
sign in, and gets an account on first use while registration is open. On a
public instance that is open registration through Google; closing registration
closes it.

**Closing registration.** `AUTH_REGISTRATION=closed` makes
`POST /api/v1/auth/register` answer 404, as if the route did not exist, and
the dashboard's `/register` page is "Page not found" too. No route creates an
account while it is closed: a provider sign-in with no matching account is
refused as well, and only signs in, and links, accounts that already exist.
An operator makes accounts in the running container instead, with
`node apps/api/dist/.scripts/scripts/admin.js user create --email … --name …`,
which takes the password from one line of standard input with
`--password-stdin`, then from `QUILLET_PASSWORD`, then asks for it on a
terminal; a final line ending is removed, and a password with a line break in
it is refused. `user set-password --email …` replaces a lost one and signs that
person out everywhere, ending every session they have; it leaves their personal
access tokens and connected apps' tokens working, so revoke those on the
dashboard's **Account** page if they should stop too.
Everyone who already has an account keeps it, password included. With a
provider on and a real list, that is the configuration for a team: strangers
cannot register, and only members who already have an account can get in.

**Locally, through Vite.** `npm run dev` serves the dashboard on 5173 and the
provider sends the browser back to `BASE_URL`, so set
`BASE_URL=http://localhost:5173` and register that callback; Vite proxies
`/api` to the API.

**Linking.** A person who already has a password account and signs in with a
provider whose verified email matches is signed in as that account, which is
then linked; the password keeps working. An account made by a provider has no
password until it sets one under **Password** on the Account page, and until
then a password attempt against it gets the same 401 as any wrong password.
Each of the four provider routes carries its own per-address budget, like
`login` and `register`.

## Personal access tokens

An API key belongs to a project and can never be an owner — so creating a
project or an environment, editing settings, adding members and minting keys
are all refused to one, on purpose. A **personal access token** is the other
credential: a person mints one for themselves under **Tokens** on the dashboard's
**Account** page, and it authenticates as them, with their memberships and their roles, in
every project. It is presented exactly as a key is, over HTTP basic with the
token id as the user name and the secret as the password, so the CLI and
anything else that can send a key can send a token with no change:

```bash
curl -s -u "$QUILLET_TOKEN_ID:$QUILLET_TOKEN_SECRET" \
  -X POST localhost:3000/api/v1/projects/handbook/environments \
  -H 'content-type: application/json' -d '{"key":"qa","name":"QA"}'
```

The same pair also works as one bearer, `Authorization: Bearer <tokenId>.<secret>`
— the shape an MCP client sends. The secret is shown once, at creation, and
stored only as an argon2 hash. A token from this page carries no scopes and no
project binding — it is the whole of what its owner may do — so an expiry is
offered and 90 days is the default. (A connected app's token is the scoped kind;
see the next section.) It cannot
mint or revoke tokens, including its own successor: that is a session-only act,
so the credential itself cannot be quietly replaced by whoever holds it.
`GET /api/v1/auth/me` answers for whichever credential was sent and says which:
`kind: "user"` with `via: "session" | "token"` for a person, `kind: "key"` for a
`cli` key — which is how `quillet whoami` prints what it was handed, and how
signing in verifies a credential before it is written to disk. Each token also spends its own rate-limit budget,
keyed by its token id exactly as a key's is, rather than its owner's.

**What revoking reaches, and what it does not.** Revoking a token — or deleting
the person's account — stops _that token_ working immediately: the next request
it makes is a 401. It reaches nothing the token did while it was live. A token
is the person, so it could mint `cli` and `delivery` keys, add members, create
environments and publish; none of that is undone by revoking it, and a key
minted through a token outlives the token by design. So treat a leaked token as
a leaked session: revoke it, then go and look at what appeared while it was
live. The project's Keys page is where to start — `createdAt` says what was
minted and `lastUsedAt` says which of them has been used since — and the members
list is where to check that nobody was added. Revoke or remove anything you did
not do yourself.

## Connected apps: Claude, ChatGPT and other MCP clients

Quillet is an **MCP server** itself. An instance with `SERVE_MCP=on` answers at
`/mcp` on its own origin — `https://cms.example.com/mcp` — and any MCP client
that speaks the remote transport connects to it by that URL: Claude Desktop and
claude.ai, ChatGPT, Claude Code, LM Studio, Cursor and the rest. Nothing is
installed beside it and nothing runs on your machine. The endpoint is off by
default; [Which surfaces an instance serves](#which-surfaces-an-instance-serves)
says how to turn it on, and **Connected apps** on the dashboard's **Account**
page (`/account/connected-apps`) is where every app that can act as you is
listed and cut off.

**Connecting by URL.** Press **Connect an app**: the dialog shows the URL with a
copy button. Paste it into the app — in Claude Desktop or claude.ai, Settings ›
Connectors › Add custom connector; in ChatGPT, Settings › Connectors › Create;
in any other client, wherever it adds a remote server. The app registers itself
with Quillet, then opens Quillet in a browser. You sign in the way you always do
— password, GitHub or Google — and land on the **approval page**, which names
the app and the host it will be sent back to, says which account it will act as,
and asks what it may do:

- **Read** — see projects, schemas, documents and files.
- **Write** — create, change and delete documents.
- **Publish** — publish and unpublish documents.

and for how long: 30, 90 or 365 days, 90 chosen. The boxes start ticked as the
app asked; an app that asks for nothing Quillet knows starts at Read alone, so
approving without looking grants the least. **Approve** sends the browser back
to the app with a one-time code, which it trades — with the PKCE verifier only
it holds — for a token of its own; **Deny** sends it back with `access_denied`. Each scope is still bounded by your role in each
project — a viewer's connection cannot write however it was approved — and no
scope reaches an owner's work: settings, members, keys, environments, webhooks
and tokens stay with you. There are **no refresh tokens**: when the connection
expires the app's next call is a 401 and it sends you through the sign-in again.

ChatGPT's connectors and claude.ai's custom connectors are run by their
providers, not by your machine, so they need the instance **reachable over
HTTPS from the internet**. An instance on `localhost` or behind a VPN connects
only from clients running beside it — Claude Desktop, Claude Code, LM Studio.

**Connecting by header.** Some clients take a header instead of opening a
browser. Under **Or mint a token for a header-configured client**, name the
app, tick its scopes and choose its lifetime (the same three, with no "Never" —
that is the Tokens page's, for a terminal), and the dialog shows the bearer once
— `qt_<id>.qs_<secret>`, the token id and the secret joined by a dot — with the
two set-ups that quote it. Claude Code:

```bash
claude mcp add --transport http quillet https://cms.example.com/mcp \
  --header "Authorization: Bearer qt_….qs_…"
```

(`claude mcp add --transport http quillet https://cms.example.com/mcp` without
the header takes the sign-in path instead.) LM Studio, and most clients that
keep their servers in an `mcp.json`:

```json
{
  "mcpServers": {
    "quillet": {
      "url": "https://cms.example.com/mcp",
      "headers": { "Authorization": "Bearer qt_….qs_…" }
    }
  }
}
```

**What an app can do there.** The tools follow the scopes: with **Read**,
`list_projects`, `list_environments`, `list_content_types`, `get_schema`,
`validate_document`, `list_documents`, `search_documents` (drafts included,
matching keys, titles and preview labels), `get_document`, `get_document_versions`,
`get_references`, `get_work_queue`, `list_assets`, `get_asset` and
`list_folders`, plus ChatGPT's own `search` and `fetch`; **Write** adds
`put_document` and `delete_document`; **Publish** adds `publish_documents`,
`unpublish_documents` and `get_publish_impact`. An app is only ever shown the
tools its connection carries. Nothing there registers accounts, signs in with
a password, manages tokens, keys or members, creates projects or environments,
or touches webhooks or imports — those stay on the dashboard, the API and, for
CI, the [Quillet CLI](https://github.com/quilletcms/quillet-cli) with a token
from the Tokens page. Each token has its own budget on `/mcp`
(`MCP_RATE_LIMIT`, 300 calls a minute), answered with a 429 and `Retry-After`.

A connected app's token is held to the same list on the HTTP API: it may call
only the routes flagged `x-connected-app` in `openapi.json` — the reads, the
document writes and publishing — and everything else answers `403` with
`This connection's scopes do not cover that.` A route it may call but a scope it
lacks answers `This needs the content:write scope.` (or whichever is missing).

**On the wire**, `/mcp` is the stateless streamable-HTTP transport: `POST` only
(`GET` and `DELETE` answer `405`), JSON-RPC in the body, and the client must
send `Accept: application/json, text/event-stream` — without it the MCP SDK
answers `406`, which is the first thing to check when a hand-written `curl`
fails. The bearer is checked before any of that, so a `POST` with no token is
always a `401` (a `GET` or `DELETE` is the `405` either way) carrying
`WWW-Authenticate: Bearer resource_metadata="https://cms.example.com/.well-known/oauth-protected-resource/mcp"`,
which is how a client discovers where to sign in.

**Signing an app out.** **Revoke** its connection — the confirmation names it —
and the very next request the app makes is a 401, with no session to wait out;
the API reads `revokedAt` on every request, and `apps/api/test/auth-tokens.e2e-spec.ts`
holds it to that. An app can also disconnect itself through
`POST /api/v1/oauth/revoke`. The connection stays listed with a **Revoked**
badge, as a record of what could act as you, until **Remove** takes it off the
list; a token that still works cannot be removed (`409 not_revoked`), so
revoking is always the first step. As with any token, revoking reaches nothing
the app already did: what it wrote or published while it was live stays, and a
document's versions are where to look.

**A known limitation.** If you are not signed in when an app opens the approval
page, the page sends you to sign in first and brings the request back. An app
whose OAuth `state` looks like a JSON value — `1e3`, `true`, a number of
sixteen digits or more — can find it re-spelled by that round trip, and the app
then refuses the answer as it should. It fails closed, and no client we know of
uses such a state (they use random base64url, hex or UUIDs); signing in to
Quillet before connecting avoids it.

## Configuration

Every variable is read and validated once at boot by
`apps/api/src/config/config.schema.ts`; a bad or missing one crashes the process
with all of the offending names listed, rather than failing on the first
request. [`.env.example`](.env.example) is the authoritative list — a test keeps
the two in step.

| Variable                                | Default | What it does                                                                                                                                                                               |
| --------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                  | `3000`  | Port the API listens on.                                                                                                                                                                   |
| `MONGO_URI`                             | —       | Mongo connection string. Must be a replica set: `sync/bulk` is a transaction.                                                                                                              |
| `REDIS_URL`                             | —       | Sessions, rate limit counters, delivery cache.                                                                                                                                             |
| `REDIS_KEY_PREFIX`                      | `q:`    | What every Redis key begins with. Change it only to share one Redis between installations that must not see each other.                                                                    |
| `SESSION_SECRET`                        | —       | Signs the session cookie; rotating it invalidates every session. At least 32 characters.                                                                                                   |
| `BASE_URL`                              | —       | Where this deployment is reachable.                                                                                                                                                        |
| `LOG_LEVEL`                             | `info`  | `debug`, `info`, `warn` or `error`. One JSON object per line on stdout.                                                                                                                    |
| `BUILD_REVISION`                        | —       | The commit this build came from, for `GET /api/v1/about` and the dashboard's account menu. The Docker image sets it from its `REVISION` build argument; empty means unknown.               |
| `TRUST_PROXY`                           | `0`     | How many proxies sit in front. A hop count, never `true`.                                                                                                                                  |
| `AUTH_RATE_LIMIT`                       | `10`    | Sign-in, registration and provider sign-in attempts per address per window.                                                                                                                |
| `AUTH_RATE_LIMIT_WINDOW_MS`             | `60000` | Length of that window.                                                                                                                                                                     |
| `DELIVERY_RATE_LIMIT`                   | `600`   | Delivery reads per key per window.                                                                                                                                                         |
| `DELIVERY_RATE_LIMIT_WINDOW_MS`         | `60000` | Length of that window.                                                                                                                                                                     |
| `DELIVERY_PREAUTH_RATE_LIMIT`           | `1200`  | Delivery requests per **address** per window, counted before the key is verified. Only as accurate as `TRUST_PROXY`.                                                                       |
| `DELIVERY_PREAUTH_RATE_LIMIT_WINDOW_MS` | `60000` | Length of that window.                                                                                                                                                                     |
| `PROMOTION_RATE_LIMIT`                  | `100`   | Compares, promotions and clones per actor per window — one budget across the three, counted per person or per key. A 20 000-document report is 40 pages to drain and 40 chunks to promote. |
| `PROMOTION_RATE_LIMIT_WINDOW_MS`        | `60000` | Length of that window.                                                                                                                                                                     |
| `KEY_VERIFY_CONCURRENCY`                | `4`     | How many API key verifications may hash at once in one process.                                                                                                                            |
| `JSON_BODY_LIMIT`                       | `10mb`  | Largest request body read. Over it is a 413.                                                                                                                                               |
| `IMPORT_MAX_BYTES`                      | `256mb` | The same, for `POST …/import` alone: an archive's metadata is every version of every document with its body.                                                                               |
| `SHUTDOWN_GRACE_MS`                     | `10000` | How long a shutdown waits for in-flight requests. It also caps how long a reader waits for a variant somebody else is making — see the deployment notes.                                   |

Signing in has a group of its own. Each provider sits behind a switch, and its
three variables are read only while the switch is `on` — so
[`.env.example`](.env.example) ships them filled with placeholders beside `off`.

| Variable                      | Default | What it does                                                                                                                                                                                                            |
| ----------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_REGISTRATION`           | `open`  | `closed` turns sign-up off everywhere: the form, the route, and a provider's first sign-in. Existing accounts keep working, and a provider still signs them in.                                                         |
| `AUTH_GITHUB`                 | `off`   | Sign in with GitHub, `on` or `off`.                                                                                                                                                                                     |
| `AUTH_GITHUB_CLIENT_ID`       | —       | The OAuth App's client id. Read only under `on`.                                                                                                                                                                        |
| `AUTH_GITHUB_CLIENT_SECRET`   | —       | Secret. Read only under `on`.                                                                                                                                                                                           |
| `AUTH_GITHUB_ALLOWED_ORGS`    | —       | Comma-separated organisation logins whose members may sign in. Checked on every sign-in. Read only under `on`.                                                                                                          |
| `AUTH_GOOGLE`                 | `off`   | Sign in with Google, `on` or `off`.                                                                                                                                                                                     |
| `AUTH_GOOGLE_CLIENT_ID`       | —       | The OAuth client id. Read only under `on`.                                                                                                                                                                              |
| `AUTH_GOOGLE_CLIENT_SECRET`   | —       | Secret. Read only under `on`.                                                                                                                                                                                           |
| `AUTH_GOOGLE_ALLOWED_DOMAINS` | —       | Comma-separated Google Workspace domains whose accounts may sign in, matched against the hosted-domain claim; a personal account has none. `*` admits any Google account with a verified address. Read only under `on`. |

Assets have a group of their own. The five `ASSET_S3_*` variables are read
**only** when `ASSET_BACKEND=s3`, and are then required together — under `disk`
they are ignored, which is why [`.env.example`](.env.example) can ship them
filled in for a local MinIO beside `ASSET_BACKEND=disk`.

| Variable                            | Default            | What it does                                                                                                                                                                                                                       |
| ----------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSET_BACKEND`                     | `disk`             | `disk` (a mounted volume) or `s3` (any S3-compatible bucket).                                                                                                                                                                      |
| `ASSET_DISK_ROOT`                   | `data/assets`      | The `disk` root. Relative to `apps/api`, and gitignored. Checked writable at boot.                                                                                                                                                 |
| `ASSET_S3_ENDPOINT`                 | —                  | e.g. `https://fra1.digitaloceanspaces.com`. Read only under `s3`.                                                                                                                                                                  |
| `ASSET_S3_REGION`                   | `us-east-1`        | Spaces ignores it; the SDK requires one. Read only under `s3`.                                                                                                                                                                     |
| `ASSET_S3_BUCKET`                   | —                  | The bucket. Read only under `s3`.                                                                                                                                                                                                  |
| `ASSET_S3_ACCESS_KEY_ID`            | —                  | Secret. Read only under `s3`.                                                                                                                                                                                                      |
| `ASSET_S3_SECRET_ACCESS_KEY`        | —                  | Secret. Read only under `s3`.                                                                                                                                                                                                      |
| `ASSET_S3_FORCE_PATH_STYLE`         | `false`            | `true` for MinIO and most self-hosted stores. Read only under `s3`.                                                                                                                                                                |
| `ASSET_S3_PREFIX`                   | ``                 | Key prefix inside the bucket, no leading slash. Read only under `s3`.                                                                                                                                                              |
| `ASSET_PUBLIC_URL`                  | ``                 | A CDN in front of `/d/v1/*/assets/*`. Must not end in a slash; `BASE_URL` when unset.                                                                                                                                              |
| `ASSET_MAX_BYTES`                   | `25mb`             | The largest single upload. Over it is a 413.                                                                                                                                                                                       |
| `ASSET_PROJECT_QUOTA_BYTES`         | `5gb`              | How much one project may hold; `0` is unlimited.                                                                                                                                                                                   |
| `ASSET_MIME_ALLOWLIST`              | see `.env.example` | Comma-separated media types an upload may _sniff_ as. The declared type is never trusted.                                                                                                                                          |
| `ASSET_IMAGE_WIDTHS`                | `320,…,2560`       | The `w=` values a variant may be asked at. Anything else is a 422.                                                                                                                                                                 |
| `ASSET_UPLOAD_RATE_LIMIT`           | `60`               | Uploads per actor per window.                                                                                                                                                                                                      |
| `ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS` | `60000`            | Length of that window.                                                                                                                                                                                                             |
| `ASSET_TRANSFORM_CONCURRENCY`       | `4`                | How many images this process scales and re-encodes at once. A memory ceiling: past it a variant request is 503 with `Retry-After`, rather than the process running out of memory. Raise it only with the container's memory limit. |

Webhooks have a group of their own. `WEBHOOK_SECRET_KEY` is the only one with
no default, and the only one whose absence stops the process.

| Variable                         | Default | What it does                                                                                                                                   |
| -------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEBHOOK_SECRET_KEY`             | —       | **Required.** 32 bytes, base64 (`openssl rand -base64 32`). Encrypts webhook secrets at rest. Losing it means every webhook has to be rotated. |
| `WEBHOOK_ALLOW_HTTP`             | `0`     | `1` accepts `http://` webhook URLs. Local development and the test suites; never in production.                                                |
| `WEBHOOK_ALLOW_PRIVATE_NETWORKS` | `0`     | `1` lets a webhook reach private, loopback and link-local addresses — a consumer in the same cluster, and the suites.                          |
| `WEBHOOK_TIMEOUT_MS`             | `10000` | How long one delivery attempt waits for the whole response.                                                                                    |
| `WEBHOOK_RATE_LIMIT`             | `60`    | Deliveries per minute per webhook; the rest wait for the next minute.                                                                          |
| `WEBHOOK_WORKER`                 | `1`     | `0` keeps this process from running the delivery loop.                                                                                         |

Which surfaces a process serves, and the MCP endpoint's settings, have a group
of their own. The switches take `on` or `off`, as `AUTH_GITHUB` does, and at
least one must be `on` or the process refuses to start;
[Which surfaces an instance serves](#which-surfaces-an-instance-serves) says
what each combination is for.

| Variable                   | Default    | What it does                                                                                                                                                                                                                                        |
| -------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVE_API`                | `on`       | The management and delivery APIs (`/api/v1/*`, `/d/v1/*`), the OAuth authorization-server routes and their `.well-known` document, and `/api/v1/about`. Off, `/api` and `/d` answer the API's JSON 404.                                             |
| `SERVE_DASHBOARD`          | `on`       | The dashboard at `/` and its SPA fallback, when a build is present at `DASHBOARD_DIST`.                                                                                                                                                             |
| `SERVE_MCP`                | `off`      | The MCP endpoint at `/mcp` and its protected-resource `.well-known` documents. Off, both answer 404.                                                                                                                                                |
| `MCP_ISSUER_URL`           | `BASE_URL` | The origin `/mcp` sends an app to for sign-in and approval. Set it on an MCP-only instance, to the instance that serves the API and the dashboard. A bare origin — a path, query or fragment stops the boot. Empty is unset.                        |
| `MCP_RESOURCE_URLS`        | —          | Comma-separated `/mcp` URLs of this installation's other hosts, which the sign-in accepts as the place a token is for. `<BASE_URL>/mcp` is always accepted. Each must be an http(s) URL whose path is exactly `/mcp`; anything else stops the boot. |
| `MCP_RATE_LIMIT`           | `300`      | Calls one token may make to `/mcp` per window. Over it is a 429 with `Retry-After`.                                                                                                                                                                 |
| `MCP_RATE_LIMIT_WINDOW_MS` | `60000`    | Length of that window.                                                                                                                                                                                                                              |

The OAuth registration, token and revocation endpoints share `AUTH_RATE_LIMIT`
per address with sign-in. Hosted connectors — claude.ai's and ChatGPT's — call
those endpoints from their vendor's addresses rather than from each person's,
so an operator onboarding many people at once may want to raise
`AUTH_RATE_LIMIT`. The authorization code's 120 seconds and the token check's
60-second cache are constants, not settings.

Turbo runs tasks in strict environment mode, so anything the API reads also has
to appear in `globalPassThroughEnv` in `turbo.json` to survive `npm run dev` at
the root. A test enforces that too.

## Deployment notes

**Run `npm run migrate` before new pods take traffic.** `autoIndex` is off in
production, so the indexes are built by that job rather than by whichever pod
happened to serve the first write — an index that arrives late is an index that
was _not there_ for the writes before it, and a unique constraint accepting the
duplicate it existed to refuse leaves a row no later build can remove. The job
is `syncIndexes()` over every model: it creates what is missing, drops what the
schemas have stopped declaring, and does nothing when the two already agree, so
running it on every deploy is safe. On Kubernetes it is a Helm `pre-upgrade`
hook; its output is one JSON line per collection and a non-zero exit if
anything failed, which is what should stop the rollout. A failure's last line
is `{"event":"migrate.failed", …}` with the reason, on standard error. It
reads the configuration and looks for Mongo before it boots anything:
a wrong variable is named at once, and a Mongo it cannot reach is tried three
times, ten seconds each, with a `{"event":"mongo.unreachable", …}` line after
each failed attempt, so the job gives up in under forty seconds with its reason
in the log, well inside the two minutes the chart allows it. It also **reports any
environment named `assets`**, which the delivery API now reserves, and names the
one route each such environment loses — `/d/v1/{project}/assets/list`, and that
alone: `/d/v1/{project}/assets/content/{key}` still reaches the environment. The
job reports rather than acts, because no rename exists: an owner who wants the
key back has to delete the environment and its documents and recreate it under
another name, which is not a decision a migration should take.

**Put `TRUST_PROXY=1` behind an ingress.** Rate limiting is per client address,
and the address is read from `X-Forwarded-For` by counting back exactly this
many hops. Left at `0` behind a proxy, every request appears to come from the
proxy and they all share one budget. Set to more than the number of proxies
actually in front, a caller can prepend an address of its own choosing and get a
fresh budget per request. It is a hop count and never `true` for that reason.

**Rate limits.** Authentication is limited per address — 10 attempts a minute by
default — and delivery per key, at 600 reads a minute, because a browser SDK's
readers all share one key. Both counters live in Redis; if Redis is unreachable
the request is refused with a 503 rather than admitted uncounted.

**Body limit.** `JSON_BODY_LIMIT` defaults to `10mb`, which is sized for
`sync/bulk`: one push carries up to 500 documents. A body over the limit comes
back as `413` with `{"error":"payload_too_large","message":"…"}`, which a client
should treat as "split the batch and retry" rather than as a failure. One route
has a ceiling of its own: `POST …/import` reads up to `IMPORT_MAX_BYTES`
(`256mb`), because an archive's metadata is every version of every document with
its body. It is raised for that route rather than for the whole API — a body
limit is a denial-of-service control, and raising it everywhere so that one
endpoint can work gives every other endpoint the same allowance. An ingress in
front of the API needs the larger number on that path.

**Asset storage.** `ASSET_BACKEND=disk` writes under `ASSET_DISK_ROOT`, and every
replica must see the same directory — a `ReadWriteMany` volume, or exactly one
replica; two pods on two `ReadWriteOnce` volumes are two halves of a library
that each answer 404 for the other's files. `s3` writes to a **private** bucket
that the API alone reads: the API is the origin for every byte, and a CDN goes
in front of _it_ as `ASSET_PUBLIC_URL`, never in front of the bucket — variants,
the SVG `Content-Security-Policy`, the conditional and range handling and the
id-based URL are all the API's and none of them exists at the bucket. The store
is checked once at boot and the process refuses to start with the reason if it
cannot be used; a store that goes away afterwards answers `503` with
`Retry-After` from the asset routes and leaves everything else working.

`ASSET_SIGNING_SECRET` (optional) overrides the key that signs private files'
URLs, which is otherwise derived from `SESSION_SECRET`. Rotating either
invalidates every outstanding signed URL at once; setting this one lets you do
that without logging anybody out.

**A CDN in front of `/d/v1/*/assets/*` will not serve private files.** Their
bytes go out as `private, max-age=<seconds left on the token>`, so every request
for one reaches the API. That is deliberate — an edge is the one copy this API
cannot reach, and bytes cached there could outlive the permission to read them
— but it is a capacity note for any deployment where private files are hot.

**Memory and `/tmp`.** One transform of a 50-megapixel image holds roughly
200 MB inside `sharp`, and `ASSET_TRANSFORM_CONCURRENCY` (default 4; the chart sets 2 to fit its `768Mi`
limit) of them can
run at once per process — so the container's memory limit and that number have
to be set together, and raising one without the other is how a pod dies of the
burst the 503 exists to refuse. Uploads and transforms also spool through
`os.tmpdir()`: at most one file of `ASSET_MAX_BYTES` per upload in flight, plus a
source and an output per transform. A writable `/tmp` with room for that is a
requirement, not a detail — a read-only root filesystem needs a writable volume
mounted there.

**The variant wait and the drain are one setting.** A reader asking for a
variant another replica is already making waits for it rather than decoding the
same image again, and it will wait up to `SHUTDOWN_GRACE_MS` less two seconds —
8 s at the default, capped at 20 s however high the grace period goes. That is
deliberate: a pod that closes mid-wait hands the reader a dropped connection,
where waiting inside the drain gets it either the image or a `503` with
`Retry-After` it can act on. A deployment serving very large originals — where a
single AVIF encode has been measured at about 7.5 s — should raise
`SHUTDOWN_GRACE_MS` (and the orchestrator's termination grace period with it)
rather than accept an 8 s ceiling. Note the residue: the cross-replica lock
lives for 30 s, so a replica replaced mid-transform leaves a lock nobody holds,
and readers of that one variant take `503`s until it expires.

**What a waiter costs, and why it is Redis you watch.** Each waiting reader
polls every 250 ms, and every turn is one store `HEAD` _and_ one Redis
`SET NX` — re-attempting the lock is what makes exactly one waiter replace a
winner that died, rather than all of them at once. Over a full 20 s budget that
is roughly 80 of each per waiter, so forty readers arriving together on one cold
variant is about 3 000 store `HEAD`s and 3 000 Redis commands inside those 20 s.
The object store is per-deployment; Redis is the single dependency every route
here shares, so that is the half to size for. The bound is narrow in practice —
the variant set of an asset is `(widths + 1) × 4` and warms itself on first use,
so nobody can keep one cold — and the public bytes route carries no rate limit
of its own, which is the trade: one transform per variant however many readers
ask, paid for in poll traffic rather than in CPU.

**Body size at the edge follows `ASSET_MAX_BYTES`, not `JSON_BODY_LIMIT`.** An
upload is 25 MB by default against a 10 MB JSON limit, so whatever bounds request
bodies in front of the API — an ingress, a load balancer, a reverse proxy — has
to be raised to the larger of the two, or an upload is cut at the edge and the
caller never sees the API's own 413.

**Backups.** Mongo holds an asset's metadata and the volume or the bucket holds
its bytes. Restore both **from the same moment**: a database ahead of the bytes
leaves rows whose files are missing, which is a 404 on that asset and nothing
worse, while bytes ahead of the database leaves files nothing references — dead
weight no delete will ever reach, because a delete works from the row.

**The two probes are not interchangeable.** `/readyz` is the one that decides
whether traffic arrives — on Kubernetes, failing it removes the pod from the
Service's endpoints — so it is the one a shutdown fails. `/healthz` is the one
whose failure means _restart this container_, so it answers 200 for as long as
the process is running, a drain included; wiring a liveness probe to a URL that
fails during shutdown has the kubelet kill the pod in the middle of the requests
it is politely finishing. Point `livenessProbe` at `/healthz` and
`readinessProbe` at `/readyz`, and at nothing else.

**Graceful shutdown.** On `SIGTERM` or `SIGINT` the process, in order: answers
`/readyz` with `503` and `{"status":"shutting_down"}` so the load balancer stops
choosing it, stops accepting new connections, waits up to `SHUTDOWN_GRACE_MS`
for the requests already in flight, and only then closes Mongo and Redis. Each
phase is one JSON log line. Keep `SHUTDOWN_GRACE_MS` below the orchestrator's
own termination grace period, or the `SIGKILL` lands mid-drain.

The listening socket closes as soon as the drain starts, so a probe opening a
_new_ connection after that gets a refusal rather than the 503. Both stop a load
balancer routing, but a refusal is not what an endpoint controller is watching
for, so a `preStop` sleep of a second or two is still the way to give it time to
notice the pod has gone unready before the socket goes away:

```yaml
lifecycle:
  preStop:
    exec: { command: ['sleep', '2'] }
livenessProbe:
  httpGet: { path: /healthz, port: 3000 }
readinessProbe:
  httpGet: { path: /readyz, port: 3000 }
terminationGracePeriodSeconds: 30 # > SHUTDOWN_GRACE_MS + preStop
```

**Behind a CDN.** Delivery responses carry `Cache-Control` with a longer
`s-maxage` than `max-age`, and `Vary: Authorization` — two projects' keys
address the same URL shape, so a shared cache that ignored the credential would
serve one project's content to another's readers. Publishing invalidates
Quillet's own Redis cache; an edge cache in front expires on its own.

**Serving the dashboard.** The API serves `DASHBOARD_DIST` at `/`, with every
unknown path answering `index.html` so the dashboard's own routes survive a
reload — one origin for the app and the API it calls, which is what lets the
session cookie work with no CORS at all. `/api`, `/d`, `/healthz` and `/readyz`
are excluded from that fallback, so a mistyped API path still comes back as this
API's JSON 404. Hashed assets under `/assets/` are served `immutable` for a
year and `index.html` as `no-cache`, so a deploy reaches a returning browser on
its next request. `DASHBOARD_DIST` defaults to `apps/dashboard/dist` (relative
paths are resolved against `apps/api`, not the working directory) and the Docker
image sets it explicitly. A missing directory is not an error: the API then
serves the API only, and says so in one log line at boot —
`dashboard.disabled: no dashboard build at …`.

**CORS.** Only `/d/v1` answers cross-origin requests, from any origin, `GET`,
`HEAD` and `OPTIONS`, with no credentials — that is what lets a browser SDK on a
customer's domain use a delivery key. The management API deliberately sends no
CORS headers at all: it authenticates with a cookie the browser attaches by
itself.

**Webhooks.** `WEBHOOK_SECRET_KEY` is new and **required**: an upgrade has to
add it — `openssl rand -base64 32` into the Secret — or the pod fails at boot
with the variable named, which is how every missing variable fails. Losing the
key later leaves every webhook unable to sign; the fix is a rotate per webhook.
The API pods now open outbound connections to whatever owners configure: a
cluster with a default-deny egress policy needs to allow TCP 443 from the API
pods, and the chart adds no `NetworkPolicy` because it never has. Every replica
runs the delivery loop and a Redis lease makes one of them the poller — one key,
`wh:leader` under `REDIS_KEY_PREFIX`, as every other key this process writes;
held for 30 s and renewed every 10 s. A rollout hands
it over at once because the shutdown hook releases it, and within 30 s if a
leader dies. Eight deliveries are in flight per process, each reading at most
1 MB, so nothing moves the chart's memory limit; a dead endpoint costs one slot
for ten seconds per attempt, six times across the 14 h 36 m the schedule spans,
and is paused after twenty consecutive failed attempts. `npm run migrate` builds the four indexes of
`webhook_deliveries` — the 30-day TTL included — and the one of
`webhook_subscriptions` before new pods take traffic; nothing is backfilled.
Consumers refuse a signature timestamp more than five minutes off, so the pods
need NTP-correct time, which every cluster has — said here so nobody debugs a
401 for an hour.

### Which surfaces an instance serves

One image serves three surfaces — the APIs, the dashboard and the MCP endpoint —
and `SERVE_API`, `SERVE_DASHBOARD` and `SERVE_MCP` decide which of them a given
process answers for. They are fixed for the life of the process, and the boot
line names what it serves: `Listening on … — serving api, dashboard, mcp`. The
modules load whatever the switches say, so a publish through an MCP tool reaches
the same listeners — webhooks, the search index — as one from the dashboard; a
surface that is off is a gate, answered with the API's JSON 404, never an HTML
page or a hang. `/healthz` and `/readyz` are served whatever the switches say,
so the Docker `HEALTHCHECK` and the chart's probes keep working.
`WEBHOOK_WORKER` is the fourth role switch and keeps its `0`/`1` values.

- **API and dashboard, no MCP** — the default, and what every installation
  before the MCP work ran.
- **All on** — the single instance with MCP added: one origin for the API, the
  dashboard, the approval page and `/mcp`. Set `SERVE_MCP=on` and nothing else.
- **API only** (`SERVE_DASHBOARD=off`, `SERVE_MCP=off`) — public replicas behind
  the delivery and management routes, with no dashboard bytes, no `/mcp` and
  nothing an employee tool needs. The OAuth routes are part of the API, but an
  app is only sent to them by an instance whose `/mcp` names this one as its
  issuer.
- **MCP only** (`SERVE_API=off`, `SERVE_DASHBOARD=off`, `SERVE_MCP=on`) — an
  endpoint for assistants alone. It verifies tokens against the shared database
  and runs its tools in process, and it names `MCP_ISSUER_URL` — which must be
  set, to the full instance — as where to sign in, because the approval page
  and the token endpoint live there. List this instance's `/mcp` URL in the full
  instance's `MCP_RESOURCE_URLS`, so a token issued there is accepted here.
- **Dashboard only** (`SERVE_API=off`, `SERVE_MCP=off`) — static files whose
  API calls go to `/api/v1` on their own origin, so it works only behind a proxy
  that routes `/api` and `/d` to an instance that serves them. Allowed, and
  rarely what you want.

**Two deployments: public API, internal everything.** The pattern the switches
exist for is one installation split in two, both pointed at the same Mongo and
the same Redis, and the same bucket for files. A public deployment, scaled out,
faces the internet with `SERVE_DASHBOARD=off` and `SERVE_MCP=off`. An internal
one, behind an internal ingress, runs everything — the dashboard, the approval
page and `/mcp` — for the people who edit. Sessions, tokens and rate-limit
counters live in the shared stores, so a token issued by either is good on
both, and a revocation on either is refused by both at the next request.
claude.ai's and ChatGPT's connectors are the exception to "internal": they
call from the vendor's cloud, so they need `/mcp` reachable over public HTTPS,
with the issuing instance's `/api/v1/oauth/*` endpoints. The chart's README spells the two releases out.

### The Docker image

`docker build -t quillet:local .` produces one image carrying every surface:
the management API, the delivery API, the dashboard the API serves at `/`, and
the MCP endpoint at `/mcp` once `SERVE_MCP=on`. It builds from source on `node:26-alpine` — one `npm ci` for the
workspace, then Vite's build and Nest's — and the runtime stage keeps only the
production dependencies, runs as the unprivileged `node` user, and listens on
port 3000. Its `HEALTHCHECK` polls `/healthz`. Pass `--build-arg REVISION=$(git
rev-parse HEAD)` and the image reports that commit beside its version at
`GET /api/v1/about` and at the bottom of the dashboard's account menu, which is
how the release workflow builds it; without it the version alone is reported.

Three commands come out of it. Two run every deployment, and the migration is
the one that runs first:

```bash
# The index migration, which has to finish before new pods take traffic.
docker run --rm --env-file deploy.env quillet:local \
  node apps/api/dist/.scripts/scripts/migrate.js
# The process itself. `node apps/api/dist/main.js` is the image's default
# command, so it is spelled out here only to say what runs.
docker run --rm --env-file deploy.env -p 3000:3000 quillet:local \
  node apps/api/dist/main.js
```

The third is run by hand, inside a running container:
`node apps/api/dist/.scripts/scripts/admin.js` with `user create` or
`user set-password`, the account commands under **Closing registration** above.

A `.env` written for a checkout will not do as `deploy.env`: a container cannot
reach a Mongo or a Redis on the host's `localhost`. `scripts/image-smoke.sh` has
the spelling that works on this machine.

Only `NODE_ENV=production`, `PORT=3000` and
`DASHBOARD_DIST=/app/apps/dashboard/dist` are baked in; everything else under
Configuration above is read from the environment at run time, so one image runs
in every environment. `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`,
`BASE_URL` and `WEBHOOK_SECRET_KEY` have no defaults and the process refuses to
start without them.

`./scripts/image-smoke.sh` is the proof that it works: it builds the image, runs
it against the compose services, and exercises every surface — both probes, the
dashboard and its SPA fallback, the migration, and a register, publish and
delivery read round trip, which is also what proves argon2's musl build loads
under this libc — and `sharp`'s, because the smoke uploads a PNG and asks for a
WebP variant of it. It also posts a webhook URL at a private address and asserts
the 422, so the egress guard is proved in the image and not only in the suites,
and runs with `SERVE_MCP=on` to fetch both `.well-known` documents and see `/mcp`
answer an unauthenticated `POST` with the `401` and its `WWW-Authenticate`
challenge.
Local only, and deliberately not part of `npm test`: it wants Docker and the
compose services rather than a test harness.

It **counts its own assertions** and refuses to report success unless it made
exactly as many as `EXPECTED_CHECKS` says. `set -e` catches a check that fails; nothing caught the script
reaching its final line having skipped them, which is how it stayed silently
broken for weeks after a locale rule change stopped project creation and every
step below it. A count is the one guard a script cannot satisfy by asserting
nothing. Add a check, raise `EXPECTED_CHECKS` with it.

**`docker build` targets the host's architecture.** A DigitalOcean node pool is
`linux/amd64`: build with `docker build --platform linux/amd64 -t quillet:local .`
and re-run `./scripts/image-smoke.sh` against that image (emulated, slow) before
pushing to a registry. The smoke passes `PLATFORM` through, so
`PLATFORM=linux/amd64 ./scripts/image-smoke.sh` builds and gates the image the
cluster will actually pull — which is the run that proves argon2's `linux-x64`
prebuild resolves, rather than the `arm64` one an Apple Silicon build loads.

### The Helm chart

`charts/quillet` deploys that image. Mongo and Redis are external by default —
a managed database and a managed cache, pointed at by URI — because that is how
it runs on DOKS; optional Bitnami subcharts stand a self-contained evaluation
install up instead. The whole minimal values file is four keys:

```yaml
image: { repository: registry.example.com/quillet, tag: '1.1.1' }
ingress: { enabled: true, host: cms.example.com }
config:
  baseUrl: https://cms.example.com
existingSecret: quillet-secrets # MONGO_URI, REDIS_URL, SESSION_SECRET, WEBHOOK_SECRET_KEY
```

```bash
helm dependency build ./charts/quillet
helm install quillet ./charts/quillet -f values.yaml
```

The chart is the Deployment notes above written down: a startup probe and
liveness on `/healthz` and readiness on `/readyz`, a `preStop` sleep under a
termination grace period wider than `SHUTDOWN_GRACE_MS`, `TRUST_PROXY=1` because
there is an ingress in front, an ingress `proxy-body-size` derived from
`ASSET_MAX_BYTES` plus the 64 KiB the app allows an upload's envelope, the largest body the app
accepts outside a project import, so neither an upload nor a `sync/bulk` push is cut at the edge, and the index migration as a `pre-install`/`pre-upgrade`
hook whose failure stops the rollout. Secrets are an `existingSecret` reference
by default and never reach the ConfigMap; a `config` change rolls the pods
through `checksum/config`, and so does a change to a Secret the chart itself
renders — but an `existingSecret` carries no checksum, so after rotating one run
`kubectl rollout restart deploy/<fullname>` or the pods keep the old value. `charts/quillet/README.md` has the values table
and the upgrade notes.

Two scripts check it. `./scripts/chart-check.sh` lints the chart and renders it
in the shapes that matter — minimal values, inline secrets with autoscaling, a
render that must fail for want of a secret, the evaluation install, the role
switches both at their defaults and as an MCP-only release, and the values of a
release older than the startup probe — and asserts each of those contracts. It
proves what the chart renders, never what a cluster does with it: it contacts no
cluster, so it is safe to run anywhere, and it wants only `helm` and the network
to fetch the subcharts. CI runs it on every pull request and push to main.

`./scripts/chart-install-smoke.sh` proves the rest: that the hooks, the probes
and the image agree. It installs the chart with an image already built (`TAG`,
default `quillet:local`) into a throwaway kind cluster beside a one-member
replica set and a Redis, upgrades it, makes and recovers an account with
registration closed, and deletes the cluster. It wants docker, kind, kubectl and
`helm`, and is not part of `npm test`. A first install once timed out on a hook
every render showed as correct, which is why a release waits on this one too:
CI's `image` job runs the image smoke and then this, on a release tag or a
manual run.

## The OpenAPI contract

`openapi.json` at the root is generated from the route decorators and committed.
It is what the SDK and CLI generate their types from, so a test compares the
committed file against a freshly built document byte for byte: change a route
and `npm run openapi` is part of the change.

### What changed for clients in the v1 follow-ups

Three of these need a client change. The rest are additive, or are refusals of
things that used to be accepted silently.

**Needs a change.**

- **`GET …/versions/{key}` answers an object, not an array.** `{ items, nextCursor }`,
  newest first, keyset on the version number, `limit` 1–100 (default 50). Bodies are
  omitted unless you send `?bodies=1` — a document edited daily for a year used to answer
  a year of bodies to draw a list of dates.
- **`fields` may carry the key `_form`.** A 422 about the body as a whole — an empty array,
  a scalar where an object belongs — has no field to sit under. It used to be dropped, so
  the refusal named nothing at all. Place it where you place a form-level message.
- **A translation is validated against its resolved body.** Saving or publishing a non-default
  locale measures this locale's fields merged over the default locale's, which is what
  delivery serves. An empty translation under a schema with a required field is now accepted;
  one that sets that field to the wrong type is still refused, worded
  `Inherited from <locale>: …` when the offending field came from the default locale.

**Additive, and safe to ignore until you want them.**

- `ProjectView.role` — the caller's own role, `null` for an API key. No more `GET /members`
  to find out what to offer.
- `PUT …/documents/{key}` accepts `If-Match: W/"<contentHash>"`. Present and stale: 409
  `conflict`, nothing written. Absent: exactly as before. The hash covers the content only,
  so a client resolving a conflict re-reads the document to compare the metadata — a title
  or a schema binding changed by somebody else passes an `If-Match` that matches.
- `GET /d/v1/{project}/{env}/list` carries `folder` — the listed prefix's own published
  `_index` as `{ title, description, order }`, or `null`. `folders[]` still describes only
  what is _below_ the prefix.

**Refused, or answered differently, where it used to pass.**

- Bounds that refuse what was previously accepted silently: `settings` over 64 KB (422),
  an `x-request-id` outside `^[A-Za-z0-9._-]{1,128}$` (ignored, a UUID is minted), a
  `sync/diff` `hash`/`lockHash` that is not 64 lowercase hex characters (422), and a
  `sync/bulk` naming one `key`+`locale` twice in the same half of the call (422).
- `DELETE …/documents/{key}` settles the folder's `syncSource` before it looks for the
  document, so an actor the folder refuses hears 403 whether or not the key exists. A
  client that read the 404 as "already gone" now reads a 403 as "not yours to delete".
- `sync/bulk` reports `updated` for a write that brings a deleted key back, even when the
  bytes are unchanged and no version is appended — a lock file that recorded `unchanged`
  would say nothing about a document that had just started being served again.
- `publish` refuses with a 500 `internal` when a document's current version has gone
  missing, rather than publishing an empty page. That is corruption, and the key is logged.
- The dashboard's SPA fallback no longer answers for files: an unknown path whose final
  segment contains a dot answers `404 { "error": "not_found", "message": "No such file." }`
  rather than `index.html`. Paths under the dashboard's own routes (`/p/…`, `/projects/…`,
  `/login`, `/register`, `/`) are unaffected, dotted document keys included.

The rest of the diff in `openapi.json` is description: the 304 responses now name the
headers they carry, `publish` and `unpublish` say that a document named twice is one
target, and a no-op save says it discards the `message` sent with it. None of those is a
change in behaviour — they were true before and undocumented.

### What changed for clients in the locales and environments work

**Additive.**

- `GET /api/v1/locales` — the catalogue: `{ items: [{ tag, name, nativeName, direction }] }`,
  alphabetised by tag, every entry a language _and_ a region. Any session or key may read
  it; `Cache-Control: public, max-age=3600` and a strong `ETag` (304 on `If-None-Match`),
  which is safe because the route strips the session cookie it would otherwise re-issue.
- `GET …/environments/{env}` — one environment with `documents` (live, folder `_index`
  metadata excluded) and `keys` (unrevoked) counts.
- `DELETE …/environments/{env}` — owners, session only; removes the environment, its
  documents and versions, revokes its keys, retires the delivery cache for it, and answers
  `{ deleted: { documents, versions, keys } }` — where `documents` counts every row removed,
  soft-deleted ones and `_index` metadata included, so it can exceed what the `GET` counted.
  the default environment is a 422 on `env`.

**Refused where it used to pass.**

- `POST /projects` refuses a `locales[]` entry or `defaultLocale` outside the catalogue
  with a 422 on `locales.N` / `defaultLocale`: "Choose a locale from the list." A bare
  language tag is one of those now — `en` is not a locale, `en-US` is. `PATCH` applies the
  same rule to tags being _added_; a tag the project already holds survives.
- `PATCH /projects/{project}` refuses to remove a locale that still has live documents in
  any environment with 409 `{ error: 'in_use', message, usedBy: [{ env, key }] }` — the
  same code as a referenced document's refusal, a different `usedBy` shape (documented as
  `LocaleInUse`). Nothing is changed.

### What changed for clients in the editorial-confidence work

- `GET /api/v1/projects/{project}/envs/{env}/publish-impact/{key}?locale=` answers what
  `publish` would do to that document without doing it: the version that would go live, the
  live documents whose published body inlines the key (two hops), the locales served by
  fallback, and the exact `problems` a publish would refuse with — the 422's `fields`,
  keyed without the `documents.N.` prefix, and empty when the publish would go through.
  Read-only; needs `content:publish`, as the publish itself does.
- `GET /api/v1/projects/{project}/envs/{env}/translations/{key}` answers, for every project
  locale, whether the key exists there and which translatable fields it still inherits,
  measured on drafts. Read-only; needs `content:read`.

### What changed for clients in the shared-media work

- `POST /api/v1/projects/{project}/assets` answers **409** `visibility_mismatch`
  — `{ error, message, requestedVisibility, asset }`, where `asset` is the existing
  `AssetView` — when the bytes are already in the project with the other visibility **and**
  the upload sent a `visibility` part. Nothing is stored and the existing file is unchanged.
  An upload that sends no `visibility` keeps today's 200 with the existing asset.
- An asset pointer in a document body may carry `alt`, `caption` and `decorative` beside
  `$asset`. Absent `alt` inherits the file's own description, `alt: ""` is an explicit empty
  for that use, and `decorative: true` makes the effective description empty. Any other key
  still means the object is not a pointer. The three are refused at their own path —
  `content.<path>.alt` — when they hold the wrong kind of value.
- `InlinedAsset` gains `caption: string | null` and `decorative: boolean`, and its `alt` is
  now the description _that use_ resolved to rather than the file's. A body that writes only
  `{ "$asset": "<id>" }` is unaffected: it still resolves to the file's own description.
- The generated `Asset` type's stored half is
  `{ $asset: string; alt?: string; caption?: string; decorative?: boolean }`, and
  `ResolvedAsset` gains the two new fields.

### What changed for clients in the publishing-polish work

- **The summary follows what is live, not what is being drafted.** Every document row
  carries `publishedRefs[]` — the keys its published version points at, written by the
  publish from the row's own `refs[]` and cleared by the unpublish — and both the
  publish-impact summary and the delivery cache's invalidation read it. A page whose draft
  dropped a reference its live version still holds is listed, and is purged on publish,
  where before it was silently missing from both. `apps/api/scripts/migrate.ts` back-fills
  rows that were already live; the back-fill reads `{ "$ref" }` pointers only, so a row
  whose live body reaches a document through a _link_ gets that target on its next publish.
- **`PublishImpactView` says where it stops.** `affectsLimit` (200 documents per level) and
  `affectsDepth` (two levels) travel on the answer, so a client labels the bound it is
  actually subject to instead of restating a constant. `blockers[]` carries each refusal as
  `{ path, message, target }` beside the unchanged `problems` map — `target` is the key the
  refusal is about, or `null` when it is about the body itself.
- **`POST …/publish` accepts a `version` per entry.** It is a precondition, not a choice of
  what to publish: named, and the draft has moved past it, the whole batch is refused with
  409 `{ error: 'conflict', message }` inside the transaction and before any write, naming
  every stale entry and both version numbers. A caller that names no version publishes
  whatever is current, exactly as before. `POST …/unpublish` has no such field.

### What changed for clients in the work-queue work

- `POST /api/v1/projects/{project}/envs/{env}/translations/{key}/review?locale=` records
  that a translation was read beside its source. The body is
  `{ sourceVersion, version }` — the two version numbers the reviewer actually looked at —
  and both are verified inside the write's own transaction, so a save landing in between
  is a 409 (`The source changed while you were reviewing. Refresh and look again.`, or the
  translation's equivalent) rather than a reviewed state nobody looked at. The default
  locale cannot be reviewed: it is what translations are reviewed against, and asking is a
  422 on `locale`. Nothing is published and no version is appended; the answer is the whole
  `TranslationsView`. Needs the editor role and `content:write`.
- `TranslationStatus` gains `review`, a `ReviewStatus` or `null` — null for the default
  locale and for a locale with no row. It says whether another look is needed and why:
  `never`, `source-changed`, `translation-changed`, `source-removed`,
  `source-locale-changed`, most fundamental first. Version numbers rather than content
  hashes, so a metadata-only save cannot flag a review and a screen can say "reviewed
  against v3; the source is v5 now". Any source _content_ change flags, a restore of an
  earlier version included: conservative on purpose, and the reason is reported so it can
  be dismissed in one action. Measured on drafts, like the completeness beside it.
- `GET /api/v1/projects/{project}/envs/{env}/work-queue?view=&prefix=&locale=&schema=&limit=&cursor=`
  finds unfinished work across an environment, one `view` at a time: `unpublished`,
  `missing`, `partial`, `needs-review`. Every row is one locale of one key and carries
  completeness, review and publication as separate facts. `schema` filters on the component
  in force for the key. Folder `_index` documents and `_schemas/` components never appear.
  The work is bounded rather than stored: one request scans at most 500 distinct keys —
  `scanned` says how many — and returns at most `limit` matches (1–200, default 100), and
  `nextCursor` is where the **scan** stopped rather than where the matches stopped. So a
  page with no items and a cursor is a normal answer: follow `nextCursor` until it is null.
  Read-only; needs `content:read`.

### What changed for clients in the sign-in work

- `GET /api/v1/auth/options` (`auth.options`) is new, public and cheap:
  `{ registration: "open" | "closed", github: boolean, google: boolean }`. The
  dashboard draws the sign-in page from it.
- `POST /api/v1/auth/register` answers `404 not_found` with
  `Registration is closed.` while `AUTH_REGISTRATION=closed`, before reading
  the body (403 until 1.1.1).
- `GET /api/v1/auth/github`, `/github/callback`, `/google` and
  `/google/callback` are new browser-navigation routes: each answers `302`,
  never JSON, and `404` while its provider is off. A refused callback lands on
  `/login?error=<code>&provider=<name>`; the codes are `oauth_state`,
  `oauth_denied`, `oauth_no_email`, `oauth_not_member`, `oauth_no_account`
  (since 1.1.1: no account yet while registration is closed) and
  `oauth_failed`.
- `UserView` is unchanged.

### What changed for clients in the personal-token work

- `GET`, `POST /api/v1/auth/tokens` and `DELETE /api/v1/auth/tokens/{id}`
  (`auth.tokens`, `auth.createToken`, `auth.revokeToken`) are new and session
  only: a request carrying a token or an API key is refused with `403`, because
  a credential that could mint its own successor could outlive being revoked.
  `POST` takes `{ name, expiresIn?: "30d" | "90d" | "365d" | null }` and answers
  `MintedPersonalTokenView` — the only response that ever carries the `secret`.
- The `basic` security scheme now also accepts `tokenId:secret`. A token
  authenticates against the management API as the person who minted it; `/d/v1`
  is unchanged and takes delivery keys only.
- `GET /api/v1/auth/me` answers `MeView` rather than `UserView`, and `MeView` is
  a union discriminated on `kind`. A person is
  `{ kind: "user", id, email, name, via: "session" | "token" }` — today's shape
  plus the two new fields — and a `cli` API key is
  `{ kind: "key", keyId, name, project, env, scopes }`, where `project` is the
  slug and `env` is the environment's key or `null`. The route used to be
  session-only, so a key got a 401; it now names any credential, which is what
  a CLI needs to print "who am I" and to check a credential before storing it.
  A `delivery` key is refused with the 403 the management API gives it
  everywhere. `login` and `register` still answer `UserView`: `kind` and `via`
  describe the credential a request arrived with, and `register` signs nobody
  in.
- `POST /api/v1/auth/logout` accepts a token or a key and answers `204` without
  doing anything: there is no session behind either to end.

### What changed for clients in the MCP work

**Additive, and safe to ignore until you want them.**

- A personal token is also accepted as `Authorization: Bearer qt_<id>.qs_<secret>`
  — the token id and the secret joined by a dot, split at the first one — beside
  HTTP basic, which is unchanged. The bearer is what OAuth issues and what
  `/mcp` takes; the management API accepts either.
- `POST /api/v1/auth/tokens` takes an optional `scopes`, a non-empty list of
  the scopes a key takes (`content:read`, `content:write`, `content:publish`,
  `assets:private`), each once — the dashboard and the approval page offer the
  first three; absent or `null` is today's unrestricted token. `PersonalTokenView` carries `scopes`
  (`null` for an unrestricted token) and `clientId` (the OAuth client that was
  approved, `null` for a token minted on the dashboard).
- `x-connected-app: true` marks, in `openapi.json`, the operations a scoped
  token may call: `auth.me`, `locales.list`, `projects.get`, the environment,
  document, schema, asset and folder reads, `documents.put` and
  `documents.delete`, and `publishing.publish`, `publishing.unpublish` and
  `publishing.impact`. A scoped token on any other operation is a `403` with
  `This connection's scopes do not cover that.`, whatever its scopes; on a
  flagged one it still needs the scope the route needs, within its person's
  role. Session and unscoped-token callers see no difference.
- The OAuth 2.1 authorization server, for MCP clients:
  `GET /.well-known/oauth-authorization-server` (RFC 8414); `POST
/api/v1/oauth/register` (`oauth.register`, RFC 7591, public clients only, a
  `201` with `OAuthClientView`); `GET` and `POST /api/v1/oauth/authorize`
  (`oauth.authorizeRequest`, `oauth.approve`, session only — what the
  dashboard's approval page at `/oauth/authorize` calls); `POST
/api/v1/oauth/token` (`oauth.token`, authorization code with PKCE `S256`, form
  encoded, no refresh token); and `POST /api/v1/oauth/revoke` (`oauth.revoke`,
  RFC 7009). The three public ones take CORS from any origin and are rate
  limited per address with the sign-in budget; their refusals are RFC 6749's
  `400` with `error` and `error_description`, except registration's, which are
  this API's `422` per field. Served with `SERVE_API`.
- `GET /.well-known/oauth-protected-resource` and
  `/.well-known/oauth-protected-resource/mcp` (RFC 9728) name `/mcp` as the
  resource and `MCP_ISSUER_URL` as its authorization server. Served with
  `SERVE_MCP`.
- `POST /mcp` is the MCP endpoint: streamable HTTP, stateless, a bearer token
  on every call. Without a valid one it answers `401` with
  `WWW-Authenticate: Bearer resource_metadata="…"`; over its budget, `429` with
  `Retry-After`; `GET` and `DELETE` are `405`. The `.well-known` documents and
  `/mcp` are outside `openapi.json`, which describes `/api/v1` and `/d/v1`.

**Answered differently, where it used to pass.**

- `app` on `POST /api/v1/auth/tokens` is free text of 1 to 64 characters (the
  OAuth client's name, or what the person typed), no longer one of
  `claude-desktop`, `claude-code`, `chatgpt` or `other`: the `TOKEN_APPS` enum is
  gone from the contract. Rows written by 1.2.0 keep their old values, which
  are now just names.
- Every dashboard HTML response carries `X-Frame-Options: DENY` and
  `Content-Security-Policy: frame-ancestors 'none'`: nothing may frame the
  dashboard, the approval page included.

### What changed for clients in the connected-apps work

- `POST /api/v1/auth/tokens` takes an optional `app`, and `PersonalTokenView`
  (and so `MintedPersonalTokenView`) carries it, `null` for every token minted
  before the field existed or without one. 1.2.0 shipped it as a closed list of
  four app names; it is free text since the MCP work — see
  [What changed for clients in the MCP work](#what-changed-for-clients-in-the-mcp-work).
- `POST /api/v1/auth/tokens/{id}/remove` (`auth.removeToken`) is new and session
  only. It deletes the row of a token that has already been revoked and answers
  `204`; a token that still works is a `409` with `error: "not_revoked"`, and
  somebody else's id, or none, is a `404`. The `NotRevoked` error component is new.

### What changed for clients in the webhooks work

**Additive, and safe to ignore until you want them.**

- `/projects/{project}/webhooks` — owner-only subscriptions with a signed outbound
  delivery on publish, unpublish, delete, schema publish, environment creation and
  asset changes; `WebhookView`, `CreatedWebhookView`, `DeliveryView`,
  `DeliveryDetailView`, `DeliveryPage` in the contract.

**Refused, or answered differently, where it used to pass.**

- `DELETE …/documents/{key}` now runs in a transaction (its webhook row commits with
  it); the answer is unchanged.

### What changed for clients in the website-preview work

**Additive, and safe to ignore until you want them.**

- `PATCH /api/v1/projects/{project}/environments/{env}` — `{ name?, previewUrl? }` for
  an owner; `previewUrl` is checked the way a webhook URL is checked and cleared with
  `null`. `EnvironmentView.previewUrl` and `EnvironmentDetailView.previewUrl` carry it.
- `POST /api/v1/projects/{project}/envs/{env}/preview-tokens` — `{ key, locale }` from an
  editor or owner signed in as a person (never an API key), thirty a minute, answering
  `PreviewTokenView` `{ token, expiresAt, url }`. It is the only view in the contract
  that carries a token, and its description says so.
- `?preview=<token>` on `GET /d/v1/{project}/{env}/content/{key}` and on `…/list` —
  the draft, `_meta.preview: true`, `Cache-Control: no-store` and no `ETag`.

**Refused, or answered differently, where it used to pass.**

- `_meta.publishedAt` and `DeliveryItemView.publishedAt` are `string | null` in the
  contract now. A published read answers exactly what it answered before — the `null`
  belongs to a preview, whose version has not gone live — but a regenerated type gains
  the `null` and a strict client has to admit it.
- `?preview=` and `?at=` in one delivery request is 422, keyed on `preview`.

### What changed for clients in the delivery-search work

**Additive, and safe to ignore until you want them.**

- `GET /d/v1/{project}/{env}/search` — `q` (required, 1–200 characters), `locale`,
  `prefix`, `tags`, `limit` (1–50) and `offset` (`offset + limit` ≤ 200), answering
  `SearchResult` with `SearchHit` in the contract. It is cached and `ETag`ged like
  the other delivery reads, and a project with search off answers 404 rather than
  an empty list.
- `POST /api/v1/projects/{project}/envs/{env}/search/reindex` — owner-only,
  synchronous, five an hour per environment, answering `SearchReindexView`
  `{ documents, entries }`. It is the `search` tag's one route.
- `settings.search.enabled` on a project is a reserved key inside the otherwise
  opaque `settings` bag, and reads as `true` when it is absent — so nothing changes
  for a project that never sets it.

**Refused, or answered differently, where it used to pass.**

- `settings.search` used to be accepted as anything the 64 KB bag would hold. It is
  now `{ enabled: boolean }` exactly, on create and on update, with a 422 keyed on
  `settings.search.enabled`. A `settings` write still replaces the whole bag, so a
  `search` that is to be kept has to be sent with it.
- `?preview=` or `?at=` on the search route is 422 on that parameter, and the check
  runs before the rest of the query is read.

### What changed for clients in the environment-promotion work

**Additive, and safe to ignore until you want them.**

- `POST /api/v1/projects/{project}/envs/{env}/compare` — `{ from, scope, limit?,
cursor? }`, answering `CompareResponse` with `CompareItem` in the contract:
  every `key@locale` under the scope with its status, both versions and both
  hashes, a `summary` on the first page, and a keyset `nextCursor`. `viewer` or
  `content:read`.
- `POST /api/v1/projects/{project}/envs/{env}/promote` — `{ from, scope?, entries,
publish?, message? }`, answering `PromoteResponse`: the record's id and one
  result per entry with its status and `publishStatus`. At most 500 entries, one
  transaction. `editor` or `content:write`, and `content:publish` in addition for
  `publish: true`.
- `GET …/envs/{env}/promotions` and `GET …/envs/{env}/promotions/{id}` — the trail
  of what was promoted or cloned **into** this environment, as
  `PromotionSummaryView` and `PromotionView`. `viewer` or `content:read`.
- `POST /api/v1/projects/{project}/environments` takes two optional fields,
  `cloneFrom` and `includeDrafts`. Owner and session only, as the route already
  was.
- `VersionView.promotedFrom` — `{ env, version, kind }` or `null` on every version
  of every document, so a history can say where a version came from.
- `PROMOTION_RATE_LIMIT` and `PROMOTION_RATE_LIMIT_WINDOW_MS`, one budget per actor
  across compare, promote and clone.

**Nothing an existing client sends changes meaning.** No route was removed, no
field changed shape, and an environment created without `cloneFrom` behaves
exactly as it did.

## Layout

```
apps/api                the API
apps/dashboard          the dashboard, built by Vite and served by the API at /
packages/*              shared eslint and tsconfig
openapi.json            the generated contract
docs/feature-status.md  what is implemented, what is only designed, and where each is proven
docker-compose.yml      Mongo (replica set) and Redis
```
