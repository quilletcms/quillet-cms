import type { AuthOptionsView } from '@/api/hooks/auth'
import {
  type AboutView,
  type AccessView,
  assetId,
  DEFAULT_LOCALE,
  deliveryId,
  folderDefaults,
  fx,
  hash,
  keyBindings,
  NOW,
  pdfBytes,
  resetAssetCounter,
  resetFolderCounter,
  resetWebhookCounters,
  webhookId,
  type CompareItem,
  type DeliveryDetailView,
  type DocumentView,
  type EnvironmentView,
  type FolderView,
  type KeyView,
  type MemberView,
  type PersonalTokenView,
  type ProjectView,
  type PromotionView,
  type StoredAsset,
  type ApproveBody,
  type UserView,
  type VersionView,
  type WebhookView,
} from './fixtures'

/** The role the signed-in person holds in every project the handlers serve. */
export type Role = MemberView['role']

/** `key@locale`, the identity a document has within one environment. */
export type DocumentId = string

/** What a translation was reviewed against, as `POST …/review` records it. */
export type TranslationReview = {
  sourceLocale: string
  sourceVersion: number
  version: number
  reviewedBy: string
  /** ISO 8601, as the wire carries it. */
  reviewedAt: string
}

export function documentId(key: string, locale: string): DocumentId {
  return `${key}@${locale}`
}

/**
 * The world the handlers answer from.
 *
 * One mutable object so a test can arrange a scenario in a line — `state.me =
 * null` for the signed-out case, `state.role = 'viewer'` for the read-only one,
 * `state.projects = []` for the empty state — instead of re-declaring a handler
 * to say the same thing.
 */
export type HandlerState = {
  /** `null` means nobody is signed in: every session route answers 401. */
  me: UserView | null
  /** The caller's role in whichever project is being asked about. */
  role: Role
  projects: ProjectView[]
  environments: EnvironmentView[]
  documents: Map<DocumentId, DocumentView>
  versions: Map<DocumentId, VersionView[]>
  /**
   * What each translation was last reviewed against, by document id.
   *
   * Beside the documents rather than on them: `DocumentView` is the API's own
   * shape and carries no review — the review is reported through the
   * translations view, which is exactly where the handlers read this.
   */
  reviews: Map<DocumentId, TranslationReview>
  /**
   * What an environment other than `main` holds, where it differs from it.
   *
   * The document map above is one environment's worth, and the promote screen
   * is the first thing in the dashboard that reads two of them at once: the
   * row diff asks for the same key on both sides. A row here wins for every
   * environment but `main`; a key with nothing here falls back to `main`'s, so
   * every test written before there was a second environment still reads what
   * it always read.
   */
  sourceDocuments: Map<DocumentId, DocumentView>
  /**
   * The report `POST …/compare` pages through, in `(key, locale)` order.
   *
   * Stated rather than derived from the two document maps: a compare is the
   * API's own classification of two heads — with `metadataDiffers`, the
   * `missingRefs` walk and the type conflict in it — and a double that
   * recomputed it would be asserting the dashboard against a second
   * implementation of §4.3 rather than against the shapes §4.2 promises.
   */
  compare: CompareItem[]
  /** The records `GET …/promotions` lists and `GET …/promotions/:id` answers. */
  promotions: PromotionView[]
  /**
   * How many documents each environment other than `main` holds.
   *
   * The document map is one environment's worth — `main`'s — so a second
   * environment's count has to be stated rather than derived. Seeded large,
   * so a confirmation that names it is visibly not counting the main list.
   */
  environmentDocuments: Map<string, number>
  keys: KeyView[]
  /**
   * The project's access groups and limits, as `GET …/access` answers them:
   * groups by name, limits by kind then path. Keys name their group by name
   * too, on `KeyView.group`, so a rename has both to follow.
   */
  access: AccessView
  /** The signed-in person's own tokens — not a project's, so nothing scopes them. */
  tokens: PersonalTokenView[]
  members: MemberView[]
  /** Every registered account, so a login or an invitation can miss. */
  accounts: UserView[]
  /**
   * The one password every account signs in with, and what `POST
   * /auth/password` replaces — so a test can see that a change landed, and
   * that a refused one did not.
   */
  password: string
  /**
   * Whether the signed-in account has a password at all — what `auth/me`
   * reports as `hasPassword`. False is an account a GitHub or Google sign-in
   * created, which `POST /auth/password` lets set a first one without a
   * current one, and which then has one.
   */
  hasPassword: boolean
  /** What `GET /auth/options` says the sign-in page may offer. */
  authOptions: AuthOptionsView
  /**
   * What is wrong with the authorization request, field by field, or `null`
   * for one the API accepts.
   *
   * Set, both authorize routes answer it as the API's 422 — the approval page
   * draws it and goes nowhere, because the redirect URI may be what is wrong.
   */
  oauthRequestProblem: Record<string, string> | null
  /** Every approval posted, in order, so a test can see what was sent and that nothing was. */
  oauthApprovals: ApproveBody[]
  /** What `GET /about` says is running. */
  about: AboutView
  /**
   * Each folder's `defaultSchema`, by the prefix it applies to.
   *
   * The one authority on an inherited binding: the views derive
   * `effectiveSchema` from it, the seed writes the matching `_index` bodies,
   * and a `PUT` to an `_index` keeps it current. The same object as
   * `folderDefaults` in `fixtures.ts`, which is where a fixture minted outside
   * a handler reads it — see the note there for why it cannot live here alone.
   */
  folderDefaults: Map<string, string>
  /**
   * The own `schema` of each key's default-locale row, by key.
   *
   * The authority on the `key` source of a binding: a translation that names no
   * schema of its own is bound by this, and only where it says nothing does the
   * folder get a say. The same object as `keyBindings` in `fixtures.ts` — see
   * the note there for why it cannot live here alone.
   */
  keyBindings: Map<string, string>
  /** Every folder of the project's media library, in no particular order. */
  folders: FolderView[]
  /** Every asset of the project; the handlers sort newest first. */
  assets: StoredAsset[]
  /** The project's `assetBytes` counter, kept in step by upload and delete. */
  assetBytes: number
  /** `ASSET_PROJECT_QUOTA_BYTES`; `null` is unlimited. */
  quotaBytes: number | null
  /** `ASSET_MAX_BYTES`, echoed as `ProjectView.limits.assetMaxBytes`. */
  assetMaxBytes: number
  /** Uploads left before the limiter answers 429; `null` never limits. */
  uploadsUntilRateLimited: number | null
  /** A project's webhook subscriptions, oldest first, at most twenty (§3.1). */
  webhooks: WebhookView[]
  /**
   * The log, by subscription id, newest first — the order the listing serves
   * and the order a redelivery is prepended in.
   */
  deliveries: Map<string, DeliveryDetailView[]>
  /**
   * Test events left in this minute for the whole double (§9.5 caps it per
   * subscription; one counter is enough to reach the 429 from a test, and the
   * double says so).
   */
  testEventsLeft: number
  /**
   * Preview tokens left in this minute (§5 caps the mint at 30 a minute per
   * person). A count rather than a clock: the 429 is reachable from a test
   * without one, and nothing here has a minute to wait.
   */
  previewMintsLeft: number
  /**
   * Rebuilds left in the hour (API §5.5 caps it at five per *environment*). A
   * count rather than a clock: the 429 is reachable from a test without one.
   */
  reindexLeft: number
  /** What the next rebuild answers, so a test can assert on the sentence it produces. */
  reindexed: { documents: number; entries: number }
}

/**
 * What `staging` holds where it differs from `main`, and the report about it.
 *
 * The two go together on purpose: every row of `COMPARE` names a key that is
 * either in `SOURCE` (the source has it) or only in the seeded `main` map (the
 * source does not), so expanding a row fetches two bodies that really do
 * differ the way the report says they do.
 */
function sourceRows(): DocumentView[] {
  return [
    // `changed`: the same key, a longer body, and seven versions behind it.
    fx.documentView({
      key: 'docs/intro',
      type: 'md',
      title: 'Intro',
      version: 7,
      content: '# Intro\n\nNow with more words.',
    }),
    fx.documentView({
      key: '_schemas/hero',
      title: 'Hero',
      version: 2,
      content: structuredClone(fx.heroSchema),
    }),
    fx.documentView({
      key: 'landing/autumn',
      title: 'Autumn',
      version: 3,
      content: { title: 'Autumn sale' },
    }),
    fx.documentView({
      key: 'landing/spring',
      title: 'Spring',
      version: 4,
      content: { title: 'Spring sale, at last' },
    }),
    fx.documentView({
      key: 'notes/re_indexing',
      title: 'Reindexing',
      version: 2,
      content: { title: 'Reindexing' },
    }),
  ]
}

/**
 * One row of every status §4.3 has, plus the three a row can be marked with.
 *
 * `(key, locale)` ascending, which is the order §4.2 promises and the order the
 * compare handler pages through.
 */
function compareRows(): CompareItem[] {
  const row = (over: Partial<CompareItem>): CompareItem => ({
    key: 'landing/spring',
    locale: DEFAULT_LOCALE,
    status: 'changed',
    type: 'json',
    targetType: 'json',
    title: null,
    sourceVersion: null,
    sourceHash: null,
    targetVersion: null,
    targetHash: null,
    metadataDiffers: false,
    missingRefs: [],
    ...over,
  })
  return [
    // Same body on both sides, a different title on one: the one difference a
    // body hash cannot see (§4.2).
    row({
      key: '_schemas/hero',
      status: 'unchanged',
      title: 'Hero',
      sourceVersion: 2,
      sourceHash: hash('schema'),
      targetVersion: 2,
      targetHash: hash('schema'),
      metadataDiffers: true,
    }),
    row({
      key: 'docs/intro',
      type: 'md',
      targetType: 'md',
      title: 'Intro',
      sourceVersion: 7,
      sourceHash: hash('intro-source'),
      targetVersion: 2,
      targetHash: hash('intro-target'),
    }),
    // Nothing in the target at all, which is why `targetType` is `null`.
    row({
      key: 'landing/autumn',
      status: 'added',
      targetType: null,
      title: 'Autumn',
      sourceVersion: 3,
      sourceHash: hash('autumn'),
    }),
    // Two references the target does not hold and this scope does not cover.
    row({
      title: 'Spring',
      sourceVersion: 4,
      sourceHash: hash('spring-source'),
      targetVersion: 1,
      targetHash: hash('spring-target'),
      missingRefs: ['landing/cta', 'promos/summer'],
    }),
    // Present in the target and gone from the source: a promotion of it is a
    // deletion, which is why it is the one status "Select all shown" leaves.
    row({
      key: 'notes/old_index',
      status: 'removed',
      title: 'Old index',
      targetVersion: 1,
      targetHash: hash('old-index'),
    }),
    // `json` on one side and `md` on the other, which no promotion can fix.
    row({
      key: 'notes/re_indexing',
      targetType: 'md',
      title: 'Reindexing',
      sourceVersion: 2,
      sourceHash: hash('reindex-source'),
      targetVersion: 1,
      targetHash: hash('reindex-target'),
    }),
  ]
}

/** The records the audit routes answer, newest first (§7). */
function promotionRows(): PromotionView[] {
  return [
    {
      id: 'pr2',
      kind: 'promote',
      from: 'staging',
      to: 'main',
      actor: 'user:u1',
      at: '2026-09-12T09:14:00.000Z',
      scope: [{ prefix: 'landing/', locales: null }],
      publish: true,
      message: 'Promoted from staging',
      counts: { created: 3, updated: 10, unchanged: 0, deleted: 1, notFound: 0, published: 13 },
      entries: [
        {
          key: 'landing/hero',
          locale: DEFAULT_LOCALE,
          status: 'updated',
          version: 2,
          published: true,
        },
        {
          key: 'landing/autumn',
          locale: DEFAULT_LOCALE,
          status: 'created',
          version: 1,
          published: true,
        },
      ],
    },
    {
      id: 'pr1',
      kind: 'clone',
      from: 'main',
      to: 'staging',
      actor: 'user:u1',
      at: '2026-09-10T09:00:00.000Z',
      scope: null,
      publish: false,
      message: 'Cloned from main',
      counts: { created: 3410, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 3410 },
      entries: [],
    },
  ]
}

/** The folders that hand their json documents a schema, in the seeded world. */
const FOLDER_DEFAULTS: [string, string][] = [['landing/', 'hero']]

/** When the published version of `docs/intro` went live. */
const PUBLISHED_AT = '2026-09-09T00:00:00.000Z'

/** A document's history, newest first, as the API serves it. */
function versionsFor(document: DocumentView): VersionView[] {
  const head = document.version ?? 0
  const versions: VersionView[] = []
  for (let number = head; number >= 1; number--) {
    versions.push(
      fx.versionView({
        number,
        contentHash: number === head ? (document.contentHash ?? 'abc') : `v${number}`,
        publishedAt: number === document.publishedVersion ? PUBLISHED_AT : null,
        content: document.content,
      }),
    )
  }
  return versions
}

function seed(): HandlerState {
  // Before the documents: `fx.documentView` reads this to decide what a key
  // under `landing/` inherits, so the folders have to have their say first.
  folderDefaults.clear()
  for (const [prefix, name] of FOLDER_DEFAULTS) folderDefaults.set(prefix, name)
  keyBindings.clear()

  // Ids start from the same place every time, so a test that names a folder
  // by its id names the same one on every run.
  resetFolderCounter()
  const brand = fx.folderView({ name: 'Brand' })
  const logos = fx.folderView({ name: 'Logos', parentId: brand.id })
  const folders: FolderView[] = [brand, logos]

  // Ids and stand-in hashes start from the same place every time, so a test
  // that names an asset by its id names the same one on every run.
  resetAssetCounter()
  const assets: StoredAsset[] = [
    // A 1x1 PNG and a PDF: one thing with a picture and one without.
    fx.storedAsset({ id: assetId(1), name: 'dot.png' }),
    fx.storedAsset({
      name: 'note.pdf',
      mime: 'application/pdf',
      width: null,
      height: null,
      variants: null,
      bytes: pdfBytes,
      createdAt: '2026-09-09T00:00:00.000Z',
    }),
  ]

  const documents: DocumentView[] = [
    fx.documentView(),
    fx.documentView({ locale: 'de-DE', title: 'Held', content: { title: 'Hallo' } }),
    // Published once and edited since: the pair a "you have unpublished
    // changes" badge is made of.
    fx.documentView({
      key: 'docs/intro',
      type: 'md',
      title: 'Intro',
      order: 1,
      version: 2,
      contentHash: 'def',
      publishedVersion: 1,
      content: '# Intro',
    }),
    // The folder settings that hand `landing/` its `defaultSchema`. Titleless
    // on purpose: a settings document with a title would rename the folder.
    fx.documentView({
      key: 'landing/_index',
      title: null,
      content: { defaultSchema: 'hero' },
    }),
    // Published once and edited since, so the Schemas page has a schema with
    // unpublished changes to show.
    fx.documentView({
      key: '_schemas/hero',
      title: null,
      version: 2,
      publishedVersion: 1,
      // Copied, like every other row the seed builds: a handler that wrote
      // through this body would otherwise edit the fixture itself, and the
      // next `resetFixtures()` would hand the edited one to every test after.
      content: structuredClone(fx.heroSchema),
    }),
    // A draft nobody has published: `published` mode has nothing to say about
    // it, and the types file does not describe it.
    fx.documentView({ key: '_schemas/cta', title: null, content: structuredClone(fx.ctaSchema) }),
    // The component every §8 rule has a field for, and the singleton whose one
    // instance the seed deliberately does not create.
    fx.documentView({ key: '_schemas/page', title: null, content: structuredClone(fx.pageSchema) }),
    fx.documentView({
      key: '_schemas/settings',
      title: null,
      content: structuredClone(fx.settingsSchema),
    }),
    // Bound to `page` by its own row, inside a folder that defaults to `hero`:
    // the one key in the seed whose translation is bound by neither its own row
    // nor its folder, which is what makes `schemaSource: 'key'` reachable.
    fx.documentView({
      key: 'landing/spring',
      title: 'Spring',
      schema: 'page',
      content: { title: 'Spring sale' },
      // Derived on every save from the component's preview field; stated here
      // because the seed writes rows rather than saving them.
      preview: 'Spring sale',
    }),
    fx.documentView({
      key: 'landing/spring',
      locale: 'de-DE',
      title: 'Frühling',
      content: { title: 'Frühlingsangebot' },
      preview: 'Frühlingsangebot',
    }),
    // Two keys with `_index` *in* them that are not a folder's settings: a
    // listing or a tree that matched the substring rather than the final
    // segment would hide both. Spelled as keys the API accepts — a segment may
    // carry an underscore but not start with one — so the double is not
    // holding a document the real thing would have refused. In a folder of
    // their own, so the schema-bound `landing/` keeps the two documents every
    // count and validation report above says it has.
    fx.documentView({ key: 'notes/old_index', title: 'Old index', content: { title: 'Old' } }),
    fx.documentView({
      key: 'notes/re_indexing',
      type: 'md',
      title: 'Reindexing',
      content: '# Reindexing',
    }),
  ]
  const ids = documents.map((document) => documentId(document.key, document.locale))

  // Derived rather than listed, so a key bound by the seed cannot disagree with
  // the row the binding is supposed to be read off: every default-locale row
  // that names a component of its own is what its translations inherit (§8.5).
  for (const document of documents) {
    if (document.locale !== DEFAULT_LOCALE || document.schema === null) continue
    keyBindings.set(document.key, document.schema)
  }

  resetWebhookCounters()
  const webhook: WebhookView = { ...structuredClone(fx.webhookView), id: webhookId() }
  // Three deliveries so a page of two leaves a `nextCursor`: two that landed
  // and one that did not, which is the filter's only honest test.
  const log: DeliveryDetailView[] = [
    { ...structuredClone(fx.deliveryDetail), id: deliveryId(2) },
    {
      ...structuredClone(fx.deliveryDetail),
      id: deliveryId(1),
      status: 'failed',
      attempts: 6,
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
      completedAt: NOW,
      response: 'Service Unavailable',
      log: [{ at: NOW, code: 503, error: 'The endpoint answered 503.', durationMs: 87 }],
    },
    { ...structuredClone(fx.deliveryDetail), id: deliveryId(0), event: 'content.deleted' },
  ]

  // Every row is copied out of `fx`, never referenced — and copied *deeply*.
  // The handlers write through the objects they are given — revoking a key
  // sets `revokedAt` on the row it found, a project PATCH replaces `locales` —
  // so seeding from the fixture itself would let one test edit the fixture,
  // and `resetFixtures()` would then hand the edited object to every test
  // after it. A spread would stop that one level down and no further: the
  // project's `locales` and `settings`, a key's `scopes`, are nested, and a
  // handler that pushed into one would be pushing into `fx`. The document
  // factories already mint fresh objects.
  return {
    me: structuredClone(fx.user),
    role: 'owner',
    projects: [structuredClone(fx.project)],
    environments: structuredClone(fx.environments),
    documents: new Map(documents.map((document, i) => [ids[i], document])),
    versions: new Map(documents.map((document, i) => [ids[i], versionsFor(document)])),
    // Nothing is reviewed to begin with: a seeded review would make "never
    // reviewed" the case a test has to arrange rather than the starting point.
    reviews: new Map(),
    sourceDocuments: new Map(
      sourceRows().map((document) => [documentId(document.key, document.locale), document]),
    ),
    compare: compareRows(),
    promotions: promotionRows(),
    environmentDocuments: new Map([['staging', 42]]),
    keys: [structuredClone(fx.keyView)],
    // Nothing limited, no groups: the state every project starts in.
    access: { groups: [], limits: [] },
    tokens: [structuredClone(fx.tokenView)],
    members: [structuredClone(fx.member), structuredClone(fx.editor)],
    accounts: [structuredClone(fx.user), { id: 'u2', email: 'dana@example.com', name: 'Dana' }],
    password: 'correct horse battery',
    hasPassword: true,
    // The plainest instance there is: password sign-up open, no provider
    // configured — so every provider test has to arrange the thing it is about.
    authOptions: { registration: 'open', github: false, google: false },
    oauthRequestProblem: null,
    oauthApprovals: [],
    about: structuredClone(fx.about),
    // The map itself, not a copy: `fx.documentView` reads that object, and two
    // of them would let a test arrange a folder default the fixtures never see.
    folderDefaults,
    // The map itself for the same reason `folderDefaults` is: `fx.documentView`
    // reads that object, and a copy would let a test arrange a key binding the
    // fixtures never see.
    keyBindings,
    folders,
    assets,
    assetBytes: assets.reduce((sum, asset) => sum + asset.size, 0),
    quotaBytes: 5 * 1024 ** 3,
    assetMaxBytes: 26214400,
    uploadsUntilRateLimited: null,
    webhooks: [webhook],
    deliveries: new Map([[webhook.id, log]]),
    testEventsLeft: 10,
    previewMintsLeft: 30,
    reindexLeft: 5,
    reindexed: { documents: 3, entries: 7 },
  }
}

/**
 * The live state. Reassigned field by field rather than replaced, so a test
 * that imported it holds the same object after every reset.
 */
export const state: HandlerState = seed()

/**
 * Rewrites a seeded row's body — the draft's and the live version's alike.
 *
 * The publish summary asks what the *published* body points at, so a test that
 * only rewrote the row would be seeding a document whose live version still
 * says what the seed said. Two writes rather than one, for the same reason the
 * API keeps `publishedRefs` beside `refs`.
 */
export function setBodies(key: string, locale: string, content: unknown): void {
  const id = documentId(key, locale)
  const row = state.documents.get(id)
  if (!row) throw new Error(`setBodies: no seeded row for ${key}@${locale}`)
  state.documents.set(id, { ...row, type: 'json', content })
  state.versions.set(
    id,
    (state.versions.get(id) ?? []).map((version) => ({ ...version, content })),
  )
}

/**
 * Three data lakes and the copies they point at, in a project with three
 * locales — on top of the ordinary seed, for the tests that are about lakes.
 *
 * Chosen so every state of §7 is on screen at once: `common/done` is published
 * in two locales and inherited in the third, `errors/card-declined` only in the
 * default one, `errors/retry` is a draft nobody has published, and
 * `errors/expired` does not exist at all. The lakes cover the three statuses a
 * list row can have: edited since its publish, published as it is, and never
 * published.
 */
export function seedLakeWorld(): void {
  state.projects[0].locales = ['en-US', 'uk-UA', 'de-DE']
  const text = (key: string, locale: string, title: string, content: string, live = true) =>
    fx.documentView({
      key,
      locale,
      type: 'text',
      title,
      content,
      publishedVersion: live ? 1 : null,
    })
  const lake = (name: string, title: string | null, content: unknown, overrides = {}) =>
    fx.documentView({ key: `_lakes/${name}`, title, content, ...overrides })

  const rows: DocumentView[] = [
    text('common/done', 'en-US', 'Done button', 'Done'),
    text('common/done', 'uk-UA', 'Done button', 'Готово'),
    text('errors/card-declined', 'en-US', 'Card declined', 'Card declined'),
    text('errors/retry', 'en-US', 'Retry', 'Try again', false),
    lake(
      'checkout-errors',
      'Checkout errors',
      {
        done: { $ref: 'common/done' },
        cardDeclined: { $ref: 'errors/card-declined' },
        expired: { $ref: 'errors/expired' },
        retry: { $ref: 'errors/retry' },
      },
      { version: 2, publishedVersion: 1 },
    ),
    lake(
      'common-buttons',
      'Shared buttons',
      { done: { $ref: 'common/done' } },
      {
        publishedVersion: 1,
      },
    ),
    lake('onboarding', null, {}),
  ]
  for (const row of rows) {
    const id = documentId(row.key, row.locale)
    state.documents.set(id, row)
    state.versions.set(id, versionsFor(row))
  }
}

/**
 * A lake whose fields are dotted paths, and a folder of buttons to add to it
 * (amendment §3, §6.4). Called after `seedLakeWorld()`, whose copies it points at.
 */
export function seedNestedLake(): void {
  const text = (key: string, title: string, content: string) =>
    fx.documentView({ key, type: 'text', title, content, publishedVersion: 1 })
  const rows: DocumentView[] = [
    text('general/buttons/add', 'Add', 'Add'),
    text('general/buttons/cancel', 'Cancel', 'Cancel'),
    text('general/buttons/dialog/close', 'Close', 'Close'),
    fx.documentView({ key: 'general/buttons/_index', title: null, content: {} }),
    fx.documentView({
      key: '_lakes/site',
      title: 'Site',
      content: {
        'errors.card-declined': { $ref: 'errors/card-declined' },
        done: { $ref: 'common/done' },
        'general.buttons.add': { $ref: 'general/buttons/add' },
      },
    }),
  ]
  for (const row of rows) {
    const id = documentId(row.key, row.locale)
    state.documents.set(id, row)
    state.versions.set(id, versionsFor(row))
  }
}

/**
 * `_lakes/<name>` holding `n` fields, `field0` … `field<n-1>`, each pointing at
 * a copy of its own that does not exist — for the tests about a lake's size:
 * the cap, and a table too long to draw whole. `paths` gives the fields other
 * names; a field's copy is still `bulk/copy-<i>`.
 */
export function seedLargeLake(
  n: number,
  {
    name = 'big',
    paths = (i: number) => `field${i}`,
  }: { name?: string; paths?: (i: number) => string } = {},
): void {
  const content = Object.fromEntries(
    Array.from({ length: n }, (_, i) => [paths(i), { $ref: `bulk/copy-${i}` }]),
  )
  const row = fx.documentView({ key: `_lakes/${name}`, title: 'Big', content })
  const id = documentId(row.key, row.locale)
  state.documents.set(id, row)
  state.versions.set(id, versionsFor(row))
}

/** Puts the world back. Called from `test/setup.ts`'s `afterEach`. */
export function resetFixtures(): void {
  Object.assign(state, seed())
}
