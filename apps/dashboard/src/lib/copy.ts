import { nameKeys } from './name-keys'

/**
 * Strings that appear in more than one place.
 *
 * Not an i18n layer — the dashboard chrome is English. This exists so the same
 * sentence is not written twice with a comma's difference between them, and so
 * a test can assert against the string the screen actually shows.
 */
/**
 * The bound §10 puts on a scope, which is the bound "Add folder" stops at.
 *
 * Here rather than in the form, because the sentence that explains the stop is
 * here and the two must not be able to disagree about the number.
 */
export const MAX_SCOPE_ENTRIES = 50

/**
 * A count with its thousands set apart: `3 400`, never `3400` or `3,400`.
 *
 * A space rather than a comma, because a comma is a decimal point to half the
 * people who will read this — and an ordinary one rather than a narrow no-break
 * space, because that is the character §9.3 is written with. The line it lands
 * on carries `whitespace-nowrap`, which is what keeps a number off two lines.
 */
function grouped(value: number): string {
  return value.toLocaleString('en-US').replace(/,/g, ' ')
}

/** The `s` any count but one takes: `1 document`, `2 documents`. */
function plural(count: number): string {
  return count === 1 ? '' : 's'
}

/**
 * The months, spelled the way §9.7 writes them.
 *
 * A table rather than `Intl`, for two reasons: `en-GB` renders September as
 * "Sept" and nothing else short, and a format that varied with the machine's
 * locale would make one audit row read two ways.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The word on screen for a provider name off the URL, or null for anything else. */
export function providerName(provider: string | undefined): 'GitHub' | 'Google' | null {
  return provider === 'github' ? 'GitHub' : provider === 'google' ? 'Google' : null
}

/**
 * One sentence two groups say: a document's editor and a lake's list both mean
 * "the head is ahead of what sites read", and the words must not drift apart.
 */
const UNPUBLISHED_CHANGES = 'Unpublished changes'

export const copy = {
  signIn: 'Sign in',
  signOut: 'Sign out',
  account: 'Account',
  /** The Account section listing the AI assistants connected through MCP. */
  connectedApps: 'Connected apps',
  createAccount: 'Create account',
  accountCreated: 'Account created — sign in to continue.',
  continueWith: (provider: 'GitHub' | 'Google') => `Continue with ${provider}`,
  /** The sentence for a refused provider sign-in — the API's codes, in the page's words. */
  oauthError: (code: string | undefined, provider: string | undefined): string => {
    const name = providerName(provider)
    const who = name ? `${name} sign-in` : 'Sign-in'
    // Nobody named: the sentence loses the name rather than filling the hole
    // with "provider", which is a word for a spec and not for a person.
    const account = name ? `Your ${name} account` : 'Your account'
    switch (code) {
      case 'oauth_denied':
        return `${who} was cancelled.`
      case 'oauth_state':
        return 'That sign-in link has expired. Try again.'
      case 'oauth_no_email':
        return `${account} has no verified email address, so it cannot be used here.`
      case 'oauth_not_member':
        return name === 'Google'
          ? `${account} is not in a domain that is allowed to sign in here.`
          : `${account} is not in an organisation that is allowed to sign in here.`
      case 'oauth_no_account':
        return `There is no account here for ${name ? `your ${name} address` : 'your address'}, and registration is closed.`
      default:
        return `${who} did not complete. Try again in a moment.`
    }
  },
  whatAProjectIs: 'A project is one site: its own documents, its own environments, its own keys.',
  somethingWentWrong: 'Something went wrong. Try again in a moment.',
  tryAgain: 'Try again',
  noTranslationYet: (locale: string) => `This document has no ${locale} translation yet.`,
  inheritedFrom: (locale: string) => `Inherited from ${locale}`,
  unpublishedChanges: UNPUBLISHED_CHANGES,
  secretShownOnce:
    'Copy or download this secret now. It is shown once and cannot be retrieved again — revoke the key and mint a new one if you lose it.',
  /**
   * The webhook's own sentence: the same shape as a key's, with the way back
   * that actually exists for a webhook. A key is revoked and replaced; a
   * webhook is rotated, and the old secret keeps signing for a day.
   */
  webhookSecretShownOnce:
    'Copy this secret now. It is shown once and cannot be retrieved again — rotate the webhook for a new one if you lose it.',
  /** The one line above the verification snippet (spec §10.3). */
  verifyBeforeActing:
    'Verify every request before acting on it, and reject any whose timestamp is more than five minutes old.',
  /** The token's own sentence: shorter, because the form above it said the rest. */
  tokenShownOnce: 'Copy it now — it is not shown again.',
  /**
   * What a token is for, on the one page that mints keys and cannot mint these
   * — because "the CLI refuses to create an environment" is discovered at a
   * terminal, and this is where somebody comes looking for the credential that
   * would have worked.
   */
  tokensAreForPeople:
    'To use the command line as yourself — for environments, members and keys — create a personal token on your Account page.',
  /** The Help under the environment's preview URL field (spec §7). */
  slugHelp: 'Used in every URL. After a change, the old slug keeps working until you remove it.',
  removeOldSlug:
    'Links that use it stop working: API and delivery URLs, pictures in content written with it, and any site or CLI still set up with it. Another project can then take it.',
  deleteProject:
    'This removes everything in it and cannot be undone: every environment, document and version, every asset and its files, its keys, webhooks and members. Every URL under its slug stops working.',
  previewUrlHelp:
    'Where the site turns a preview token into a page, such as https://www.example.com/api/preview.',
  /** Why Preview › **On website** is unavailable (spec §7). */
  setPreviewUrlFirst: 'Set a website preview URL in Settings › Environments.',
  /** The built-in pane, named apart from the website preview (spec §7). */
  contentPreview: 'Content preview',
  /** What a body whose Markdown the Visual editor will renormalise is told (§3.1). */
  markdownRespelling:
    'Opening this in Visual will rewrite some Markdown spelling — list markers, emphasis, table padding — the first time you edit.',
  /**
   * What a private file in a Markdown image picker, and a private file's URL
   * in a saved Markdown body, are both told (§3.2, §4).
   *
   * One sentence on both sides of the wire: the API refuses the save with
   * exactly this, and a picker that refused with different words would read as
   * a second, unrelated rule.
   */
  privateNotInMarkdown:
    "Private files can't be used in Markdown; make it public or use a component field.",
  /**
   * Why **Image description** does nothing yet (§3.2).
   *
   * The control refuses with `aria-disabled` rather than `disabled` so it can
   * be reached and say this; a refusal nobody can read is a control that is
   * merely broken.
   */
  selectAPictureFirst: 'Select a picture first.',
  /**
   * The environment-promotion screens' sentences, which are the spec's own
   * (§9).
   *
   * One block rather than one constant each, because §9 is written as a set of
   * sentences that appear on the Promote screen *and* elsewhere — the version
   * viewer borrows two of them — and a test asserting the screen said the right
   * thing has to be able to name the same string the screen read.
   */
  promote: {
    compareWithDraft: 'Compare with draft',
    /** Why a pane is a sentence rather than an empty editor (§9.4). */
    nothingIn: (env: string) => `Nothing in ${env}.`,

    /**
     * The way in from the environments panel (§9.8).
     *
     * An ampersand rather than "and", as §9.8 spells it: the button is a pair
     * of things you go and do on one screen, not a sentence.
     */
    compareAndPromote: 'Compare & promote',

    // ── the setup (§9.2) ───────────────────────────────────────────────────
    /**
     * The folder field's placeholder, which is all the help it needs (spec
     * §5.6): an empty field means everything, and the example is the shape
     * of a folder path.
     */
    folderPlaceholder: 'Everything, or a folder like landing/',
    keepOneLocale: 'Choose at least one locale, or leave them all on.',
    /** Why "Add folder" stops, on the button itself rather than after a refusal. */
    maxFolders: `A compare covers at most ${MAX_SCOPE_ENTRIES} folders.`,
    /**
     * The line above the table once a compare has answered (§9.2).
     *
     * Both environments are named because nothing on this screen is allowed to
     * say "promote" without saying where to and where from (§9.10), and the
     * counts are numbers with nouns for the same reason.
     */
    summary: (
      counts: { added: number; changed: number; removed: number; unchanged: number },
      to: string,
      from: string,
      when: string,
    ) =>
      `${counts.added} added · ${counts.changed} changed · ${counts.removed} removed · ${counts.unchanged} unchanged in ${to}, compared with ${from} ${when}.`,
    compareAgain: 'Compare again',

    // ── the table (§9.3) ───────────────────────────────────────────────────
    choose: 'Choose what to compare',
    chooseHelp: 'Pick a source, a scope, and press Compare.',
    nothingToCompare: 'Nothing to compare',
    nothingInEither: (from: string, to: string) =>
      `Neither ${from} nor ${to} has documents in these folders.`,
    noRowsMatch: 'No rows match',
    everyRowHidden: 'Every row is hidden by the filters.',
    showAll: 'Show all',
    /** How far a drain has got, under the summary and inside the busy region. */
    loadingOf: (loaded: number, total: number) =>
      `Loading ${grouped(loaded)} of ${grouped(total)}…`,
    metadataDiffers: 'Metadata differs',
    missingRefs: (count: number) =>
      `References ${count} ${count === 1 ? 'document' : 'documents'} outside this scope`,
    addToScope: 'Add to scope',
    /** Why a row cannot be promoted at all (§8.6); the target is named (R17). */
    typeConflict: (type: string, targetType: string, to: string) =>
      `${type} here, ${targetType} in ${to} — cannot be promoted`,
    /** The one Select item that says what choosing it would do (§9.3). */
    selectAllRemoved: (to: string) => `Select all removed (deletes them in ${to})`,

    // ── the row diff (§9.4) ────────────────────────────────────────────────
    loadingBoth: 'Loading both versions…',
    couldNotLoad: 'Could not load this document.',
    changedSince: 'This document has changed since you compared; compare again.',

    // ── the footer (§9.5) ──────────────────────────────────────────────────
    /** The button, which counts what it would promote rather than naming a verb. */
    promoteCount: (count: number) =>
      `Promote ${grouped(count)} ${count === 1 ? 'document' : 'documents'}`,
    /** Why the button refuses, as its description rather than as a banner. */
    selectAtLeastOne: 'Select at least one document.',
    publishAfter: 'Publish after promoting',
    publishAfterHelp: (to: string) => `Makes the promoted versions live in ${to} in the same step.`,
    clearSelection: 'Clear selection',
    /**
     * What a viewer is given in place of the footer (§9.1).
     *
     * In place of, not over: the controls are absent for a *known* viewer for
     * the reason the Keys link is absent rather than disabled (R31), and a role
     * nobody could work out leaves them up for the API to answer.
     */
    viewersCanCompare: 'Viewers can compare. Ask an editor to promote.',

    // ── the confirmation (§9.5) ────────────────────────────────────────────
    confirmTitle: (count: number, from: string, to: string) =>
      `Promote ${grouped(count)} ${count === 1 ? 'document' : 'documents'} from ${from} to ${to}?`,
    /** What the writes would do, which is the half of it nothing destroys. */
    willWrite: (added: number, changed: number, to: string) =>
      `${grouped(added)} will be added and ${grouped(changed)} changed in ${to}.`,
    /**
     * What the deletions would do, named in full up to five (§9.5).
     *
     * `nameKeys`' rule, borrowed rather than rewritten: a dialog that listed
     * fifty keys is a dialog nobody reads to the end, and the two places that
     * name some-then-count must not disagree about where they stop.
     */
    willDelete: (named: string, count: number, to: string) =>
      `${grouped(count)} will be deleted from ${to}: ${named}.`,
    draftsOnly: (to: string) => `New drafts are created in ${to}; nothing is published.`,
    publishedWith: (to: string) => `They are published in ${to} as soon as the promotion finishes.`,
    messageLabel: 'Message',
    messageHelp: (to: string, from: string) =>
      `Shown in each document’s history in ${to}. Defaults to “Promoted from ${from}”.`,
    confirm: 'Promote',
    confirmAndPublish: 'Promote and publish',

    // ── the progress (§9.5) ────────────────────────────────────────────────
    /** How far a chunked run has got, on the progressbar's own label. */
    promotingOf: (done: number, total: number) =>
      `Promoting ${grouped(done)} of ${grouped(total)}…`,
    /**
     * Where a refused run stopped, and what it had already applied.
     *
     * Each chunk is a transaction of its own, so the chunks before the refused
     * one *did* land. Saying so is the whole point: nothing is claimed that did
     * not happen, and nothing that happened is left unsaid.
     */
    stoppedAt: (chunk: number, chunks: number, promoted: number, notPromoted: number) =>
      `Stopped at chunk ${chunk} of ${chunks}. ${grouped(promoted)} ${
        promoted === 1 ? 'document was' : 'documents were'
      } promoted; ${grouped(notPromoted)} ${notPromoted === 1 ? 'was' : 'were'} not.`,

    // ── the results (§9.5) ─────────────────────────────────────────────────
    promotedInto: (count: number, to: string) =>
      `Promoted ${grouped(count)} ${count === 1 ? 'document' : 'documents'} into ${to}.`,
    /** The outcome word for one entry, which is §5.3's five statuses in words. */
    outcome: (status: 'created' | 'updated' | 'unchanged' | 'deleted' | 'not-found') =>
      ({
        created: 'Created',
        updated: 'Updated',
        unchanged: 'Unchanged',
        deleted: 'Deleted',
        'not-found': 'Not found',
      })[status],
    published: 'Published',

    // ── the refusals (§9.6) ────────────────────────────────────────────────
    changedSinceCompared: (to: string) => `Changed in ${to} since you compared`,
    /** The mark on the one row that moved, which carries the head it has now. */
    changedIn: (to: string) => `Changed in ${to}`,
    stillInUse: (to: string) => `Still in use in ${to}`,
    inUseHelp:
      'Deselect the deletion, or promote a version of these documents that no longer references it.',
    forbiddenFolders: (count: number) =>
      `${grouped(count)} ${count === 1 ? 'document is' : 'documents are'} in folders the dashboard may not change`,
    deselectThem: 'Deselect them',
    /** The mark on a row a 422 named, beside the sentence it was named with. */
    refused: 'Refused',
    nothingWasPromoted: 'Nothing was promoted.',
    /**
     * The 429, in this screen's words rather than the API's.
     *
     * The envelope says `Too many attempts. Try again in a minute.`, which is
     * true of every route sharing the budget (§10). Here it is a promotion that
     * was refused, and the sentence §9.6 gives says which.
     */
    tooManyPromotions: 'Too many promotions at once; try again in a minute.',
    retry: 'Retry',

    // ── recent promotions (§9.7) ───────────────────────────────────────────
    recentInto: (to: string) => `Recent promotions into ${to}`,
    noPromotionsYet: 'No promotions yet',
    promotionsListedHere: (to: string) => `Promotions into ${to} will be listed here.`,
    /**
     * When a record committed, as a date somebody can place (§9.7).
     *
     * In UTC, and from the record's own instant rather than through a locale:
     * an audit row is read beside the API's logs and the CLI's output, and a
     * row that said 11:14 on one laptop and 09:14 on another would be a third
     * answer to "when did this happen". The exact instant is on the `<time>`
     * element's own `dateTime`, as every other timestamp in this dashboard
     * carries it.
     */
    at: (iso: string): string => {
      const when = new Date(iso)
      if (Number.isNaN(when.getTime())) return iso
      const day = when.getUTCDate()
      const month = MONTHS[when.getUTCMonth()]
      const hour = String(when.getUTCHours()).padStart(2, '0')
      const minute = String(when.getUTCMinutes()).padStart(2, '0')
      return `${day} ${month} ${when.getUTCFullYear()}, ${hour}:${minute}`
    },
    /** What a promotion did, in the three counts §9.7 puts on the row. */
    promotionCounts: (counts: { created: number; updated: number; deleted: number }) => {
      const parts = [
        counts.created > 0 ? `${grouped(counts.created)} added` : null,
        counts.updated > 0 ? `${grouped(counts.updated)} changed` : null,
        counts.deleted > 0 ? `${grouped(counts.deleted)} deleted` : null,
      ].filter((part): part is string => part !== null)
      return parts.length === 0 ? 'nothing changed' : parts.join(', ')
    },
    /** A clone's own row, which has a source and a size and no counts (§9.7). */
    clonedFrom: (from: string, documents: number) =>
      `Cloned from ${from} · ${grouped(documents)} ${documents === 1 ? 'document' : 'documents'}`,
  },
  /**
   * The clone dialog's sentences, which are §9.8's own.
   *
   * Beside `promote` rather than inside it, because a clone is a different
   * question asked in a different place: it is reached from Settings and it
   * *creates* an environment, where everything under `promote` moves content
   * into one that already exists.
   *
   * Every sentence interpolates the source's key (R17): the dialog is opened
   * from a row, and a dialog that said `main` while the row said `staging`
   * would be describing somebody else's copy.
   */
  clone: {
    /** The action on a row, whose accessible name adds the environment's name. */
    action: 'Clone',
    title: (from: string) => `Clone ${from}`,
    /**
     * What a clone copies and what it drops, said before the button rather
     * than discovered afterwards: "History is not copied" is the half nobody
     * would think to ask about, and the half that cannot be undone.
     */
    what: (from: string) =>
      `Every published document in ${from} is copied into the new environment. History is not copied: each document starts at version 1.`,
    from: 'From',
    includeDrafts: 'Include unpublished drafts',
    includeDraftsHelp: "Copies each document's current draft as a second version.",
    confirm: 'Clone environment',
    /**
     * How long this may take, while it takes it.
     *
     * The request is synchronous and copies up to 20 000 documents, so a
     * spinner alone would read as a dialog that has stopped responding.
     */
    pending: (from: string) => `Cloning ${from}… this can take a minute for a large environment.`,
    /**
     * Where a row that was just cloned came from, for that session only.
     *
     * The API stores this on the `promotions` record and not on the
     * environment, so a reload has nowhere to read it from — which is right:
     * it is news about what just happened, not a property of the environment.
     */
    clonedFrom: (from: string) => `Cloned from ${from}`,
  },
  /** The search settings' sentences, which are the spec's own (§9). */
  search: {
    label: "Let sites search this project's published content.",
    help: 'A site asks the delivery API a question and is told which published pages answer it. Pages marked not searchable, and folders marked not searchable in their published settings, are never included.',
    turnOffTitle: 'Turn search off?',
    turnOff:
      "Turning search off deletes this project's search index. Turning it back on rebuilds it.",
    turnOffConfirm: 'Turn search off',
    rebuild: 'Rebuild search index',
    rebuildHelp:
      'The index keeps itself up to date as you publish. Rebuild it if a search result looks out of date.',
    indexed: (documents: number) => `Indexed ${documents} documents.`,
    rebuildRateLimited: 'You can rebuild the index five times an hour. Try again later.',
  },
  /**
   * The approval page an MCP client opens to be given a token (design §5.3).
   *
   * The scope names are the design's own — **Read**, **Write**, **Publish** —
   * and each carries the one sentence that says what it lets the app do, so a
   * person ticking a box is agreeing to a sentence rather than to a word.
   */
  approveApp: {
    /** The tab's name: the app's own is attacker-chosen, and stays off it. */
    documentTitle: 'Connect an app',
    title: (app: string) => `Connect ${app}`,
    /** The heading when there is no app to name: the request did not check out. */
    untitled: 'Connect an app',
    /** Split around the host, which is drawn apart from the sentence it ends. */
    sentBackTo: 'It will be sent back to',
    actingAs: (name: string, email: string) => `Acting as ${name} (${email})`,
    checking: 'Checking the request…',
    scopesLegend: 'What it may do',
    scopes: {
      read: { label: 'Read', help: 'See projects, schemas, documents and files.' },
      write: { label: 'Write', help: 'Create, change and delete documents.' },
      publish: { label: 'Publish', help: 'Publish and unpublish documents.' },
    },
    expires: 'Expires',
    lifetimes: { '30d': '30 days', '90d': '90 days', '365d': '365 days' },
    approve: 'Approve',
    approving: 'Approving…',
    deny: 'Deny',
  },
  /**
   * Data lakes (design §8): the path rules, the lake-name rules, and the
   * words for each locale's state.
   *
   * The path sentences say what the API's `lakePathError` decides, one reason
   * at a time, so a person typing in a table cell learns which rule they
   * broke rather than the whole rule at once.
   */
  lakes: {
    title: 'Data lakes',
    listDescription: 'Sets of copies a site loads as one file, in one request.',
    emptyTitle: 'No data lakes yet',
    emptyDescription:
      'A data lake is a named set of copies — button labels, error messages — that a site loads for one locale in one request. Each copy is still written, translated and published on its own.',
    newLake: 'New data lake',
    loadingList: 'Loading data lakes',
    /** The `changed` state on the list, in the editor's words rather than the index's one word. */
    changed: UNPUBLISHED_CHANGES,
    newLakeDescription: 'An empty data lake, saved as a draft. Add copies to it next.',
    nameHelp: 'Sites load it by this name. It cannot be changed later.',
    titleHelp: 'Optional — what this data lake is called in the dashboard.',
    createLake: 'Create data lake',
    pathEmpty: 'Give this field a path.',
    pathSegment: 'Use letters, numbers, - and _ between the dots — errors.card-declined.',
    pathReserved: '__proto__ cannot be part of a path; choose another segment.',
    /** Given the bounds rather than spelling them, so `lib/lakes.ts` is their one home. */
    pathLong: (max: number) => `Use at most ${max} characters.`,
    pathDeep: (max: number) => `Use at most ${max} levels.`,
    pathTaken: 'Another field in this data lake already has this path.',
    /** Names the copy the path sits inside, so the person knows which row to change. */
    pathInsideCopy: (copyPath: string) =>
      `This is inside "${copyPath}", which is already a copy. A path is a copy or a group, not both.`,
    /** Names one path inside this one, the first in the table's order. */
    pathHasCopies: (inner: string) =>
      `"${inner}" is inside this path, so it is a group. A path is a copy or a group, not both.`,
    lakeName:
      'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or a number — checkout-errors.',
    lakeNameTaken: 'A data lake with this name already exists in this environment.',
    /** Given the bound rather than spelling it, so `MAX_LAKE_FIELDS` is its one home. */
    tooManyFields: (max: number) => `A data lake holds at most ${grouped(max)} fields.`,
    /** What a translation mark says to someone who cannot see the mark (§8.2). */
    localeState: {
      published: (locale: string) => `${locale}: published`,
      inherited: (locale: string, defaultLocale: string) =>
        `${locale}: inherited from ${defaultLocale}`,
      draft: (locale: string) => `${locale}: draft, not published`,
      missing: (locale: string) => `${locale}: nothing published`,
    },
    loadingLake: 'Loading the data lake',
    noSuchLake: (name: string) => `There is no data lake called ${name} in this environment.`,
    backToList: 'Back to Data lakes',
    locale: 'Locale',
    addCopies: 'Add copies',
    addCopiesDescription:
      'Choose copies, or a whole folder. Each becomes a field whose path is taken from its key; change a path before adding it if you like.',
    searchCopies: 'Search copies',
    copiesList: 'Copies',
    loadingCopies: 'Loading copies',
    noCopies: 'There are no copies in this environment yet.',
    noCopyMatches: 'No copies match.',
    showingFirst: (shown: number, total: number) =>
      `Showing ${shown} of ${grouped(total)}. Type to narrow the list.`,
    alreadyIn: (names: readonly string[]) => `In this data lake as ${names.join(', ')}`,
    fieldNames: 'Paths',
    /** Add a folder: every copy under it, at any depth, ticked into the batch at once. */
    addFolder: 'Add a folder',
    chooseFolder: 'Choose a folder',
    folderOption: (prefix: string, n: number) => `${prefix} (${grouped(n)})`,
    addFolderButton: 'Add folder',
    /** What a folder added: how many, and why any of it was not. */
    folderAdded: (prefix: string, added: number, skipped: number, leftOut: number, max: number) =>
      [
        `Added ${grouped(added)} cop${added === 1 ? 'y' : 'ies'} from ${prefix}.`,
        skipped
          ? `${grouped(skipped)} already in this data lake ${skipped === 1 ? 'was' : 'were'} skipped.`
          : '',
        leftOut
          ? `${grouped(leftOut)} did not fit: a data lake holds at most ${grouped(max)} fields.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    /** A pick's own way out of the batch, for one the search has hidden from the list. */
    removePick: (key: string) => `Remove ${key}`,
    /** The picker's confirm button; with nothing chosen it is the dialog's own name, disabled. */
    addN: (n: number) => (n === 0 ? 'Add copies' : `Add ${grouped(n)} cop${n === 1 ? 'y' : 'ies'}`),
    roomFor: (n: number, max: number) =>
      `A data lake holds at most ${grouped(max)} fields; ${grouped(n)} more fit.`,
    /** Beside a batch's disabled Add, when some of its paths cannot be added as they are. */
    picksToFix: (n: number) =>
      `${grouped(n)} ${n === 1 ? 'path needs' : 'paths need'} fixing before ${n === 1 ? 'it' : 'they'} can be added.`,
    showFirstPick: 'Show the first',
    /** A row that moved to where its new path sorts when focus left it, by its row in the table. */
    movedToRow: (row: number) => `Moved to row ${grouped(row)}.`,
    /** The field table's column headings; the last is for screen readers only. */
    columns: {
      field: 'Path',
      copy: 'Copy',
      value: (locale: string) => `Value (${locale})`,
      translations: 'Translations',
      actions: 'Actions',
    },
    missingCopy: 'Missing',
    noSuchCopy: 'This copy does not exist.',
    notPublished: 'not published',
    jsonValue: 'JSON — open the copy to see it',
    /** A field added in the browser: the fields route reads the saved version (§16.14). */
    notSavedYet: 'Save to see its translations.',
    inheritedValue: (locale: string) => `inherited from ${locale}`,
    rowActions: (field: string) => `Actions for ${field}`,
    openCopy: 'Open copy',
    removeField: 'Remove field',
    /**
     * A row's path input, by its copy. A copy can be in a lake twice, so the
     * second and later rows for one copy are numbered; the first is not.
     */
    fieldInput: (key: string, occurrence = 1) =>
      occurrence === 1 ? `Path for ${key}` : `Path for ${key} (${occurrence})`,
    emptyLakeTitle: 'No copies in this data lake yet',
    emptyLakeDescription:
      'Add copies and check the path each one is given, then save and publish. A site then loads them all for one locale in one request.',
    /** Every row removed from a lake that still has fields saved: not the onboarding state. */
    allRemoved: 'No fields left. Save to empty this data lake, or add copies.',
    howToLoad: 'How to load',
    fixNamesFirst: 'Fix the paths first',
    conflictTitle: 'This data lake moved on',
    /** A save that landed, said the way the document editor says it. */
    saved: 'Saved.',
    couldNotSave: 'Could not save this data lake',
    couldNotReload: 'Could not reload this data lake',
    conflictBody:
      'Someone saved this data lake after you opened it. Compare and resolve keeps both; Reload keeps theirs.',
    lakeActions: 'Data lake actions',
    editTitle: 'Edit title',
    editTitleDescription:
      'What this data lake is called in the dashboard. Sites load it by its name, which does not change.',
    saveTitle: 'Save title',
    /** Why Edit title is unavailable: its write carries the saved fields, not the edited ones. */
    editTitleBlocked: 'Save or discard your field changes first.',
    deleteLake: 'Delete data lake',
    deleteTitle: 'Delete this data lake?',
    deleteDescription:
      'Sites loading it get a 404 from then on. The copies stay as they are, and its history is kept.',
    publishTitle: 'Publish this data lake?',
    unpublishTitle: 'Unpublish this data lake?',
    unpublishDescription: 'Sites loading it get a 404 from then on. Its copies stay published.',
    /** What the page's guard calls a lake: "This data lake has unsaved changes…". */
    noun: 'data lake',
    /** Reload over unsaved edits, asked first (spec §9.2). */
    discardTitle: 'Discard your changes?',
    discardDescription:
      'Reload replaces your unsaved edits with the version saved by someone else.',
    /** The publish confirmation's notice (§5.4): a field whose copy has nothing live is `null`. */
    emptyOnDelivery: (n: number) =>
      `${n} field${n === 1 ? '' : 's'} will be empty in some or all locales:`,
    /** `exists` false is no copy at all; true is one with nothing published in `defaultLocale`. */
    emptyBecause: (name: string, key: string, exists: boolean, defaultLocale: string) =>
      exists
        ? `${name} — ${key}, not published in ${defaultLocale}, the default locale`
        : `${name} — ${key}, no such copy`,
    /** A copy published only in other locales: their readers get it, nobody else does. */
    emptyBecausePublishedOnlyIn: (name: string, key: string, locales: readonly string[]) =>
      `${name} — ${key}, published only in ${locales.join(', ')}; empty in every other locale`,
    emptyFix:
      'Sites get null for these until each copy exists and is published. Publishing the data lake now is still allowed.',
    checkingCopies: 'Checking which copies are published…',
    couldNotCheck: 'Could not check which copies are published. Publishing is still allowed.',
    /** A copy's Used by panel (§8.3): its two groups, lakes first. */
    inLakes: 'In data lakes',
    inDocuments: 'In documents',
    notInLake: 'Not in any data lake.',
    /** After the lake's link: the field the copy is that lake's. */
    asField: (field: string) => `as ${field}`,
    addToLake: 'Add to data lake',
    addToLakeDescription: (key: string) =>
      `${key} becomes a field of the data lake you choose, saved as a draft of that data lake.`,
    lakeSelect: 'Data lake',
    noLakesYet: 'There are no data lakes in this environment yet.',
    alreadyInLake: (names: readonly string[]) =>
      `Already in this data lake as ${names.join(', ')}. It can be added again under another path.`,
    addedToLake: (lake: string, field: string) =>
      `Added to ${lake} as ${field}. The data lake has to be published before sites get it.`,
    openLake: (lake: string) => `Open ${lake}`,
    lakeMovedOn: 'This data lake changed while you were adding to it. Try again.',
    /**
     * Why a row's delete and rename are taken away. With no lake among the
     * referrers it is the sentence the row has always said.
     */
    usedByReason: (documents: number, lakes: number) =>
      documents && lakes
        ? `Used by ${documents} document${plural(documents)} and ${lakes} data lake${plural(lakes)}`
        : lakes
          ? `In ${lakes} data lake${plural(lakes)}`
          : `Used by ${documents} document${plural(documents)}`,
    /** The lake half of an in-use refusal; `inUseRefusal` puts the documents' half first. */
    inLakesRefusal: (names: string[]) =>
      names.length === 1
        ? `This copy is in the data lake ${names[0]}. Remove it from that data lake first.`
        : `This copy is in the data lakes ${nameKeys(names)}. Remove it from these data lakes first.`,
  },
  /**
   * Access groups: which delivery keys read a folder or a data lake. Content
   * no limit names is public; a limit names the groups whose keys read it, and
   * a limit with no group is read by none. Groups and limits are the project's,
   * and only an owner changes them.
   */
  access: {
    title: 'Access',
    description:
      'Which delivery keys read a folder or a data lake. Groups and limits apply in every environment of the project.',
    /** The line a role below owner reads in place of the controls. */
    ownerOnly: 'You need the owner role to change access.',
    loading: 'Loading access',
    groupsHeading: 'Groups',
    groupsTable: 'Access groups',
    noGroupsTitle: 'No access groups yet',
    noGroupsDescription:
      'Content is public to every delivery key until you limit a folder or a data lake to a group.',
    limitsHeading: 'Limited content',
    noLimitsTitle: 'Nothing is limited',
    noLimitsDescription: 'Every delivery key of an environment reads every folder and data lake.',
    columns: {
      name: 'Name',
      keys: 'Keys',
      kind: 'Kind',
      path: 'Path',
      groups: 'Groups',
      /** The heading over each row's buttons, for screen readers only. */
      actions: 'Actions',
    },
    kind: { folder: 'Folder', lake: 'Data lake' },
    /** The groups cell of a limit that names none. */
    noGroupsOnLimit: 'None: no key can read it',
    /** An owner's keys cell for a group no live key is in. */
    noKeysInGroup: 'No keys',
    /** Over the groups table when the keys listing failed; the API's sentence follows. */
    keysFailed: 'Could not list the keys in each group.',
    newGroup: 'New group',
    newGroupDescription: 'A delivery key in this group reads the content limited to it.',
    groupNameHelp: 'Lowercase letters, numbers and dashes — web, backend.',
    enterName: 'Enter a name.',
    createGroup: 'Create group',
    rename: 'Rename',
    renameLabel: (group: string) => `Rename ${group}`,
    renameTitle: (group: string) => `Rename ${group}`,
    renameDescription: 'Keys and limits in this group keep it under its new name.',
    renameGroup: 'Rename group',
    delete: 'Delete',
    deleteLabel: (group: string) => `Delete ${group}`,
    deleteTitle: 'Delete this access group?',
    deleteDescription: 'It is removed from the project, and its name is free to use again.',
    deleteGroup: 'Delete group',
    limitFolder: 'Limit a folder',
    change: 'Change',
    changeLabel: (path: string) => `Change ${path}`,
    /** The dialog's title over one folder or lake, by its path or name. */
    dialogTitle: (path: string) => `Who reads ${path}`,
    folderLabel: 'Folder',
    folderHelp: 'A folder path, such as email/. Everything under it is limited with it.',
    enterFolder: 'Enter a folder path.',
    /** A new folder limit on a folder that has one: that limit is changed from its row. */
    alreadyLimited: 'This folder is already limited: change it from its row in the table.',
    whoReads: 'Who can read it',
    publicLabel: 'Public',
    publicHelp: 'Every delivery key of an environment can read it.',
    limitedLabel: 'Limited to groups',
    limitedHelp: 'Only keys in the groups ticked below can read it.',
    groupsLegend: 'Groups',
    noneTicked: 'No group is ticked, so no delivery key can read this.',
    /** Limited chosen on a project with no group to tick. */
    noGroupsToTick: 'This project has no access groups yet. Create one under Settings → Access.',
    lakeNote:
      'A key that can read this lake gets every record in it, whatever folder the record is in.',
    folderNote:
      'A record in this folder is still served inside a readable document or data lake that points at it.',
    save: 'Save',
    cancel: 'Cancel',
    /** The lake page's menu item. */
    menuItem: 'Access',
    /** Beside a limited lake's title. */
    lakeLimitedTo: (groups: readonly string[]) => `Limited to ${groups.join(', ')}`,
    lakeLimitedToNone: 'Limited: no key can read it',
    /** Beside the title when the project's access could not be read. */
    lakeAccessFailed: 'Access could not be read',
    /** The new-key form and the key-group dialog. */
    keyGroupLabel: 'Access group',
    /** Over the new-key form's group select when access could not be read; the API's sentence follows. */
    groupsFailed: 'Could not list the access groups.',
    noGroup: 'No group: public content only',
    keyGroupHelp: 'A key in a group reads public content and the content limited to its group.',
    /** The keys table, for a delivery key in no group. */
    publicOnly: 'Public content only',
    /** The keys table, for a CLI key: groups are for delivery keys only. */
    notForCli: 'Not for CLI keys',
    changeGroup: 'Change group',
    changeGroupLabel: (key: string) => `Change group for ${key}`,
    changeGroupTitle: 'Change access group',
    changeGroupDescription:
      'The key stays the same and keeps working. What it can read changes from its next request to Quillet; a cache in front of Quillet may serve it the old answer for a few minutes.',
  },
} as const
