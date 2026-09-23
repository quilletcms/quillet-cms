/**
 * Strings that appear in more than one place.
 *
 * Not an i18n layer — the dashboard chrome is English. This exists so the same
 * sentence is not written twice with a comma's difference between them, and so
 * a test can assert against the string the screen actually shows.
 */
/** The word on screen for a provider name off the URL, or null for anything else. */
export function providerName(provider: string | undefined): 'GitHub' | 'Google' | null {
  return provider === 'github' ? 'GitHub' : provider === 'google' ? 'Google' : null
}

export const copy = {
  signIn: 'Sign in',
  signOut: 'Sign out',
  account: 'Account',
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
      default:
        return `${who} did not complete. Try again in a moment.`
    }
  },
  whatAProjectIs: 'A project is one site: its own documents, its own environments, its own keys.',
  somethingWentWrong: 'Something went wrong. Try again in a moment.',
  tryAgain: 'Try again',
  noTranslationYet: (locale: string) => `This document has no ${locale} translation yet.`,
  inheritedFrom: (locale: string) => `Inherited from ${locale}`,
  unpublishedChanges: 'Unpublished changes',
  secretShownOnce:
    'Copy this secret now. It is shown once and cannot be retrieved again — revoke the key and mint a new one if you lose it.',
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
  previewUrlHelp:
    'Where the site turns a preview token into a page, such as https://www.example.com/api/preview.',
  /** Why **Preview on website** is unavailable (spec §7). */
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
} as const
