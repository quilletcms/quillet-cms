# Quillet — Component builder and library (components v2) design

Status: draft for approval, 2026-09-12. Extends `2026-09-11-quillet-components-design.md` (slice 2, the schema model — built) and `2026-09-12-quillet-file-storage-design.md` (assets, `$asset`, `x-quillet.widget: image | file`); where this document is silent, those apply, and `2026-09-09-quillet-cms-design.md` (v1) under them. Every decision below is the recommended one, taken as decided; §11 lists the ones that had a real alternative and the two the code forced a change to. The "simple schema" rule in `plans/2026-09-11-quillet-components-dashboard.md` (Global Constraints) is **superseded** by §3.7 of this document.

The user's words, which this design serves: *"Component is reusable component, it has versions. component should be builded with form. During sync we should be able to load components to the code base of the project. like in sanity. Files does not have environments. Files are uploaded to the single storage."* And: *"when we build component we build structured data. component consist can take image, text, code (code type), video, WYSIWYG, textarea, other component. This will make this cms unique because it can handle most of the things, like keep translations and contain pages (components)."*

## 1. Goals and vocabulary

### 1.1 Goals

1. A person who has never read JSON Schema creates a component — a named, reusable shape of structured content — with a form: add fields, name them, pick a type, mark them required, order them, give them defaults.
2. A component is made of the things a site is made of: text in four shapes (plain, long, Markdown, rich text), code, numbers, dates, links, images, video, files, lists — and **other components**, embedded inline or chosen from a list of allowed kinds. A page is a component whose sections are a list of components.
3. A component has versions, is published, and is used: instances are documents made from it, translated field by field; a page holds one by reference or embeds one inline; the site is typed against it.
4. A component lives in the repository as well as in the dashboard: sync pulls every component into the code base as one file each, plus the generated types, and pushes code-first definitions back — the Sanity shape, where the schema is a file the studio reads and `sanity typegen` writes the types.
5. Nothing new is stored for the component itself. A component *is* a schema document; this slice is a dashboard over the model slice 2 built, with additive API rules where the dashboard alone could not keep a promise.

### 1.2 Vocabulary

The dashboard speaks of components. The API, the file layout and the code keep saying *schema*, because that is what the thing is underneath and renaming a wire format buys nothing.

| Dashboard says | API / files say | What it is |
|---|---|---|
| **component** | schema, `_schemas/<name>` | A JSON Schema 2020-12 document in the reserved folder (slice 2 §2.1). |
| **component version** | document version | One immutable version of that document (v1 §4.6). The **draft** is the current version; the **published** version is what instances are published against and the types are generated from. |
| **instance** | a json document with `effectiveSchema === <name>` | A document bound to the component — directly (`schema`), by a folder default (`_index.defaultSchema`), or by being the component's singleton (§6.6). One document per locale, with per-field fallback (v1 §4.9). |
| **field** | a property of `properties` | One entry of the builder's list. A **group** is an unnamed inline object with fields of its own. |
| **embedded component** | `{ "$ref": "<name>" }` in property position | Another component's structure, inline in this one's body (§4). |
| **block list** | `array` whose `items` is a `oneOf` of bare `$ref`s | A list where each item is an instance-shaped body of one of several allowed components (§4). |
| **reference** | `x-quillet.ref` | A field holding `{ "$ref": "<key>" }` — a *link to an instance*, inlined by delivery (slice 2 §4). |
| **image**, **video**, **file** | `x-quillet.widget: image \| video \| file` | A field holding `{ "$asset": "<id>" }` (file storage §8.2). |
| **link** | `x-quillet.widget: link` | `{ label?, href? }` or `{ label?, ref? }` — an outbound URL or a pointer at an instance, never inlined (§3.5). |
| **singleton** | `x-quillet.singleton: true` | A component with exactly one instance, at `_singletons/<name>` (§6.6). |
| **library** | `GET …/schemas` | The Components page. |
| **builder** | — | The form that writes a schema document. |

"Schema" appears in the dashboard in exactly two places: the builder's JSON tab, and the sentence under it — *"This is the component's JSON Schema, which is what the API stores and the CLI pulls."*

## 2. Component ↔ schema document

**No new storage model.** Every operation on a component is one slice 2 already defines:

| Component operation | What happens |
|---|---|
| Create, edit | `PUT …/documents/_schemas/<name>?locale=<default>` with `type: json`, the schema as `content`, the document `title` set to the schema's root `title`, and a `message`. Meta-validated as today plus §8.1. |
| Versions | `GET …/versions/_schemas/<name>` (`bodies=1` for bodies). Restore is a `PUT` of an old body with `message: "Restored v<n>"`, as the editor's history does. |
| Publish | `POST …/publish` with the schema's key; instances publish against the published version; a schema whose bare `$ref`s are unpublished is refused as today. |
| Instances | Counted as `GET …/schemas` does (`documents`), listed as `POST …/schemas/<name>/validate` does. |
| Reuse | Embed (`$ref`), block list (`oneOf` of `$ref`s), or reference (`x-quillet.ref`). |
| Delete | `DELETE …/documents/_schemas/<name>`, refused with 409 `in_use` while instances or embedding components exist (§8.5 — new). |
| Sync | Files under the prefix `_schemas/`, which `sync/diff` and `sync/bulk` already cover (§7). |
| Types | `GET …/types` (`?draft=1`), with the additions of §8.7. |

### 2.1 Component-level settings

| Setting | Where | Rule |
|---|---|---|
| Title | root `title` | 1–80 characters. The builder copies it to the document's `title` metadata on every save, so the tree, the listings and the pickers — which read document `title` — say what the file says. Standard rather than `x-quillet.title` because the keyword already exists, is already accepted, and already names the schema in every other tool; the types generator stamps its own interface name over a *copy* (slice 2 §5) and leaves the body alone. |
| Description | root `description` | 0–500 characters. `json-schema-to-typescript` emits any `description` as the interface's doc comment and the generator strips only `$id` and inner `title`s, so it reaches the `.d.ts` today; the golden test starts asserting it. |
| Preview field | root `x-quillet.preview` | The name of a root field of a string type. Its value labels an instance in lists and pickers (§8.3). Optional. |
| Singleton | root `x-quillet.singleton: true` | Exactly one instance, at `_singletons/<name>` (§6.6). |
| Field order | `x-quillet.order` on the root and on every group | The property names in display order, every property once. §2.2. |

### 2.2 Order is explicit, not insertion order

Recommended going in: rely on the order `properties` was written in, which the API preserves (`content` is a `Mixed` path; BSON keeps key order). Checked against the code and changed, for one reason with two consequences: **`contentHash` canonicalises objects by sorted key** (`documents/content-hash.ts`, deliberately, so a re-serialising client does not report every key shuffle as an edit). So a save that only reorders fields hashes equal to the head and `PUT` treats it as a **no-op** — the reorder is lost; and `sync/diff` reports a repository that reordered two fields as *unchanged*. An order in key position cannot survive the system's own definition of "the same content".

So the order is content: `"x-quillet": { "order": ["headline", "blurb", "cta"] }` on the root, and on each group for its own properties. Meta-validated (§8.1): every entry names a property of the same object, each property exactly once. Optional — absent means insertion order, as today, so nothing already saved changes; the builder always writes it. The form view sorts by it; the types generator ignores it.

## 3. The builder

### 3.1 Screens

- **New component** — `/p/:project/components/new?env=`: the builder, empty, name box focused. Save creates `_schemas/<name>` and navigates to the edit screen.
- **Edit component** — `/p/:project/components/$name?env=`: the builder over the draft. Header: the title (or the name while there is none), the name in mono, the draft and published numbers as on the library row, and the same publish controls and history sheet the document editor has (`versions/publish-controls.tsx`, `versions/history-sheet.tsx`). The unsaved-changes guard applies.
- A `role="tablist"` with **Builder** and **JSON** over one draft — the Form/JSON toggle's pattern (slice 2 §6), choice remembered per project, environment and name in guarded `localStorage`. What is changed in one is in the other. The JSON tab is `new-schema-dialog.tsx`'s editor moved into the page: CodeMirror, live meta-validation against the rewritten meta-schema (`lib/meta-schema.ts`), problems as `path — message` rows that put the cursor on the line.
- Opening `_schemas/<name>` from the document tree still opens the ordinary document editor (metadata, history, publish), which gains one line above the text — *"This document is a component. Open it in the builder."* — linking to the edit screen.

The Builder tab is `aria-disabled` — reachable, explaining itself in `aria-description` and in one sentence beside the tabs — whenever the draft is not *buildable* (§3.8). While the text is not JSON at all the sentence is "Fix the JSON first." and the JSON tab is forced.

### 3.2 Layout

Top to bottom: the component settings — `Name` (an identifier; disabled on the edit screen, a rename is a different operation with a different guard), `Title`, `Description`, `Preview field` (a select over the current string fields, "None" first), `Singleton` (a checkbox with its consequence under it: *"One instance, at `_singletons/<name>`. The library opens it instead of creating instances."*) — then the **field list**, then "Add field". Save and the publish controls are in the toolbar. Every input is a `Field` (label, help, control, error; `aria-describedby`, `aria-invalid`); request errors in a `Banner`; no toasts for anything actionable.

### 3.3 The field list

An ordered list (`<ol>`) of rows. A row is collapsed to one line — drag handle, label (or name), type, "Required" and "Not translated" badges, Edit, Remove — and expands in place to its settings (§3.4). Adding a field appends an expanded row with the name box focused. Removing a field asks nothing while the row is still empty and otherwise confirms with the field named ("Remove the field `headline`?").

**Instances are not migrated.** A rename or removal changes what a save will accept, not what is stored (slice 2 §3.1). The confirm dialog carries the count: *"12 instances have this field. They keep it until they are saved; a save will then refuse the unknown field."* — from the row's `documents` count, or *"Instances that have this field keep it …"* while the count is unknown. Migration is out of scope (§10).

**Reordering, keyboard first, no dependency.** The handle is a button "Move `headline`", `aria-describedby` a hint: *"Alt+Up and Alt+Down move this field; drag it with a pointer."* Alt+ArrowUp/ArrowDown move the row one place exactly as `schema-form/array-field.tsx` moves a chip — same keys, same `aria-live="polite"` announcement (`"headline moved to position 2 of 5."`), same refocus of the moved row's handle after the re-render. Pointer dragging is native HTML5 (`draggable` rows, `dragstart`/`dragover`/`drop` on the list, one `data-drop-position` attribute drawing the insertion line): a list of a few dozen rows moved within one list needs nothing a library adds, and every library brings a keyboard model to reconcile with the one the dashboard has. A group's sub-fields are the same list one level in; a row cannot be dragged across the group boundary.

Bounds: at most **100** fields at the root and **50** in a group, so "Add field" can say "This component has the most fields the builder supports." rather than let a save discover the 64 KB cap.

### 3.4 A field's settings

| Setting | Control | Rule and sentence |
|---|---|---|
| Name | text, mono | `^[a-zA-Z][a-zA-Z0-9_]*$`, 1–64 characters, unique within its object; not `_component` (§4.2). "Use letters, numbers and underscores, starting with a letter." / "Use at most 64 characters." / "Another field is already called `title`." / "`_component` is reserved." A `$`-led name is refused by the grammar, which matters: a property called `$ref` or `$asset` would make every instance's body a reference or an asset. |
| Label | text | 0–80 characters (`x-quillet.label`); omitted when empty, the form falls back to the name. |
| Help | text | 0–200 characters (`x-quillet.help`); omitted when empty. |
| Type | select, grouped: *Text* (Text, Long text, Markdown, Rich text, Code), *Values* (Number, Integer, Boolean, Select, Date, Date and time, URL, Email), *Media* (Image, Video, File), *Links* (Link, Reference), *Structure* (List, Group, Component, Block list) | Changing the type keeps name, label, help, required and translatable and drops the settings that do not carry over. |
| Required | checkbox | Adds the name to the enclosing object's `required`. |
| Translatable | checkbox, on by default | Off writes `x-quillet.translatable: false` (§5). Shown for every type except Component and Block list, where the embedded component's own flags apply; inert inside a Block list, and the help says so: *"Inside a block list, blocks are translated whole."* |
| Default | per type | `default` (§3.6). Offered for Text, Long text, Markdown, Code, Number, Integer, Boolean, Select, Date, Date and time, URL, Email and List; never for media, links, references, groups, components or block lists. |
| Constraints | per type, §3.5 | Optional. Min may not exceed max: "Use a minimum no greater than the maximum." on the min control. |

### 3.5 Field types and what they emit

The builder emits exactly this and nothing else — no `pattern`, no `const`, no `if`, no inline `oneOf`. Every emission is inside the v2 form rule (§3.7), so an instance of a builder component always opens as a form. *Leaf* types may be a group's sub-fields; a group, a component and a block list may not (one level of inline nesting; embedding is the way to nest deeper, §4).

| Type | Emitted property schema | Settings offered | Value in an instance |
|---|---|---|---|
| Text | `{ "type": "string" }` | `minLength`, `maxLength` | string |
| Long text | `{ "type": "string", "x-quillet": { "widget": "textarea" } }` | `minLength`, `maxLength` | string |
| Markdown | `{ "type": "string", "x-quillet": { "widget": "markdown" } }` | `minLength`, `maxLength` | Markdown string |
| Rich text | `{ "type": "string", "x-quillet": { "widget": "richtext" } }` | `maxLength` (of the HTML) | sanitised HTML string (§8.2) |
| Code | `{ "type": "string", "x-quillet": { "widget": "code", "language": "<language>" } }` | `language` from the fixed list `plain, javascript, typescript, jsx, tsx, json, html, css, markdown, yaml, python, sql, shell`; `maxLength` | string |
| Number / Integer | `{ "type": "number" }` / `{ "type": "integer" }` | `minimum`, `maximum` | number |
| Boolean | `{ "type": "boolean" }` | — | boolean |
| Select | `{ "type": "string", "enum": ["a", "b"] }` | Options 1–100, each 1–80 characters, unique, a keyboard-reorderable chip list ("Add at least one option." / "Options must be different: `a` is repeated.") | one of the options |
| Date | `{ "type": "string", "format": "date" }` | — | `YYYY-MM-DD` |
| Date and time | `{ "type": "string", "format": "date-time" }` | — | RFC 3339 |
| URL | `{ "type": "string", "format": "uri" }` | — | absolute URI |
| Email | `{ "type": "string", "format": "email" }` | — | address |
| Image | `{ "type": "object", "x-quillet": { "widget": "image" } }` | `accept` (chips, `image/*` or full types), `maxBytes` (entered in MB) | `{ "$asset": id }` of an `image/*` asset |
| Video | `{ "type": "object", "x-quillet": { "widget": "video" } }` | `accept` (`video/*` or full types), `maxBytes` | `{ "$asset": id }` of a `video/*` asset. Asset only in v1; an external-URL variant is a later addition (§10). |
| File | `{ "type": "object", "x-quillet": { "widget": "file" } }` | `accept`, `maxBytes` | `{ "$asset": id }` |
| Link | `{ "type": "object", "x-quillet": { "widget": "link" } }` | — | `{ "label"?: string, "href": string }` or `{ "label"?: string, "ref": "<key>" }` — exactly one of the two (§8.4) |
| Reference | `{ "type": "object", "x-quillet": { "ref": "<name>" } }` | Target: a select over the library ("Any component" → `"*"`), this component included | `{ "$ref": "<key>" }`, inlined by delivery |
| List | `{ "type": "array", "items": { "type": "<string\|number\|integer\|boolean>" } }` | item kind; `minItems`, `maxItems`, `uniqueItems` ("Values must be different") | array of primitives |
| Group | `{ "type": "object", "properties": { … }, "required": [ … ], "additionalProperties": false, "x-quillet": { "order": [ … ] } }` | its own list of leaf fields, 1–50 | object |
| Component | `{ "$ref": "<name>" }` | Target: a select over the library, this component excluded (§4.3) | the target's instance-shaped body, inline |
| Block list | `{ "type": "array", "items": { "oneOf": [ { "$ref": "hero" }, { "$ref": "cta" } ] }, "minItems"?, "maxItems"? }` | Allowed components: 1–20 chips from the library, this component excluded; `minItems`, `maxItems` | array of bodies, each carrying `_component` (§4.2) |

Label, help, translatable and the widget keys share the one `x-quillet` object on the property. Required names go into the enclosing object's `required` in field order; `minLength` and the rest are written only when set. The root is:

```json
{
  "type": "object",
  "title": "Hero",
  "description": "The block at the top of a landing page.",
  "properties": { … },
  "required": ["headline"],
  "additionalProperties": false,
  "x-quillet": { "preview": "headline", "order": ["headline", "blurb", "cta"] }
}
```

No `$schema` (slice 2 accepts its absence as 2020-12). `description`, `required`, `preview` and `singleton` are omitted when empty or false; `order` never is.

**Media types depend on the file storage slice.** `widget: image | file` (and `accept`, `maxBytes`) come from that design's §8.2 and `video` joins them here (§8.1); the three types appear in the builder's select once that API plan has merged — the plans are ordered, no flag is read.

### 3.6 Defaults

`default` on a field is the value the field starts with. The builder's control is the field's own control (a text box, a number box, a checkbox, the select, a date input, a chip list for a List), so a default is always a value the field accepts; a default outside the field's constraints is refused in the builder ("The default must satisfy the field's own rules.") and by the API (§8.1). Where a default is used: the New-instance seed (§6.2) and the New-document seed (`lib/schema-seed.ts`) take `default` before the "emptiest value"; the form view shows it as the field's value on a body that does not hold the field, marked as unsaved. Delivery does not apply defaults — a body is served as stored — and the site's types say `?` for an optional field whatever its default, so a consumer that wants defaults applied reads them from the component (§7).

### 3.7 The v2 form rule (supersedes the simple rule)

What the form view can edit, and therefore what `simple-schema.ts` accepts. Stated as the rule the builder's emission grammar defines, so that "buildable" and "form-editable" are one set with one exception (hand-written but drawable, below). A schema is **form-editable** when:

1. Its root is `type: object` with `properties`; `additionalProperties` is `false` or absent; `required`, `title`, `description`, `$schema` (the one accepted value), `x-quillet` (`preview`, `order`, `singleton`) are the only other root keywords.
2. Every property is one of the §3.5 rows — recognised by shape: a string with an optional `enum`, `format` from `date | date-time | uri | email`, `minLength`/`maxLength`, `default`, `x-quillet.widget` from `textarea | markdown | richtext | code` (`language` with `code`); a number/integer with `minimum`/`maximum`/`default`; a boolean with `default`; an array of one primitive kind with `minItems`/`maxItems`/`uniqueItems`/`default`; an object with `x-quillet.ref`; an object with `x-quillet.widget` from `image | video | file` (`accept`, `maxBytes`) or `link`; an object with `properties` whose own properties are all of the *leaf* kinds in this sentence — everything but another object with `properties`, a bare `$ref` and a block list (one inline level, as §3.5); a bare `$ref` to a schema name; an array whose `items` is a `oneOf` of bare `$ref`s to schema names, with `minItems`/`maxItems`. Each may carry `x-quillet.label`, `help`, `translatable`, and the annotations `title`, `description`, `$comment`, `examples`, `deprecated`, `readOnly`, `writeOnly` — annotations the form ignores and the builder does not write (so they make a schema form-editable but not buildable, §3.8).
3. Every schema reached by a bare `$ref` is itself form-editable, and the reach is at most **5** levels deep from the root and never returns to a schema already on the path (§4.3).

Anything else is not: `oneOf`/`anyOf`/`allOf` anywhere except the block-list position, `oneOf` with an inline object in it, `$ref` to a pointer (`#/…`), `patternProperties`, `additionalProperties` other than `false`, `const`, `if`/`then`/`else`, `not`, `dependentSchemas`, `propertyNames`, `pattern`, a `format` outside the four, an `enum` on a non-string, arrays of inline objects, objects deeper than one inline level, an `x-quillet` key the rule does not list. The sentences are `REASONS` in `simple-schema.ts`, kept, plus: *"Block lists may only list components; an inline object in `oneOf` is not editable as a form yet."*, *"Components nested deeper than 5 levels are not editable as a form yet."*, *"`page` contains itself, which is not editable as a form."*, and `unsupportedKeyword` for the rest.

`Analysis` keeps its three answers (`simple: true | false | null`) and `FieldSpec` gains the kinds `richtext`, `code`, `asset` (with `media: image | video | file`), `link`, `component` (with the embedded schema's own `FieldSpec[]` and name) and `blocks` (with the allowed names and each one's `FieldSpec[]`), plus `translatable`, `default` and `format` on the kinds that carry them.

### 3.8 Round trips: what reopens in the builder

A schema is **buildable** when it is form-editable **and** every node carries only keywords the builder writes (§3.5 and the root of §3.7, `order` included). So:

- A hand-edited schema inside the grammar reopens in the builder with nothing lost. Keys the builder does not write but the grammar allows absent — `additionalProperties`, `order` — are read as the builder's defaults and written back as the builder writes them, which the next save carries.
- A form-editable schema with a keyword the builder has no control for — an annotation, a property `title` (the builder writes labels as `x-quillet.label`), `examples`, `readOnly` — opens in the JSON tab with the Builder tab `aria-disabled` and *"This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON."* — the keyword and the field's dotted path, first in schema order.
- A schema that is not form-editable opens the same way with the §3.7 sentence, because it names the shape and the shape is the reason.
- A component whose closure is still loading (`simple: null`) shows the Builder tab as loading, never as disabled: a verdict about a body still in flight would blame the schema for a round trip.

The builder never rewrites a schema it did not open: the decision is made on entering the Builder tab, and a body the builder cannot represent is never round-tripped through it.

### 3.9 Validation in the builder

Client-side rules are the sentences of §3.3–§3.6, shown under the control they are about as somebody types; Save stays enabled, the server is the authority, and its 422 replaces the browser's opinion path by path: `content.properties.<name>.<keyword>` under that field's control, `content.properties.<name>.x-quillet.language` under Language, `content.x-quillet.order` under the list, `content.x-quillet.preview` / `.singleton` under their controls, `content.properties.<name>.$ref` and `…items.oneOf.<n>.$ref` (the cycle and depth rules, §4.3) under the Component or Block list target, `key` / `title` under theirs. A path with no control — reachable only through the JSON tab — is shown in the Banner as `path — message`.

Name rules the API already enforces, said early: `^[a-z0-9][a-z0-9-]*$`; `ref`, `schemas`, `asset`, `resolved-asset` and now `link` are reserved (*"`link` is reserved for the generated types."*); a name that would generate the same TypeScript name as an existing component is left to the 422, since only the server has the casing rule for certain.

## 4. Composition: components inside components

### 4.1 Embedding

A **Component** field embeds another component's structure inline: the property is `{ "$ref": "<name>" }` — the bare-name composition slice 2 §2.1 already resolves in ajv (the referenced schema's matching version is loaded into the same instance) and the dashboard's closure loader (`use-document-schema.ts`) already fetches. The instance's body holds the embedded component's fields directly under the property:

```json
{ "headline": "Spring sale", "cta": { "label": "Shop now", "link": { "href": "https://…" } } }
```

Nothing is referenced, nothing is inlined by delivery, nothing is in `refs[]`: it is structure, not a pointer. Changing the embedded component changes what every embedding component's instances must satisfy on their next save — the same rule as any schema change, and the embedding component's row in the library says "Embeds cta" so the dependency is visible.

### 4.2 Block lists and `_component`

A **Block list** field is an array whose items may be any of several components:

```json
"sections": { "type": "array", "items": { "oneOf": [ { "$ref": "hero" }, { "$ref": "cta" }, { "$ref": "faq" } ] }, "maxItems": 20 }
```

Each item in the body says which it is: **`_component`** is a reserved property, allowed on every embedded object and refused as a field name in the builder, holding the component's name:

```json
"sections": [ { "_component": "hero", "headline": "…" }, { "_component": "cta", "label": "…" } ]
```

How it is allowed without every schema declaring it: when the API compiles a schema (`schemas.service.ts`, the registration into ajv) it adds `_component` to the compiled copy as `properties._component: { "const": "<own name>" }` — optional, and when present it must equal the schema's own name. Stored bodies are not touched, so a schema without the property is still `additionalProperties: false` about everything else, and the property is never refused. The `const` is what makes `oneOf` decidable: an item that says `"_component": "hero"` matches `hero` and no other, so two components whose shapes overlap (a `cta` and a `button` both `{ label, href }`) are told apart by the name rather than by ajv failing "must match exactly one". An item without `_component` is accepted only where the list names exactly one component, which has nothing to tell apart; a list of **two or more** requires the marker on every block, added to the compiled copy's branch wrapper (422 `content.<path>`: *"Say which component this block is."*). **Changed while building it, from "optional everywhere"** — see §11: the branch a block is under decides whether a field is prose to sanitise or source to leave alone, and the union of two branches' rules destroys one of the two bodies. A block naming a component the list does not offer still gets the humanised `oneOf` failure, *"Must be one of: hero, cta, faq — say which with `_component`."* The form always writes it, the New-block menu is what sets it, and the types emit it as a literal (§8.7), so a site can `switch (section._component)`.

Meta-validation refuses `_component` as an author's own property anywhere (422 `content.<path>.properties._component`: *"`_component` is reserved for block lists."*), refuses a `oneOf` in `items` that holds anything but bare `$ref`s to schema names (422 `content.<path>.items.oneOf.<n>`: *"A block list may only list components by name."* — an inline object there is form-uneditable and the sentence says why early). A block list of one allowed component is legal: the form shows a menu of one, and the builder does not special-case it.

### 4.3 Depth and cycles

- A component may embed at most **5** levels deep, counted along `$ref` edges from the root (root = level 0; a component field on it = 1; a block list item = 1; and so on). Groups are inline and do not count. The bound is what the form view can draw and what a translator can navigate; meta-validation refuses a save that would exceed it on the edge that does (422 `content.<path>.$ref`: *"Embedding `card` here would nest components 6 levels deep; the limit is 5."*). Both directions are checked — saving `page` measures its subtree, and saving `card` measures every component that embeds it, from the environment's schema bodies (a bounded read: an environment's schemas, current versions).
- A component may not embed itself, directly or transitively, through `$ref` in any position (a property or a block list). 422 `content.<path>.$ref`: *"`page` would contain itself through `section`."* — the first cycle found, named by the schema on the path that closes it. References (`x-quillet.ref`) are pointers and do not count: a page may reference a page, and delivery cuts that by depth.
- Both checks read the batch's own entries first (`SchemaBatchCache`), so a push carrying `page` and `section` together measures them against each other rather than against what the environment held before.

### 4.4 Pages are components — end to end

A page is a component with a block list. Built in the builder:

- `hero`: `headline` (Text, required, preview), `image` (Image, `accept: image/*`), `cta` (Component → `cta`).
- `cta`: `label` (Text, required), `link` (Link, required).
- `page`: `title` (Text, required, preview), `sections` (Block list of `hero`, `cta`, `maxItems: 20`).

What the builder saves for `page` (`_schemas/page`):

```json
{
  "type": "object", "title": "Page",
  "properties": {
    "title": { "type": "string" },
    "sections": { "type": "array", "items": { "oneOf": [ { "$ref": "hero" }, { "$ref": "cta" } ] }, "maxItems": 20 }
  },
  "required": ["title"], "additionalProperties": false,
  "x-quillet": { "preview": "title", "order": ["title", "sections"] }
}
```

An instance, `landing/spring` in `en-US` (bound by `landing/_index` `defaultSchema: "page"`), as the form view saves it — "Add block ▾ Hero / CTA" appended a hero, the hero's own form (its fields, its embedded cta's fields) was filled, the image chosen from the asset picker:

```json
{
  "title": "Spring sale",
  "sections": [
    { "_component": "hero", "headline": "Everything is 20% off",
      "image": { "$asset": "01j9…" },
      "cta": { "label": "Shop now", "link": { "href": "https://shop.example/sale" } } },
    { "_component": "cta", "label": "Questions?", "link": { "ref": "support/contact" } }
  ]
}
```

The `de-DE` instance holds only what differs — `{ "title": "Frühjahrsangebot", "sections": [ … ] }` — and delivery serves the merge (v1 §4.9): a field the translation does not hold comes from `en-US` and is listed in `_meta.fallbacks`; the `sections` array, being an array, is the translation's whole array where it has one and `en-US`'s where it does not (§5). Delivered, `GET /d/v1/acme/main/content/landing/spring?locale=de-DE`:

```json
{
  "key": "landing/spring", "locale": "de-DE",
  "content": {
    "title": "Frühjahrsangebot",
    "sections": [
      { "_component": "hero", "headline": "Alles 20 % günstiger",
        "image": { "id": "01j9…", "url": "https://…/d/v1/acme/assets/01j9…", "mime": "image/png", "width": 1600, "height": 900, "alt": "…", "size": 88213, "variants": { "widths": [320, 640, 1280], "formats": ["webp", "avif", "jpeg", "png"] } },
        "cta": { "label": "Jetzt einkaufen", "link": { "href": "https://shop.example/sale" } } },
      { "_component": "cta", "label": "Fragen?", "link": { "ref": "support/contact" } }
    ]
  },
  "_meta": { "assets": [ { "path": "sections.0.image", "id": "01j9…" } ], "refs": [], "fallbacks": [] }
}
```

Assets are inlined as file storage §6.2 says; a `link.ref` stays a key (§8.4); a **Reference** field inside a section would be inlined as slice 2 §4.4 says, with its path re-based (`sections.0.related`). And the types (§8.7):

```ts
export interface Page {
  title: string
  sections?: Array<(Hero & { _component: "hero" }) | (Cta & { _component: "cta" })>
}
export interface Hero { _component?: "hero"; headline: string; image?: Asset; cta?: Cta }
export interface Cta { _component?: "cta"; label: string; link: Link }
```

## 5. Translations and the `translatable` flag

Every instance is per locale with per-field fallback: v1 §4.9 merges the requested locale's body over the default locale's, object by object, arrays and scalars as a whole, and reports the paths the default supplied as `fallbacks`. That stays. A field marked `x-quillet.translatable: false` is **shared**: it exists in the default locale only, and every surface takes it from there.

- **Editor**: on a non-default locale the field is not drawn (no control, no inherited-panel row); the group or embedded component that holds only shared fields collapses to one line, *"Shared across locales."*
- **Save** (`PUT`, `sync/bulk`) in a non-default locale: a body that holds a shared path is refused, 422 `content.<path>`: *"This field is shared across locales; edit it in `en-US`."* — refused rather than dropped, so a push never silently loses what the file says and the next diff never argues with it. In the default locale nothing changes.
- **Merge** (`documents/merge.ts`, used by validation and delivery): `deepMergeWithFallbacks` takes the set of shared paths the effective schema declares; at a shared path the base's value is the result whatever the override holds (a stored body from before the flag was set), and the path is **not** reported in `fallbacks` — it is not untranslated, it is shared. Where no schema is in force nothing changes.
- **Arrays**: v1 merges arrays as a whole, so inside a List or a Block list the flag is inert — a translated `sections` array is the translation's, blocks and all — and the builder says so (§3.4). Making a block's shared field come from the default locale would need element alignment across locales, which is a different model (§10). Inside a Group or an embedded Component, which merge as objects, the flag works at its path.
- **Types and delivery**: unchanged shapes; a shared field is simply always present from the default locale.

## 6. The library

### 6.1 Components page — `/p/:project/components?env=`

The Schemas page (`routes/_app/p.$project/schemas.tsx`) is renamed and rebuilt; `/p/:project/schemas` redirects to it, keeping `?env=`. The nav item reads "Components". Heading "Components"; under it: *"Reusable shapes of content in `<env name>`. An instance is a document made from one; a page embeds them, or holds one by reference."* Actions: "New component", "Download types" (unchanged).

The table (a `<caption>` "Components"), one row per item of `GET …/schemas`:

| Column | Content |
|---|---|
| Name | The title (`title`, §8.3) over the name in mono, linking to the edit screen; under it, when applicable, "Embeds cta, link" and "Singleton". |
| Fields | `fields` — "4 fields", "No fields". |
| Draft | "v3", or "—" for a component with no version (only `sync` could produce one). |
| Published | "v2", "Not published", or "v2 · draft ahead" when `version > publishedVersion`. |
| Instances | "12 instances", a button opening the Instances sheet (§6.4); "No instances"; "2000+ instances" at the scan's bound; for a singleton, "Singleton" linking to its instance, or "Singleton · not created yet". |
| Actions | Open · New instance (Open instance for a singleton) · Duplicate · Versions · Delete. |

Four states: `LoadingState` "Loading components"; `ErrorState` with Retry; `EmptyState` — "No components yet", *"A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere."*, action "New component"; the table, sorted by name as the API answers.

### 6.2 New instance

A dialog "New instance of Hero": **Folder** (a combobox over the environment's folders, "" for the root), **Key** (last segment, the key grammar, pre-filled from the title slugified), **Title** (optional). Create does `PUT …/documents/<folder>/<key>?locale=<default>` with `type: json`, `schema: "<name>"` — or `null` where the folder's default *is* this component, so the instance inherits — and a `content` seeded by `lib/schema-seed.ts`: every required field at its `default` or, failing one, the emptiest value of its type (`""`, `0`, `false`, `[]`; a required Group seeded recursively; a required Component seeded from the embedded schema; a required Block list as `[]`, which a `minItems` will then refuse under the field once the editor opens; media, links and references left out, as today). Every optional field with a `default` is seeded too. On success the editor opens on the new document in the form view. A key that exists is the API's 409, under Key. For a singleton the action is **Open instance**: it opens `_singletons/<name>`, creating it with the seed on first open.

### 6.3 Duplicate

Asks for a new name (pre-filled `<name>-copy`, the §3.9 rules), does `GET` the draft then `PUT …/_schemas/<new>` with the same body and title, `message: "Duplicated from <name>"`. The copy has no published version and no instances, and the dialog says so. A singleton's copy is a singleton with its own key.

### 6.4 Instances sheet

"12 instances" opens "Instances of Hero" over `POST …/schemas/<name>/validate?mode=current`: one row per document and locale — the label (`preview ?? title ?? key`, §8.3), the key in mono, the locale, a badge "Valid" or "N problems" — each a link into the editor. That is slice 2's "Validate all" sheet with the label added and the framing changed: a list of what exists that also says what is broken. The `mode` toggle stays. Four states; "No instances yet" offers "New instance"; the route's cap of 500 is stated at the foot when reached.

### 6.5 Delete

Confirms with the name. While the row's instance count is non-zero, another component embeds it (any row's `embeds` names it, §8.3) or references it (`x-quillet.ref` naming it in the loaded library's bodies), or its singleton exists, the action is `aria-disabled` with the reason — *"Used by 12 instances"*, *"Embedded by page"*, *"Referenced by page"*. That is the courtesy; the API's 409 `in_use` (§8.5) is the rule, and its `usedBy` is listed in the dialog when a count that was still loading turns out wrong.

### 6.6 Singletons

`x-quillet.singleton: true` means one instance at the fixed key **`_singletons/<name>`**, one segment deep, reserved the way `_schemas/` is — in the key grammar, in `isFolderPrefix`, on the management API and in the tree (a document under `_singletons/` draws with a pin icon labelled "Singleton") — but, unlike `_schemas/`, **served by delivery**: `GET /d/v1/…/content/_singletons/settings` is how a site reads its settings, and `list` lists the folder like any other. The binding is implicit: the effective schema of `_singletons/<name>` is `<name>` whatever `schema` or a folder default says (`schemaSource: 'singleton'`), and a `schema` on it is refused (422 `schema`: *"A singleton is bound to its component."*). It has one document per locale, like any document, and `translatable` applies.

"Exactly one" is kept by two refusals: creating a json document whose effective schema is a singleton component at any other key — 422 `schema`: *"`settings` is a singleton; its one instance is `_singletons/settings`."* (on a folder-inherited binding the message is on `content`, since there is no `schema` field to point at) — and turning the flag on while the component has instances elsewhere: 422 `content.x-quillet.singleton`: *"Delete the other instances first: 3 documents use this component."*, counted **exactly** and database-side (`countBoundTo`) rather than by the listing's bounded scan — a decision may not rest on a truncated read, because past the bound it reports zero and says yes. That refusal has a second half, held to the same rule: turning the flag on while any `_index` names the component as its `defaultSchema` — in **any** locale, since that is the set the mirror refusal on an `_index` write covers — is 422 `content.x-quillet.singleton`: *"Change the folder defaults first: 1 folder defaults to this component."*, read **unbounded** over the whole folder tree (`foldersDefaultingTo`). It is why the contradictory state is unreachable rather than merely discouraged: past a bound, the flag went on and the `_index` the API itself had accepted could never be saved again, not even to change its title, and every document written into that folder was refused as a second instance. Turning it off leaves the singleton where it is, a legal instance at a reserved key **and still bound to its component by that key** — the flag decides how many instances there may be, not what one is bound to (§8.5). It used to decide both, and that unbound a document whose stored body had been sanitised and validated against the component, so its next ordinary save stored its rich text raw, published it and delivered it. Sync: `_singletons/` is an ordinary content prefix (`content/_singletons/settings.en-US.json`), covered by `''` or by naming it.

### 6.7 Versions and "what changed"

"Versions" opens the history sheet over `GET …/versions/_schemas/<name>?bodies=1`, with one addition: each row has a **"What changed"** disclosure comparing it with the one before (the first says "First version."), and the head has a **Compare** pair — "From v2 to v4" — for any two. Restore is the existing "Restore as new draft". The diff is one pure function (`lib/schema-diff.ts`) over the root `properties`, groups, and the root settings, ordered by the newer version's `order`:

| Change | Sentence |
|---|---|
| A property in the newer only | **Added** `cta` (Component: cta) |
| A property in the older only | **Removed** `subtitle` |
| Same name, different type, widget, language, format, ref target, item kind, embedded component or allowed blocks | **Changed** `blurb`: Text → Long text · **Changed** `sections`: blocks + faq |
| Required / translatable toggled | **Changed** `headline`: now required · no longer translatable |
| A constraint or default added, removed or changed | **Changed** `headline`: max length 80 → 120 · default "" → "Hello" |
| Label or help changed | **Changed** `headline`: label "Title" → "Headline" |
| Options changed | **Changed** `size`: options + `xl`, − `xs` |
| Order changed and nothing else | **Reordered**: cta moved from 3 to 2 |
| A group's own fields | The same rows, indented under **Changed** `address` |
| Title, description, preview, singleton | **Settings**: title "Hero" → "Hero block" · now a singleton |

A body the walker cannot describe as fields — a form-uneditable schema — shows *"This version is not a builder component; compare the JSON."* with the two bodies side by side (CodeMirror, read-only), also offered under every field diff as "Show JSON".

## 7. Sync and codegen

The CLI is still out of scope (v1 §7 says what it is); this section fixes the layout it will pull and push, and confirms the API is ready.

### 7.1 Layout

```
quillet.config.ts                 sync: [...], schemas: true
quillet.lock                      unchanged; _schemas/<name> entries are ordinary entries
content/                          documents, as v1 §7.2 (content/_singletons/settings.en-US.json included)
quillet/
  schemas/
    page.json                     the exact body of _schemas/page (the JSON Schema)
    hero.json
    cta.json
  types.d.ts                      GET …/types (published); `quillet types --draft` writes ?draft=1
```

- `schemas: true` in `quillet.config.ts` is sugar for one scope entry, `{ prefix: '_schemas/', locales: [<defaultLocale>] }`, whose files live under `quillet/schemas/` rather than `content/_schemas/` and carry no locale suffix: a schema exists only in the default locale (slice 2 §2.1), so `hero.en-US.json` would say something that cannot vary. The file is the body alone; on push the CLI sets the document `title` from the body's root `title` (§2.1), so a code-first definition needs no sidecar.
- Code-first is the same push as everything else: `sync/bulk` meta-validates each `_schemas/` entry exactly as a `PUT` does, refuses a bad one at `documents.N.content.<path>`, and applies a schema and the documents bound to it in one transaction (slice 2 §3.1); §4.3's checks read the batch first. A team may write `quillet/schemas/page.json` by hand, push it, and see it in the builder — or build it, pull it, and commit it.
- `quillet/types.d.ts` is generated output, written on every `pull` and on `quillet types`, never pushed. A `default` is in the file, so a site that wants defaults applied reads `quillet/schemas/*.json` — the one place they live.

### 7.2 What the API needs now

Verified against the code, so the CLI needs no API change later:

- **`_schemas/` participates in `sync/diff` and `sync/bulk` today.** `isFolderPrefix` accepts `_schemas/` explicitly (`documents/inputs.ts`), `SyncQueryService.remoteUnder` filters by key range and locale only, and a bulk entry under `_schemas/` goes through the same key and meta-validation checks as a `PUT`. `_singletons/` joins the reserved prefixes (§8.6) and is covered the same way. Nothing else to add.
- **Reading one version** is `GET …/versions/_schemas/<name>?bodies=1` — the existing route, newest first, paged with `cursor`, up to 100 per page. No `GET …/schemas/{name}/versions/{n}` is defined: a schema's history is short, and a second route would be a second spelling of the one the history sheet reads. The cursor stays opaque.
- **Types** are `GET …/types` and `?draft=1`, unchanged in shape; the ETag makes `quillet types` a conditional request.

## 8. API deltas

Additive, and each one a promise the dashboard could not keep alone. Delivery changes in two small ways only (§8.4, §8.6).

### 8.1 `x-quillet` and meta-validation

| Key | Placement | Rule | 422 (`content.<path>.x-quillet.<key>` unless stated) |
|---|---|---|---|
| `preview: string` | root only | Names a root property of `type: string`. | `preview is a setting of the component's root.` · `"foo" is not a field of this component.` · `The preview field must be a text field.` |
| `order: string[]` | any object with `properties` | Every entry a property of that object; each once; all listed; 1–100 entries. | `"foo" is not a field of this object.` / `"foo" is listed twice.` (on `.order.<n>`) · `List every field: "cta" is missing.` · `order belongs on an object with properties.` |
| `singleton: true` | root only | See §6.6 for the instance rule. | `singleton is a setting of the component's root.` · `Delete the other instances first: N documents use this component.` |
| `translatable: false` | any property | `true` is the default and may be written; the flag is inert inside arrays (§5) and accepted there. | `Only a field can be translatable or shared.` — the root is not a property, and a component marked whole is one somebody meant to mark a field of (minted by this branch; §5 gives the flag no meaning at the root and worded no refusal for it). |
| `widget` | as today plus `richtext \| code` on strings, `video \| link` on objects | `code` requires `language`; `video` and `link` follow the object rules of file storage §8.2 (`An image, video, file or link property must have type "object".`); `ref` and a widget on one property are refused. | `Choose one of: textarea, markdown, richtext, code, image, video, file, link.` · `code needs a language.` · `A field is either a reference or an image field, not both.` — the article is chosen per widget, and the sentence was minted by this branch: "stay refused" described behaviour that had never existed. |
| `language` | with `widget: code` | From the fixed list of §3.5. | `Choose one of: plain, javascript, …` · `language needs widget "code".` |
| `accept`, `maxBytes` | with `image \| video \| file` | As file storage §8.2; `video` defaults its listing filter to `video/*`. | as there, plus `accept needs widget "image", "video" or "file".` (each key under itself) for one written anywhere else — minted by this branch, since no task had placed the two keys. |

And outside `x-quillet`:

- `default` must validate against the property's own schema (compiled once, at meta-validation; 422 `content.<path>.default`: *"The default must satisfy the field's own rules."*). Refused on an object property with a widget (`ref`, media, link) and on a block list: *"This kind of field cannot have a default."*
- `format` is limited to the API's allow-list as today (`date-time`, `date`, `time`, `uri`, `email`, `uuid`); the list does not change, but the moment does — it is refused at the gate, 422 `content.<path>.format`: *"Choose one of: date-time, date, time, uri, email, uuid."*, rather than at compile. `strict` used to bite later and elsewhere: an unregistered format is a valid *document* by the meta-schema, so it was stored and then turned every save of every document under the schema into "This schema does not compile" — a sentence about ajv, shown to whoever referenced it.
- `_component` as an author's property, block-list `oneOf` shape, depth and cycles: §4.2–§4.3.
- **Every shape the schema descent cannot walk is refused outright**, anywhere in a component, each with `unsupportedKeyword` (§3.7's sentence): `anyOf`, `allOf`, `not`, `if`/`then`/`else`, `dependentSchemas`, `dependentRequired`, `propertyNames`, `patternProperties`, `unevaluatedProperties`, an `additionalProperties` other than `false`, a `$ref` to a pointer, and a `oneOf` that is not a list of bare component names in any position. Widened from §3.7's *not form-editable* to *not storable* by this branch, and the reason is security rather than tidiness: the descent is the only thing that finds the `richtext`, `link`, `ref` and group paths, so a shape the gate accepted and the walk could not follow was a `<script>` saved, published and delivered verbatim. The gate and the walk now agree by construction. Known limit: a schema stored before this carrying one of those shapes cannot be re-saved until it is edited, and there is no report that finds them.
- Reserved names gain `link`, and `asset` and `resolved-asset` with it (§8.7, file storage §8.4): the generated module declares `Link`, `Asset` and `ResolvedAsset` whether or not this environment's schemas made it emit them, and the file is regenerated on every pull — so a name that is legal today would break a consumer's build on the day somebody adds an image field.

`xQuilletSchema` (zod) and the ajv keyword meta-schema gain the keys; `checkXQuillet` receives the node's `properties`, its path depth and whether it sits inside `items`, to apply the placement rules. `simple-schema.ts` honours `order`, `translatable`, `default`, the new widgets and `language`, and ignores `preview` and `singleton`.

### 8.2 Rich text is sanitised on save

A `richtext` value is HTML the site will render, written by an editor the site does not control, so the API is the sanitiser: on `PUT` and `sync/bulk`, before validation and hashing, every string at a `widget: richtext` path (found by the schema walk that already visits `x-quillet` positions) is passed through **`sanitize-html` 2.17.7** with a fixed allow-list — tags `p br strong em u s a h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code hr`; attributes `a[href title]` with `href` schemes `http https mailto tel` only; no `style`, `class`, `id`, event handlers, `img`, `iframe`, `script`, `svg`; text-only content otherwise. Pure JavaScript, no `jsdom`, an allow-list by design — which is why it is taken over DOMPurify, whose server build needs a DOM. The stored body is the sanitised string, the answer carries it, the editor replaces its draft with the answer as after any save, and sanitisation is idempotent, so a pull after a push converges. `maxLength` is measured after sanitising. A `richtext` value that is not a string is ajv's business as today. The dashboard's editor is **TipTap 3.31.3** (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`), configured to the same allow-list (StarterKit's bold, italic, strike, underline, headings, lists, blockquote, code block, horizontal rule, hard break, plus `Link`), emitting `editor.getHTML()`; the API stays the authority, and the two lists are one constant published in the OpenAPI description so a code-first author knows what survives. The Code field's editor is CodeMirror with the language package loaded lazily per language (`@codemirror/lang-javascript` 6.2.5 for `javascript | typescript | jsx | tsx`, `lang-html` 6.4.12, `lang-css` 6.3.1, `lang-yaml` 6.1.3, `lang-python` 6.2.1, `lang-sql` 6.10.0, the existing `lang-json` and `lang-markdown`; `plain` and `shell` unhighlighted).

### 8.3 Listing and document views

- `SchemaSummary` gains `title: string | null` (the draft body's root `title`, else the document's `title`, else `null`), `fields: number` (root `properties` count), `embeds: string[]` (the names this schema reaches by bare `$ref`, direct only, sorted) and `singleton: boolean`. `documents` stays, unrenamed.
- `DocumentView`, listing items and `ValidateResult` gain `preview: string | null`: the value of the effective schema's `x-quillet.preview` property in the document's **current** body when it is a non-empty string, cut to 120 characters; `null` otherwise. Stored on `documents.preview`, extracted on every save beside `refs[]`, from the schema version the save was validated against — and re-derived at publish whenever publish rewrites the stored body (§8.2), beside the content and the hash, so a label is never drawn out of markup the stored version no longer holds. Known bound, in the route description: changing a component's preview field relabels an instance on its next save. The dashboard's label for an instance everywhere is `preview ?? title ?? key`.
- `DocumentView.schemaSource` gains `'singleton'` and `'key'`, so the full list is `'document' | 'key' | 'folder' | 'singleton' | null` — `document` for this row's own `schema`, `key` for the one it inherits from the default locale's row (§11), `folder` for a `defaultSchema`, `singleton` for `_singletons/<name>`.

### 8.4 Links

For a `widget: link` property the API validates the value after ajv, where it validates reference targets today: an object with optional `label` (string ≤ 200) and exactly one of `href` (a string, `uri` format, scheme `http | https | mailto | tel`) or `ref` (a key of a live json document in the environment; not `_index`, not `_schemas/…`, not the document itself). 422 `content.<path>`: *"A link needs either `href` or `ref`."*, *"Use an http, https, mailto or tel address."*, and the reference sentences of slice 2 §3.1 for `ref`. A link's `ref` is added to `refs[]` (the walk is schema-positioned, so the plain string is recognised there), which makes the delete guard and the references route cover it; delivery leaves links exactly as stored — a link wants the target's key for the site to route, not its body — and does not list them in `_meta.refs`. The generated type is `Link` (§8.7).

### 8.5 Deleting a binding is refused

Today's `in_use` guard reads `refs[]`, so deleting `_schemas/hero` while `landing/*` is bound to it succeeds and leaves instances naming a schema that no longer exists. Now `DELETE …/documents/_schemas/<name>` and a `sync/bulk` deletion of it are refused with 409 `{ error: 'in_use', message: 'This component is in use.', usedBy: [{ key, locale }] }` (first 50, sorted) while: a live json document is bound to it — directly (an indexed query on `schemaName`), by the default locale's row for its key (which is that row's *effective* schema, so its stamp counts as well as its `schemaName`: two clauses, not one), by folder default, as its singleton, or by the `boundSchema` stamped on its own row — all **five** in one exact database-side count (`countBoundTo`), never the listing's bounded scan, which under-reports past 2 000 rows and would let a component be deleted underneath a live instance; or another schema embeds or references it (`$ref` or `x-quillet.ref` naming it, in the environment's current schema bodies). Documents and schemas being deleted in the same batch do not count, as `assertKeysFree` already excludes what is `going`; the refusal is for the whole batch.

**The invariant, stated once**: *no operation may leave a document whose stored body was written under a binding without that binding.* A bound body is sanitised on the way in and again at publish; an unbound one is stored exactly as it was sent and delivered the same way, so taking a binding away from a document that already has one is how a `<script>` reaches the public API. Deleting the component was only half of it. The other halves:

- **A folder's `_index`.** `DELETE …/documents/<folder>/_index` in the **default locale** — the only row folder settings are read from (`effectiveSettingsFor`) — is refused with the same envelope and its own sentence, 409 `{ error: 'in_use', message: 'This folder binds documents to a component.', usedBy: [{ key, locale }] }`, while that folder's own `defaultSchema` is what binds live documents under it (`boundByFolder`, through the same `countBoundTo` narrowed to the one folder, so the two refusals are one reader asking one question two ways round). Refusal rather than rebinding: a folder can bind unboundedly many documents while a refusal is bounded and predictable. A document bound nearer — by its own `schema`, by its key's default-locale row, or by a deeper folder — is not bound by this folder and does not count; nor does one deleted in the same batch. An `_index` in any other locale, one whose folder names no default, and one under `_schemas/` or `_singletons/` (where a `defaultSchema` is inert) bind nothing and are never refused for this.
- **A save that clears a row's own `schema`.** A `PUT` or a `sync/bulk` entry carrying `schema: null` for a live document whose effective schema would then be `null` is refused 422 on `schema`: *"This document is bound to `<name>`; delete it to write a body without one."* (`assertStaysBound`, measuring the binding before the write against the binding after, both through `effectiveSchemaOf`, so the two answers cannot drift). A write always carries a body, so unbinding and supplying content is one call from bound-and-sanitised to raw-on-delivery. It stays legal wherever nothing is unbound by it: a document that does not exist yet, a soft-deleted one — which is not served, so no stored body is left unbound by writing over it — one that was never bound, and the dashboard's New instance in a folder whose default *is* the component (§6.4), which is what that `null` is for. Two bindings can be taken away by one write, not one: a row's own `schema`, and — as the bullet below says — the folder's `defaultSchema`, because a save of `<folder>/_index` *is* the write that puts the folder's default down. The key's default-locale row and the reserved singleton key are the two that are written down somewhere the request is not.
- **A save of a folder's `_index` that leaves the `defaultSchema` out.** The same removal as deleting that `_index`, made from the other side, and answered identically: 409 `{ error: 'in_use', message: 'This folder binds documents to a component.', usedBy: [{ key, locale }] }`, through the same `boundByFolder` the deletion asks — one reader asked two ways, so the 200 and the 409 cannot drift. Decided on the settings **as parsed**: `parseFolderSettings` drops a field it cannot read rather than refusing the body, so `{"defaultSchema": 12345}` and `{"defaultSchema": "NOT A NAME!!"}` are removals like any other, while a well-formed name for a component that does not exist keeps the binding and fails closed on the next save. Naming a *different* component is not a removal — the documents move to it, and none is left bound to nothing. The default locale's `_index` alone, for the reason the deletion gives. Known bound: a batch applies its writes before its deletions, so emptying an `_index` and deleting the documents it binds is two pushes, exactly as deleting it is two steps.
- **Moving the project's `defaultLocale`.** Every binding above is read from a row at the project's *default locale* — a key's from its default-locale row, a folder's from the default-locale `_index`, a component from `_schemas/<name>`, which may exist only in the default locale (slice 2 §2.1). So `PATCH /api/v1/projects/{slug}` with a new `defaultLocale` moved all of them at once, touching no document, and the next ordinary save stored, published and delivered a `<script>`; the same request also made every component unreadable and every explicitly-bound document unsavable. It is now refused 409 `{ error: 'in_use', message, usedBy: [{ env, key }] }` — the `LocaleInUse` envelope, since it is the same kind of answer — while any binding source would say something different at the new locale (`bindingsMovedBy`). `usedBy` names the rows a binding is *read from*, because those are the rows that would have to move. **This is the guard that ends the class** rather than adding a seventh: it makes the row a binding is read from immovable, instead of chasing each thing that can move it. The cost is stated rather than hidden: a project holding a component cannot change its default locale, because a schema cannot be prepared at the new one — that is a migration, and the previous behaviour was to perform it silently and wrongly.
- **`_singletons/<name>` when the flag goes off.** The key is the binding, flag or no flag (§6.6, §8.6), so nothing is unbound by it and the flag-off stays legal — the one sanctioned case, and the only one of the four that needs no refusal because the binding never leaves.

**The layer under all of them**: `Document.boundSchema`, the component a row's stored body was written under, stamped on every save and consulted by `effectiveSchemaOf` only where all four inheritance routes say nothing — on the row being resolved, and on the **default locale's row for its key**, which is read first of the two because what binds a key is that row's *effective* schema and both locales of a key have to be measured against one component. The refusals above are where the rule is *enforced* — they are visible, actionable and name what to fix — and the stamp is what holds if a route with no guard is ever found: a row that had a binding cannot end up with none. It is deliberately a floor and not a ceiling, for a reason that is easy to get backwards. Read *first*, a stamp would freeze a binding in place: a key whose default-locale row is rebound would keep its translations on the old component, and a translation is validated as its own fields merged over the default locale's body, so the two halves of one key would be measured against two different components and the translation would become unsavable — the frozen state §6.6's own rounds exist to prevent. Read *last*, it changes no answer inheritance has. The refusals are also decided **without** it (`assertStaysBound` measures before against after with the stamp left out), because a backstop that silences the guard it backs is worse than no backstop: `schema: null` would quietly become a no-op instead of the 422 that tells its author what to do. The **delete guard is the opposite case and does count it** (`countBoundTo`'s fifth clause, and the second half of its key clause for the translations resolving through a stamp-bound row): it asks only whether *any* binding exists, so reading the stamp silences nothing, and leaving it out let a component be deleted out from under a row bound by the stamp alone — reachable in five ordinary calls, and permanent, because the stamp survives a delete and every route to saving that row again is then a 422. Which is the same fact from the other side: **deleting a bound row does not make its key writable unbound again**. The row comes back stamped, so the advice in `assertStaysBound`'s sentence gets the document out of the way rather than the binding. `apps/api/scripts/migrate.ts` back-fills it on the deploy that introduces it, resolving each row's binding through the same `effectiveSchemaOf`; a second layer that covered only content written afterwards would protect nothing that already exists.

### 8.6 The `_singletons/` folder

`key.util.ts` reserves `_singletons` beside `_schemas` and `_index`; `isFolderPrefix` accepts `_singletons/`; a key under it is exactly one segment deep and must name an existing component with `singleton: true` (422 `key`: *"`_singletons/<name>` needs a singleton component called `<name>`."*). Delivery serves and lists it. `effectiveSchemaOf` answers the name with `schemaSource: 'singleton'` whether or not `<name>` still carries the flag, so it needs no read of the environment to do it: the key *is* the binding, which is exactly how `assertUnderSingletons` already words the refusal of a `schema` on such a key — *unconditionally, flag or no flag* — and two readers of one rule is how a body ends up unmeasured. With the flag off `_singletons/<name>` is a legal instance at a reserved key, still bound, exactly as §6.6 says. The name it answers always names a component the environment still holds, because the delete guard counts `_singletons/<name>` as bound to `<name>` with no regard for the flag either. Only the key grammar can be pure, so the instance rule of §6.6 runs in `writeInSession` rather than in `prepareWrite`: whether the component exists and carries the flag is a question about the environment, and it has to be asked in the session so a push that writes the component and its singleton together sees both. `prepareWrite` keeps the half that needs nothing read — the key names exactly one component, and the document is json.

### 8.7 Types

`GET …/types` emits, per component, one named interface; an embedded component is the **named type** (a bare `$ref` is already rewritten to `#/$defs/<name>`, which the tool emits by name); a block list is a union of the components it names (`oneOf` of pointers, which the tool emits as a union); every interface gains `_component?: "<name>"` first, from the compiled copy's `const` (§4.2) — **optional** on the interface, because a component embedded as a field, or listed alone, carries no marker and never has to. A block list naming **two or more** components is the one place the marker is required on the wire (§4.2 puts `required: ["_component"]` on every branch), so that list is typed as one intersection per member — `Array<(Hero & { _component: "hero" }) | (Cta & { _component: "cta" })>` — which is what narrows in both directions (a block that is not a `cta` is a `hero`) and what lets an exhaustive `switch` be checked. The bare optional marker narrows only in the positive, and would license a block with no marker at all, which the API answers 422 to. `richtext`, `code`, `date`, `date-time`, `uri`, `email` are `string`; media are `Asset` (file storage §8.4); a link is the new `Link`:

```ts
export type Link = { label?: string; href: string; ref?: never } | { label?: string; ref: string; href?: never }
```

`link` joins the reserved names, and so do `asset` and `resolved-asset` — the module declares `Asset` as file storage §8.4 words it, the `{ "$asset": … }` pointer or the file delivery puts there, which is the same duality `Ref<T>` has. `translatable`, `default`, `order`, `preview`, `singleton`, `language`, `label` and `help` are annotations the generator ignores, and the whole `x-quillet` keyword is stripped before the tool reads the schema. `minItems` and `maxItems` go with them, for a sharper reason than tidiness: `json-schema-to-typescript` turns a bounded array into one tuple alternative per legal length, so §4.4's own page — a block list of at most twenty — typed as twenty-one tuples and a site that appended a block stopped compiling. A length is a rule the API enforces on save; the type is an array of the block union, however long the list gets. A singleton has no type of its own: the site reads `_singletons/settings` as `Settings`.

### 8.8 OpenAPI

`schema.d.ts` regenerated; the drift test covers every changed view. Route descriptions updated where a rule above is stated (`documents.put`/`sync.bulk`: sanitisation, shared-field refusal, singleton rule, delete guard, `preview` extraction; `schemas.list`: the new fields; `types`: `_component` and `Link`; the README's `x-quillet` table).

## 9. Testing strategy

- **Dashboard unit (vitest, msw double in `test/msw`)**: `lib/schema-builder.ts` — every §3.5 row emits exactly its schema and parses back (emit → parse → emit is identity), each non-buildable keyword yields the §3.8 sentence naming keyword and field, `order` complete, `required` in field order, defaults typed per control, `_component` refused as a name; `simple-schema.ts` — the §3.7 rule for every new kind, the block-list-of-inline-object, depth-6 and cycle sentences, `order` sorting, `translatable` and `default` carried, `Analysis.simple === null` while a closure loads; `lib/schema-diff.ts` — every §6.7 row; the field list — add, remove (confirm carries the count), Alt+Arrow with announcement and refocus, native drag via synthetic events, the 100/50 bounds, no drag across a group; the form view — "Add block ▾" writes `_component`, nested component forms, block remove/reorder, the rich text editor round-trips the allow-list, the code editor loads its language lazily, date/datetime/url/email controls with client-side `format` results pinned (cfworker asserts `format`; the test records which of the four it refuses so the sentence is never a surprise), link control (URL box / instance picker, one of the two), video picker filtered to `video/*`, shared fields hidden on `de-DE`; the builder — 422 paths mapped per §3.9; Components page four states; New instance seeds defaults, sends `schema: null` on a matching folder default, opens the singleton; Duplicate; Delete gating from all three reasons; Instances sheet with `preview ?? title ?? key`; the `/schemas` redirect. Handlers extended for every new field and refusal.
- **Dashboard e2e (Playwright, real API; `e2e/schemas.spec.ts` → `components.spec.ts`)**: build `cta`, `hero` and `page` of §4.4 through the form, save, reopen — the JSON tab shows the emission; reorder two fields with the keyboard, save, reload — the order persists (the §2.2 regression); switch to JSON, add `examples`, switch back — Builder tab `aria-disabled` with the sentence; try to embed `page` in `hero` — the cycle sentence under the target; New instance of `page` opens the form, "Add block ▾ Hero" fills a hero with an embedded cta and an image from the picker, save, publish, delivery answers §4.4's shape with `_component` and the asset inlined; the `de-DE` instance hides a shared field and delivery serves it from `en-US` without a `fallbacks` entry; Versions shows "Added `cta`" and Restore makes v3; Delete disabled at "Embedded by page", enabled after `page` is deleted; a singleton's "Open instance" creates `_singletons/settings` and "New instance" is absent. axe (`wcag2a`, `wcag2aa`) on the page, the builder (both tabs), the block editor, the Instances and Versions sheets, at 1280 and 1024. Nothing may be listening on `:3000` or `:5173` beforehand — Playwright reuses both.
- **API e2e (Jest + supertest)**: every §8.1 sentence, placement included; `_component` injected on compile and absent from stored bodies; `oneOf` decided by `_component` for two overlapping components, the humanised sentence without it; depth 5 accepted and 6 refused in both directions, a two-schema cycle refused per entry and inside one batch; sanitisation on `PUT` and bulk (a `<script>` and an `onclick` gone, `maxLength` after), idempotence; shared-field refusal on `de-DE`, merge takes the base at a shared path and omits it from `fallbacks`, the array case inert; link shape, schemes, `ref` target checks, `refs[]` extraction, delivery untouched; `preview` extraction; `GET …/schemas` new fields; 409 `in_use` for direct, folder-inherited, singleton, embedding and referencing cases, and not when the dependants go in the same batch; `_singletons/` grammar, implicit binding, the two singleton refusals, delivery serving it; types golden file with the doc comment, `_component` literals, the block-list intersections, `Link`, `Asset`; a reorder-only `PUT` with `order` appends a version.
- **Browser verification** before calling the slice done: the README's "Browser verification" section gains the §4.4 walk — build the three components, make the page, translate it, publish, `Download types`, delete refused — against the local stack.

## 10. Out of scope, noted

- The CLI itself (§7 fixes what it will read and write).
- Migrating instances when a field is renamed or removed; the builder warns with the instance count (§3.3).
- Nesting inline groups beyond one level (embedding is the way to nest, to the cap of five); conditional fields; field-level permissions; component inheritance (`allOf`) — JSON-only, form-uneditable, with the sentence that says so.
- Rich text as portable text / a block model; v1 stores sanitised HTML. Video by external URL; v1 is asset only. Colour, tags, geo-point types. Element-aligned translation inside lists (§5).
- A `oneOf` of inline objects in a block list, `patternProperties`, `if/then` and the rest of §3.7's refusal list: JSON-only.

## 11. Open questions resolved

| Question | Taken | Why |
|---|---|---|
| A new "component" model or the schema document? | The schema document, unchanged. | Versions, publishing, sync, references, types and `in_use` already exist for it. |
| Field order | Explicit `x-quillet.order`. **Changed from the recommendation.** | `contentHash` sorts keys; a same-hash `PUT` is a no-op and `sync/diff` says unchanged, so key position cannot carry order. |
| Title and description | Standard root `title`/`description`, not `x-quillet`. **Changed from the recommendation.** | Already accepted and meaningful; `description` already reaches the `.d.ts`; a second spelling is two places for one fact. |
| Embedding | Bare `$ref`, which the validator and the closure loader already resolve. | Nothing new to build for the model; the form learns to draw it. |
| Telling blocks apart | `_component` injected as `const` on compile, optional in bodies. | Makes `oneOf` decidable, keeps stored bodies and `additionalProperties: false` untouched, and gives TypeScript a discriminant. |
| Depth and cycles | 5 levels along `$ref` edges; no self-embedding; both refused at save, batch-aware. | The form and a translator have to be able to reach the bottom; a cycle has no bottom. |
| Rich text storage and sanitiser | Sanitised HTML; `sanitize-html` 2.17.7 on the API. | Pure JS allow-list, no DOM on the server; DOMPurify needs `jsdom`. |
| WYSIWYG editor | TipTap 3.31.3 (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`). | ProseMirror-based, headless, configured to the same allow-list. |
| Link shape | `{ label?, href \| ref }` validated by widget, `ref` a plain key in `refs[]`, never inlined. | A link wants the target's key, not its body; the delete guard still covers it. |
| Shared (non-translatable) fields | Refuse on save in other locales; base wins in the merge; not a fallback. | Refusing keeps files and diffs honest; dropping silently would not. |
| Defaults | `default` keyword, validated at meta-validation, applied by seeds and the form, never by delivery. | A body is served as stored; the file the CLI pulls holds the defaults. |
| Formats | `date`, `date-time`, `uri`, `email` — the API allow-list already has all four; the client asserts them and the server rules. | No new format machinery. |
| Singleton key | `_singletons/<name>`, reserved, served by delivery, implicitly bound, uniqueness enforced by two refusals. | "Exactly one" has to be an API rule or it is a suggestion. |
| Preview label needs a body | Stored derived `documents.preview`, extracted on save. | Listings carry no bodies, and shipping them to draw a list is what `refs[]` exists to avoid. |
| Rename `documents` to `instances` | Keep `documents`; add `title`, `fields`, `embeds`, `singleton`. | Compatibility; "instances" is the dashboard's word. |
| Drag and drop | Native HTML5 events, keyboard first, no dependency. | The dashboard already has a keyboard reorder model; a library would add a second. |
| Single-version read route | None; `GET …/versions/{key}?bodies=1`. | Exists, paged, already read by the history sheet. |
| Media in the builder | Emitted per the file storage spec plus `video`; visible once that API slice has merged. | Today's `x-quillet.widget` refuses them; the plans are ordered rather than flagged. |

Settled while building it, in the same voice:

| Question | Taken | Why |
|---|---|---|
| Where the singleton rules run | `writeInSession`, not `prepareWrite`. **§8.6 amended to say so.** | All three read the environment — which names are singleton components — and `prepareWrite` is the half of a write that asks the database nothing. Only the key grammar is pure. |
| Which `format`s a schema may name | The API's existing six (`date-time`, `date`, `time`, `uri`, `email`, `uuid`), now refused at the gate with a sentence rather than at compile. | §8.1 says nothing changes about the allow-list; the builder writes four of them, and the other two make a schema form-editable but not buildable. A refusal on the schema is better than one on whoever referenced it. |
| Where `preview` is read from | The document's own body as written, not the merge. | It is a fact about this row, as `refs[]` is. A translation that does not carry the preview field has none, and the dashboard's label falls back to the title and then to the key. |
| Whether `_component` is injected for the browser too | Yes, and the rule is published: injected at compile into `properties` as `{ "const": "<own name>" }`, first, never in `required`, on every registered schema, never stored. | The dashboard compiles the same schemas in the browser; two spellings of the discriminant would be a type TypeScript trusted and ajv did not. |
| The shared-path set's home | `deepMergeWithFallbacks`' fourth argument. | Save, publish, delivery and the validate report are contractually required to resolve a translation the same way (§4.9); one merge with one extra argument is the only shape that keeps that true. |
| Whether `_component` is required in a block list | Required where the list names **two or more** components; optional in a list of one, and on an embedded component. **Reverses the first answer, which was "always optional".** | Which component a block is decides whose rules it is under — prose to sanitise or source to leave alone, a link to check or a plain string — and the union of two branches' rules destroys one of the two bodies. The cost is a migration: a list grown from one component to two makes its stored blocks unsavable until each carries the marker, which is a loud refusal and a one-property fix rather than a body silently mangled. |
| A schema shape the descent cannot walk | Refused on save, everywhere in a component, not merely marked un-buildable (§8.1). | The descent is what finds the `richtext`, `link`, `ref` and group paths, so an accepted-but-unwalked shape is how a `<script>` reached delivery. The gate and the walk agree by construction, and the spec already calls every one of those shapes form-uneditable. |
| A document's schema binding in a translation | The **key's**, not the locale row's: a row that names no schema falls back to the default locale's row before the folder default, and `schemaSource` gains `key` to say so. What that row supplies is its own **effective** schema — its `schemaName`, and, after the folder default has had its say, the `boundSchema` stamped on it (`defaultLocaleBindings` returns both halves). Reading its `schemaName` alone left every translation of a key bound only by that stamp bound to nothing, one save from a `<script>` on the public delivery API, while the row beside it reported the component. | A binding is a property of the key. Deciding it per locale left a translation bound to nothing, so its prose was never sanitised and its references never checked — and the same body was accepted in one locale and refused in another. |
| Deleting the row a key's binding is written on | The binding **survives the delete**: it is read from the default locale's row whether or not that row is soft-deleted, at the one place a key's binding is read (`defaultLocaleBindings`). The delete also stamps the resolved name onto every remaining live row of the key, before the row is marked deleted and in the same transaction — both routes to a delete hold one. Past `MAX_REBOUND` (100) rows the delete is refused with 409 `in_use`. | The binding is the key's, but it is *stored* on the default locale's row, so a reader that skipped a deleted row silently unbound every translation — a body sanitised a moment before was stored raw, delivered raw, no longer validated or reference-checked, and the component became deletable underneath a live instance. Stamping alone closes only half of that: it reaches the rows that exist when the delete runs, and a translation created *afterwards* was still bound to nothing while the rows beside it reported the component — four ordinary calls, no race, a `<script>` on the public delivery API. Reading the deleted row closes both halves at the source; the stamp stays because an explicit binding on each row is cheaper to reason about, and refusing past the bound fails closed. |

## 12. Success criteria

1. A person builds `cta`, `hero` and `page` (§4.4) entirely in the form, with one field of every type among them; each instance opens in the form view with every field drawn, and the JSON tab shows exactly the §3.5 emission.
2. A page instance with two blocks, an embedded cta, an image and a link is saved, translated (a shared field hidden on `de-DE`), published, and delivered in §4.4's shape — `_component` on each block, the asset inlined, the link's `ref` a key, the shared field from `en-US` and not in `fallbacks`.
3. Reordering two fields survives save and reload; a repository that reorders two fields in `quillet/schemas/hero.json` pushes a new version rather than "unchanged".
4. A `<script>` pasted into a rich text field is gone from the saved body and from delivery; the editor shows the sanitised text after the save.
5. The library lists every component with title, field count, embeds, versions and instance count; "12 instances" opens the sheet with every instance linked and labelled by its preview field; a singleton shows "Open instance" and its one instance lives at `_singletons/<name>`.
6. A hand-written schema with `examples` opens in JSON with the Builder tab disabled and the sentence naming the keyword and field; `page` embedding itself is refused with the cycle sentence; six levels are refused with the depth sentence.
7. Versions shows "Added `cta`" between two versions and restores an old one as a new draft.
8. Deleting a component with instances, or one another component embeds or references, is refused in the dashboard before the attempt and by the API at it (`sync/bulk` included), with the referrers named.
9. `GET …/types` emits the description as a doc comment, `_component` literals, the block-list intersections, `Link` and `Asset`, and the file type-checks against a page that switches on `section._component`, against one that rules a name out and reads the other's field, and against a `switch` whose `default` assigns the block to `never`.
10. Every new screen renders its four states at 1280 and 1024 px with no horizontal scrollbar and zero axe violations; every error sits under the field it is about.
