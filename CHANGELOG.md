# Changelog

All notable changes to Quillet are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). A `vX.Y.Z` tag publishes the
matching section as the GitHub release notes and `iegork/quillet:X.Y.Z` on Docker Hub.

## [Unreleased]

## [1.7.0] - 2026-12-27

Two new schema widgets and access groups. A `template` field holds text a client fills in, with
exactly the `{{ name }}` placeholders it declares, and a `plural` field holds one such text for
each plural form of the row's locale; the component builder and the editor offer both. Access
groups limit a folder or a data lake to chosen delivery keys: the delivery API answers every
other key as it answers for content that does not exist, and an owner manages groups and limits
under **Settings → Access**. Before upgrading, read Added and Changed: a project restored from
a backup comes back without its access groups and limits, so its folders and lakes have to be
limited again before delivery keys are minted for it, `plural` is reserved as a schema name (an
environment that already has a component of that name keeps it, and the built-in type is then
generated as `Plural2`), and a text field with a `pattern` is now edited in the form. A release
before 1.7.0 ignores limits, so rolling back, or an old replica during a rolling update, serves
limited content to every delivery key. Nothing in the database changes; run the `migrate` step
when upgrading, as for every release.

### Added

- **A `template` field.** `x-quillet.widget: "template"` on a string field marks text a client
  fills in, and `x-quillet.placeholders` lists the names it takes: up to 20, each a name such as
  `count` or `user.name` of at most 64 characters, each once. The text must hold exactly those
  `{{ name }}` placeholders, each at least once and in any order, and no others; `\{{` is an
  escape and names nothing.
  Saving, pushing or publishing text that differs is refused at its field with
  `Use exactly these placeholders: {{ count }}, {{ user.name }}.`, or with
  `This text takes no placeholders.` where none are declared, and the schema's validate action
  lists it the same way. A translation is checked on the body a reader gets, so one that
  inherits the default locale's text is accepted. A template's `default` is held to the same
  rule when the schema is saved. A schema without the widget behaves as before.
- **A `plural` field.** `x-quillet.widget: "plural"` on an object field holds one text per CLDR
  plural form of the row's locale — `one` and `other` in `en-US`; `one`, `few`, `many` and
  `other` in `uk-UA` — and takes `x-quillet.placeholders` as a template does. The forms of a
  locale come from the CLDR data of the Node runtime the server runs on (French, Spanish, Italian
  and Portuguese, for example, take `one`, `many` and `other`), so a runtime upgrade that brings
  newer CLDR data can change which forms a locale takes. The widget defines
  the forms, so the field writes no `properties`, `required` or `additionalProperties` and takes
  no `default`. A row is checked as written, in its own locale: other keys are refused at the
  field with `Give exactly these forms for uk-UA: one, few, many, other.`, and a form that is
  empty or not text, or whose placeholders differ, is refused at the form. A translation that
  leaves the field out inherits the default locale's plural whole, never some forms of each, and
  is listed as one fallback. A plural field is written in each locale, so a component cannot
  share it across locales: one marked `translatable: false` is refused with
  `A plural field is written in each locale: remove translatable.`, and one inside a group
  marked `translatable: false`, with no list in between, with
  `A plural field cannot sit inside a field that is not translatable.` The component builder
  offers Plural text no **Translatable** checkbox, and a field switched to it becomes
  translatable. One case is not refused, because a component is checked on its own: a plural
  inside a component embedded under `translatable: false`, on the embedding field or on a group
  above it. Every locale is then served the default locale's forms, a translation that writes
  its own is refused, and `_meta.fallbacks` does not list the field. The generated types write
  the field as `Plural`, and `plural` is reserved as a
  schema name. An environment that already has a component named `plural` keeps
  it, and the built-in type is then generated as `Plural2`. The MCP `validate_document` tool
  takes a `locale`, the project's default when left out, and checks a plural against that
  locale's forms as a save does.
- **Template and plural fields in the dashboard.** The component builder offers two more types,
  **Text with placeholders** and **Plural text**, each with a **Placeholders** list that refuses a
  name that is not one, a name past 64 characters, a name listed twice and a twenty-first name;
  a template's default is held to its placeholders before the save. In the editor a template
  field has a button per placeholder that writes `{{ name }}` at the caret, and says under the
  box which placeholders the text must hold as it is typed. A plural field draws one box per form
  of the locale being edited, each labelled with a number that takes that form (`one · 1`,
  `few · 2`, `many · 5`, `other · 1.5` in Ukrainian), and a form with the wrong placeholders is
  told so under its own box. A translation that has not supplied a plural lists it once among its
  inherited fields, and one that holds its own is not listed whatever forms the default locale
  has. The preview draws a template as written and a plural by its `other` form.
- **Access groups, and limits on folders and data lakes.** A project's owner creates access
  groups (`POST /api/v1/projects/{project}/access/groups`): up to 50, each named in lowercase
  letters, digits and dashes, at most 64 characters. `PUT …/access/limits` makes a folder or a
  data lake `public` or `limited` to 0 to 20 groups. A folder is slash-terminated, not the root,
  and not under `_schemas/` or `_lakes/`; a lake is its name; neither has to exist yet. A limit
  set to no group is read by no delivery key, and becomes public only when it is set public. A
  folder inside or above a limited folder cannot be limited, and a project holds at most 200
  limits. `GET …/access` answers the groups and limits to anyone on the project and to its
  `cli` keys, with who changed each limit last. Renaming a group
  (`PATCH …/access/groups/{group}`) carries its keys and limits with it, and deleting one
  (`DELETE …/access/groups/{group}`) is refused with `409 group_in_use` while a key that is not
  revoked belongs to it or a limit names it. Groups and limits belong to the project, not to an
  environment, and only an owner changes them. A limit follows the path, not the document: a
  document renamed or re-created outside a limited folder is no longer covered by that limit. A
  project restored from a backup comes back without its access groups and limits, so limit its
  folders and lakes again before minting delivery keys for it.
- **A delivery key's access group.** Minting a delivery key takes an optional `group`, and
  `PATCH /api/v1/projects/{project}/keys/{keyId}` moves a key to another group or to none
  (`group: null`). The key keeps its `keyId` and its secret, so a site holding it keeps working;
  a revoked key cannot change group, and only a delivery key belongs to one. `KeyView` and
  `MintedKeyView` gain `group` (a name, or `null`) and `groupChangedAt`. A project and its keys
  from an earlier release have no groups and no limits, and read as before: nothing to migrate.
- **The delivery API honours access limits.** A folder or a data lake limited to access groups
  is read only by delivery keys in those groups; every other key is answered the route's own
  404 for a record that does not exist, before any cached answer or `If-None-Match` is looked
  at. `content/{key}` refuses a document in a limited folder, draft previews included, and a
  document the key may read still inlines a `{ "$ref" }` into one. `lake/{name}` refuses a
  limited lake, and serves a lake the key may read whole, whatever folders its copies live in.
  `list` and `search` leave the limited folders' documents out of `items`, `folders`, `hits` and
  `total`, and answer a `prefix` inside one as a folder with nothing in it, so a key cannot tell
  a limited folder from an empty one; their answers are cached per set of folders denied, so a
  key never gets an answer cached for a key allowed more. A limit left with no group shuts
  every key out, and a key whose group no longer exists reads public content only. A change to a
  limit or a key's group applies at the API on the key's next request; a shared cache that
  stored an answer while the content was still public may go on serving it to the same key for
  up to 300 seconds, and 60 more while it revalidates, after the folder or lake is limited. An
  answer that holds content a limit protects (for a key in a group the limit names: a document
  in its folder, its lake, a listing or a search whose `prefix` lies in that folder or above it)
  is marked `Cache-Control: private, max-age=60` and is not kept by a shared cache; a browser or
  client cache may keep it for up to 60 seconds. Every other answer, an answer to a key outside the
  limit, a public document that inlines a limited one and a public lake that holds limited
  copies included, carries the same `Cache-Control` as before. A limit binds the
  delivery API only: members, `cli` keys, personal tokens and connected apps still read limited
  content through the management API. A release before 1.7.0 ignores limits, so rolling back, or
  an old replica during a rolling update, serves limited content to every delivery key. A limit
  covers documents and data lakes, not asset files: a delivery key that holds `assets:private`
  opens any private file of the project, whatever its group. A project with no limits is served
  exactly as before.
- **Access in the dashboard.** **Settings → Access**, offered to every role, lists a project's
  access groups and its limited folders and data lakes with the groups that read each. An owner
  creates, renames and deletes groups there, sees which live keys are in each, limits a folder
  by its path (**Limit a folder**) and changes any limit; a group still in use is refused with
  the API's own sentence, and a limit with no group ticked is saved with a warning that no
  delivery key can read it. Every other role sees the same tables and
  `You need the owner role to change access.` On **Keys**, a new delivery key takes an
  **Access group**, the table shows each delivery key's group or `Public content only`, and
  **Change group** moves a live delivery key without minting a new one. A data lake's actions
  menu offers an owner **Access**, and a limited lake says which groups read it beside its
  title.

### Changed

- **A text field with a `pattern` is now edited in the form**, a template included, where the
  whole component used to open as JSON only; a value that does not match is told so under its
  box.

## [1.6.3] - 2026-12-23

A Mongo address that names every member of a replica set with its port is accepted; it was
refused at start-up as `Invalid URL`. `MONGO_URI` is now read by the MongoDB driver itself, so
an address the driver cannot parse is refused at once in one line that never repeats the value.
An address with the `:` and the `@` around the password percent-encoded no longer writes the
password to the log; if an install was ever started with one, change that password. Before
upgrading, read Changed: a list with a member that is not a host's name beside ones that work
is refused, and a Unix socket has to be an absolute path. Nothing in the database changes; run
the `migrate` step when upgrading, as for every release.

### Changed

- **`MONGO_URI` is read at start-up by the MongoDB driver itself**, where it was read as a URL.
  An address the driver cannot parse is refused in one line that never repeats the value. It
  begins `MONGO_URI: is not an address the MongoDB driver can read` and says what to check: each
  host and port, the database name, each option, and that the account and the password are
  percent-encoded. Nothing the driver cannot parse ever connected. The server used to find out
  while connecting, and logged the driver's own error ten times over twenty-five seconds before
  it stopped; that error named the option or the host it stopped at, and the new line does not.
- **A member that is not a host's name is refused in the same line.** `mongodb://h1,h2,/quillet`
  has a comma too many: the driver took what follows it for a host with no name, and ended the
  process while connecting. A member with a space, a `%` or another character no name holds is
  refused with it. In a list, such a member used to sit beside ones that work and the set was
  reached through those, so correct the list before upgrading.
- **A Unix socket has to be written as an absolute path**, percent-encoded:
  `mongodb://%2Ftmp%2Fmongodb-27017.sock/quillet`. The driver takes any member ending `.sock`
  for a socket, and one that does not begin `%2F` is now refused in the same line.
- **A `MONGO_URI` under another scheme is refused at start-up**, with
  `MONGO_URI: must begin mongodb:// or mongodb+srv://`. `mongo://` and `MONGODB://` used to
  pass the check and were refused by the driver while connecting. A value that is no address at
  all gets the same line, where it was `Invalid URL`.
- **An address whose one `@` comes after a `/`, `?` or `#` has a sentence of its own.** It is
  told to write those three as `%2F`, `%3F` and `%23` in the account and the password, and an
  `@` after the host as `%40`; it was answered `Invalid URL` or with the sentence about a second
  `@`. A password with one of the three in it and an `@` in an option's value look the same from
  outside, so the one sentence names both. A second `@` is refused in the words of 1.6.2.

### Fixed

- **A `MONGO_URI` that names every member of a replica set with its port is accepted.**
  `mongodb://h1:27017,h2:27017/quillet?replicaSet=rs0` is the form MongoDB documents and the
  one a provider's console hands over, and it was refused at start-up as
  `MONGO_URI: Invalid URL`: a URL has one host, and the check took the rest of the list for a
  port it could not read. A list without ports, or with a port on the last member only, was
  accepted all along, as was one member and the set's name.
- **A `MONGO_URI` with the `:` and the `@` around the password percent-encoded no longer
  writes the password to the log.** `mongodb+srv://account%3Apassword%40cluster.example.net/…`
  is what a URL encoder makes of the whole of `account:password@`. The driver read no account in
  it, and the account and the password as part of the host's name, which the failed lookup
  repeated: `querySrv EBADNAME _mongodb._tcp.account%3Apassword%40cluster…`, ten times from the
  server before it stopped, and once in the migration's `migrate.failed` line. Such an address
  never connected. It is now refused at start-up, as is `%3A` or `%40` in any member that is not
  a socket's path, in a line that never repeats the value and says to write the two as they
  are. If an install was ever started with such an address, change that password.

## [1.6.2] - 2026-12-22

A failed install says why. The migration looks for Mongo itself and gives up, with the reason
in its log, while the chart still has a pod to read it from. A Mongo address with an `@` out
of place is refused before it can put a piece of a password in the log, and the chart's
ingress body size is right for every spelling. Before upgrading, read Changed: a `MONGO_URI`
with an `@` anywhere but before its host is refused, and the ingress annotation of a Helm
install changes from `25m` to `25664k`. Nothing in the database changes; run the `migrate`
step when upgrading, as for every release.

### Changed

- **A `MONGO_URI` with an `@` anywhere but before its host is refused at start-up**, with
  `MONGO_URI: write every @ but the one before the host as %40`. See Fixed for why. An address
  with an `@` in an option's value, which used to work, now needs it written `%40` too.
- **The ingress body-size annotation is 64 KiB larger than `config.assetMaxBytes`**, and is
  written in `k`, or in bytes when it is not a whole number of them: the default `25mb` renders
  `25664k`, where it rendered `25m`. See Fixed.

### Fixed

- **A password with an unescaped `@` is no longer written to the log in pieces.** The MongoDB
  driver ends the account and its password at the first `@`. A password written with an `@` as
  it is, and a `/` or `?` somewhere after it, was read as a shorter password, a host, and a
  database or an option, and the driver named those in its errors: the middle of the password
  as a host that does not resolve, on every attempt, in the server's log and the migration's.
  An address is now refused before anything connects when it holds a second `@`, or one that
  is not before the host, and the message never repeats the value. If an installation ever
  ran with such an address, treat that Mongo password as known to whoever can read its logs,
  and change it.
- **The migration says why it cannot reach Mongo, while its log can still be read.** It booted
  the application with the log held back, and the connection was retried for about five
  minutes; the chart stops the hook after two and a Job stopped at its deadline loses its pod,
  so an install against a replica set whose advertised name did not resolve left an empty log
  and then none. The job now reads the configuration and looks for Mongo itself before it
  boots anything: three attempts of ten seconds, a `{"event":"mongo.unreachable", …}` line after
  each failed one, and it gives up in under forty seconds. A wrong variable, a malformed
  `MONGO_URI` or a refused account ends it at once, without the attempts. Every failure of the
  job now ends in `{"event":"migrate.failed", …}` with the reason, and nothing but its own JSON
  lines is written, where a failure during the boot used to be the framework's own account of
  it.
- **The ingress no longer refuses a file the application would take.** The application allows a
  multipart upload 64 KiB on top of its file, and the annotation was the bare file limit, so a
  file within a few hundred bytes of `config.assetMaxBytes` got nginx's `413`. The annotation
  now carries that allowance.
- **The ingress body-size annotation is a size nginx accepts for every spelling.** The chart
  respelled only lower-case `mb` and `kb`, so a `config.assetMaxBytes` of `1gb` or `25MB`, both
  of which the application accepts, reached `nginx.ingress.kubernetes.io/proxy-body-size`
  unchanged.
- **A size written as a number in a values file is read as that number.**
  `config.assetMaxBytes: 26214400` reached the application and the ingress as `2.62144e+07`,
  which the application refused, and so did a `config.assetProjectQuotaBytes`. A
  `config.jsonBodyLimit` written that way was read as one byte: the pods started, and every
  JSON body was answered `413`.
- **An annotation set under `ingress.annotations` is rendered once.** Overriding
  `proxy-body-size` or `cert-manager.io/cluster-issuer` there used to render the key twice,
  the derived value and yours; yours now takes its place.
- **The addresses the chart builds for its evaluation subcharts carry their passwords
  percent-encoded.** A `mongodb.auth.password` or `redis.auth.password` with an `@`, a `/` or
  a `?` in it used to end the password or the host early.

## [1.6.1] - 2026-12-22

A security fix. A `REDIS_URL` written under a scheme other than `redis://` or `rediss://` wrote
the Redis password to the log, and such an address is now refused at start-up. One that begins
`redis://` or `rediss://`, or is a bare `host:port`, is read as before, so check yours before
upgrading only if it is spelled another way. Nothing in the database changes; run the `migrate`
step when upgrading, as for every release.

### Fixed

- **A `REDIS_URL` under another scheme no longer writes the Redis password to the log.** The
  Redis client reads only `redis://` and `rediss://` as a URL; under any other scheme, such as
  `valkey://`, it took everything after the host for the path of a Unix socket, the password
  with it, and named that path in every connection error, from the server, the migration and
  the account commands alike. Such an address is now refused at start-up with
  `REDIS_URL: must begin redis:// or rediss://`, which never repeats the value. So is one with
  no scheme and a database index, such as `redis:6379/0`, which the client read the same way
  and which never connected; a bare `host:port` still works. If an installation ever ran with
  an address under another scheme, treat that Redis password as known to whoever can read its
  logs, and change it.

## [1.6.0] - 2026-12-21

An install with registration closed can make and recover accounts: the image carries two
account commands that run inside the container. A first `helm install` no longer times out on
the migrate hook, and the release gate now installs the chart into a real cluster. Before
upgrading a Helm install, read Changed: image resizes per pod drop to two, and an
`existingSecret`'s `ASSET_SIGNING_SECRET` is read from now on. Nothing in the database changes;
run the `migrate` step when upgrading, as for every release.

### Added

- **Account commands for an operator.** In a running container,
  `node apps/api/dist/.scripts/scripts/admin.js user create --email … --name …` makes an
  account and `user set-password --email …` replaces a lost password and ends every session
  that person has, so an install with registration closed can make and recover accounts.
  `set-password` leaves that person's personal access tokens and connected apps' tokens
  working; revoke those on the dashboard's Account page. The password comes from one line of
  standard input with `--password-stdin`, then from `QUILLET_PASSWORD`, then from a hidden
  prompt on a terminal, never an argument; a final line ending is removed, and a password
  with a line break in it is refused. Neither command has an HTTP route.
- **Install notes for closed registration.** With `config.authRegistration: closed` the chart's
  install notes show the `kubectl exec` that makes the first account.
- **A startup probe** in the chart (`probes.startup`), so a slow first boot is waited for
  rather than restarted by the liveness probe. An upgrade from 1.5.1 with `--reuse-values`,
  whose values have neither `probes.startup` nor `config.assetTransformConcurrency`, still
  renders: both fall back to their defaults. `--reuse-values` keeps the old values' shape,
  though, so upgrade with `-f values.yaml` or `--reset-then-reuse-values`.
- **A real install before every release.** The release gate installs the chart into a throwaway
  kind cluster, upgrades it, and makes and recovers an account with registration closed
  (`scripts/chart-install-smoke.sh`); the image smoke makes an account with `user create`.

### Changed

- **Two image resizes per pod by default, not four.** The chart sets
  `config.assetTransformConcurrency` to `2`, which fits the `768Mi` limit; raise it together
  with the memory limit. A third resize asked of a pod while two are running answers 503 with
  `Retry-After`; it does not queue. An existing `extraEnv` entry for
  `ASSET_TRANSFORM_CONCURRENCY` still wins over the new value.
- **An `existingSecret`'s `ASSET_SIGNING_SECRET` is read without an opt-in.** It no longer
  needs `secret.assetSigningSecret` set to any value first. An install whose Secret already
  holds the key starts signing asset links with it after the upgrade, so links signed before
  the upgrade stop verifying, once. A non-empty value there under 32 characters, ignored until now, is
  refused by the configuration, so the upgrade stops at the migration: make it at least 32
  characters, or remove it.

### Fixed

- **A first `helm install` no longer times out on the migrate hook.** The hook ran under the
  release's ServiceAccount, which Helm creates only after the pre-install hooks, so its pod
  could never be created; it now runs under a hook ServiceAccount of its own,
  `<fullname>-migrate`, removed when the hook succeeds. The release's ServiceAccount is
  unchanged, but anything attached to it by hand — an image pull secret, a cloud identity
  annotation, a mesh policy — no longer applies to the hook; `imagePullSecrets` reaches both,
  and `serviceAccount.create: false` with `serviceAccount.name` makes both use an account you
  manage.
- **The migrate hook no longer fails on the default `disk` backend.** It boots the whole app,
  which refuses a disk root it cannot write, and the hook has a read-only root filesystem and
  no asset claim, which does not exist yet on a first install. Its disk root is now a scratch
  directory on its own `/tmp` volume; the migration never touches an asset.
- **An `ASSET_S3_PREFIX` written with a trailing slash**, such as `assets/`, no longer boots a
  store that refuses every upload: the slash is removed.

## [1.5.1] - 2026-11-29

The 1.5.0 image was never published: its release run stopped on a timing test that a shared
CI runner could not meet. Nothing else differs, so this is the first image to carry what the
1.5.0 section lists — data lake paths, a lake of up to 10,000 fields, and the restore fix.

## [1.5.0] - 2026-11-29

Data lake paths: a lake's field is a dotted path taken from its copy's key, and the lake is
delivered as the nested object those paths make. A lake holds up to 10,000 fields. Run the
`migrate` step when upgrading, as for every release: the index behind project restore changes.

### Changed

- **Data lake paths.** A lake's field name is now a path: up to 8 segments of letters,
  numbers, `-` and `_` joined by dots, at most 256 characters, such as `errors.card-declined`.
  `GET /d/v1/:project/:env/lake/:name` answers `fields` as the nested object those paths make;
  `_meta.fields` stays flat, keyed by the full path, and `_meta.assets` paths run through the
  groups. A path is a copy or a group, never both: a lake holding `errors` and
  `errors.card-declined` is refused, naming both. The generated `Lakes` types follow the tree,
  quoting a segment that is not an identifier. A lake saved on 1.4.0 is accepted, delivered and
  typed exactly as before. The dashboard edits a lake's fields as paths, prefilled from each
  copy's key, sorted by path and checked as a copy or a group as typed, and Add copies can add a
  whole folder at once.
- **A data lake holds up to 10,000 fields**, up from 1000, so that one lake can serve a whole
  application. A lake of 10,000 fields is still answered by delivery and by the fields route
  from the same fixed number of queries as a lake of two. The dashboard draws a lake's fields, and
  the paths Add copies is about to add, a window at a time, so a lake that size scrolls and takes
  typing without lag; a Save refused because of a path takes you to the first row that says why.

### Fixed

- **Restoring a backup with a long version history.** `POST /api/v1/projects/:project/import`
  answered a 500 for an archive holding a document whose versions together passed 16 MB — a
  10,000-field lake saved some twenty times, or any large document saved often enough. Such a
  history is now staged and restored whole. A single version too large for one database row,
  which only a hand-edited archive can hold, is refused with a 422 naming it, before anything is
  staged.
- **A refused data lake names at most 50 fields.** A save or an import of a lake whose paths are
  wrong answered a 422 naming every bad field, which for a lake of 10,000 could be megabytes; it
  now names the first 50 in the order the lake holds them, as a refusal against a schema does.
  An import names at most 50 per lake across its versions.

## [1.4.0] - 2026-11-28

Data lakes: a named set of copies, each under a field name of the lake's own, loaded as one
file in one locale — in the delivery API, the generated types and the dashboard. The 1.3.0
image was never published, so this is the first image to carry what the 1.3.0 section lists.

### Added

- **Data lakes.** A document under `_lakes/<name>` maps field names to copies.
  `GET /d/v1/:project/:env/lake/:name?locale=` serves it published and resolved into one
  locale. `GET …/lakes/:name/fields` reports each field's state per locale. The generated types
  gain `Lakes`, and `lakes` is a reserved component name; `__proto__` is refused as a field name.
  The dashboard has a Data lakes section — the list, a lake's page with its fields per locale,
  Add copies, and a publish notice for fields that will be delivered empty — and every copy
  has an "In data lakes" group with Add to data lake.

### Fixed

- The reference picker titles a document from another locale when the default locale's row has
  no title, whichever row the listing returns first.

## [1.3.0] - 2026-11-16

An MCP server inside Quillet with OAuth sign-in, and a dashboard whose side columns close, whose
content tree unfolds in place and whose preview opens on request.

### Added

- **An MCP server inside Quillet.** With `SERVE_MCP=on` an instance answers at `/mcp` on its
  own origin, and any MCP client that speaks the remote transport — Claude Desktop and
  claude.ai, ChatGPT, Claude Code, LM Studio, Cursor — connects to it by that URL, with nothing
  installed beside it. Its tools read projects, environments, schemas, documents, files and
  the work queue, search drafts, validate, save and delete documents, and publish and
  unpublish them, each behind the scope it needs; ChatGPT's `search` and `fetch` are there
  too. Every token has its own budget on `/mcp` (`MCP_RATE_LIMIT`, 300 calls a minute by
  default), and a cross-origin client can read the `Retry-After` of a 429. A search of drafts
  gives up after five seconds and says how to narrow it. Connect from **Connected apps** on the Account page, which now shows the URL to
  paste and, for clients configured with a header instead (Claude Code, LM Studio), mints a
  scoped token and shows the `claude mcp add` command and the `mcp.json` block that carry it.
- **The approval page**, at `/oauth/authorize`. An app given the URL opens Quillet in a
  browser; you sign in as usual and approve it with the scopes **Read**, **Write** and
  **Publish** — each still bounded by your role in each project — for 30, 90 or 365 days. The
  approved app appears under Connected apps, where **Revoke** signs it out at its next
  request. There are no refresh tokens: when a connection expires, the app sends you through
  the sign-in again. ChatGPT's and claude.ai's connectors need the instance reachable over
  HTTPS from the internet.
- **Role switches**: `SERVE_API`, `SERVE_DASHBOARD` and `SERVE_MCP` (`on`/`off`, defaulting
  to `on`, `on`, `off`) decide which surfaces a process serves, so one installation can run
  public API-only replicas beside an internal instance with the dashboard and MCP, against
  the same Mongo and Redis. `MCP_ISSUER_URL` (a bare origin, blank in `.env.example` so it
  follows `BASE_URL`) and `MCP_RESOURCE_URLS` wire an MCP-only instance to the full one, and the Helm chart gains `serve.*` and `mcp.*` values and a
  two-release example. The boot line names what the process serves.
- **The OAuth 2.1 authorization server** MCP clients sign in through:
  `GET /.well-known/oauth-authorization-server`, dynamic client registration at
  `POST /api/v1/oauth/register`, `GET`/`POST /api/v1/oauth/authorize` behind the approval
  page, the authorization-code grant with PKCE `S256` at `POST /api/v1/oauth/token`, and
  `POST /api/v1/oauth/revoke`; with `/.well-known/oauth-protected-resource[/mcp]` beside
  `/mcp`. Registration, token and revocation are public and rate limited per address with
  the sign-in budget. A registered client stays while it is in use — approved, its code
  exchanged, or a token issued to it presented — and is dropped after 90 days unused. A
  redirect URI may be `https`, `http` back to loopback, or an app's own scheme with or without
  a dot (`com.example.app:`, Cursor's `cursor://`), never `ws`, `ftp`, `file`, `javascript`,
  `data` and the like. An approval's `expiresIn` is `30d`, `90d` or `365d`, never `null`: an
  app's token always expires.
- A personal token is accepted as `Authorization: Bearer qt_<id>.qs_<secret>` as well as over
  HTTP basic.
- Operations a connected app may call are flagged `x-connected-app` in `openapi.json`; a
  scoped token anywhere else is refused with `403` "This connection's scopes do not cover
  that."
- A revoked API key can be removed from a project by its owner, in Settings › Keys with the
  **Remove** button a revoked row now carries, or with
  `POST /api/v1/projects/{project}/keys/{keyId}/remove`. Revoking stays the first step and
  keeps the row as a record; removing is the second, and a key that still works is refused
  with a 409 `not_revoked`.
- A freshly minted key shows its **Key ID** beside its **Secret**, each in a field of its
  own with a **Copy** and a **Download** button: both halves are needed to authenticate, and
  the moment of minting is when both go into a CI secret or an `.env` file. Each half
  downloads as its own text file, named after the key.

### Changed

- **The content tree unfolds in place.** A folder in the left panel opens under itself,
  indented, and the rest of the tree stays where it was; it used to replace the whole panel
  with that folder's level. Right and Left open and close a folder from the keyboard. A
  folder's own page is reached from the breadcrumb and the content index.
- **Both side columns close.** The left panel has a hide button in its title row, and comes
  back from a button at the start of the section tabs. The editor's right column closes from
  **Details** on the page bar, for every kind of document — it replaces Expand, which only
  Markdown documents had. Both are remembered by the browser.
- **The content preview is closed until asked for**, on pages too: **Preview → Content
  preview** opens it, the pane has a close button of its own, and the choice is still
  remembered per document.
- **Markdown source shows the editor, the preview, or both.** An Editor / Split / Preview
  switch replaces "Preview only", and Markdown fields inside a form have it as well.
- **The section tabs fit a phone.** Below 640 px only the current section keeps its name and
  the panel's button is its icon, so the row no longer scrolls sideways.
- A token's `app` is free text — the OAuth client's name, or what you typed when minting it —
  rather than one of four app names, and tokens carry `scopes` (`null` when unrestricted) and
  `clientId` (the approved OAuth client, or `null`). `POST /api/v1/auth/tokens` takes `scopes`.
- Connected apps no longer offers a fixed list of apps or the `QUILLET_API_URL` /
  `QUILLET_MANAGEMENT_KEY` set-up 1.2.0 wrote for a server that did not exist yet: it connects
  by URL, or mints a named, scoped token for a header. Its tokens expire in 30, 90 or 365
  days; the Tokens page still mints unscoped tokens, with no expiry if you choose, for the CLI
  and CI.
- The dashboard refuses to be framed: every HTML response carries `X-Frame-Options: DENY` and
  `Content-Security-Policy: frame-ancestors 'none'`.

### Removed

- The `TOKEN_APPS` enum on the wire: `app` on `POST /api/v1/auth/tokens` and on
  `PersonalTokenView` is no longer `claude-desktop` | `claude-code` | `chatgpt` | `other`.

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
