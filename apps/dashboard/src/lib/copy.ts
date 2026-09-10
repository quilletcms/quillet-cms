/**
 * Strings that appear in more than one place.
 *
 * Not an i18n layer — the dashboard chrome is English. This exists so the same
 * sentence is not written twice with a comma's difference between them, and so
 * a test can assert against the string the screen actually shows.
 */
export const copy = {
  signIn: 'Sign in',
  signOut: 'Sign out',
  createAccount: 'Create account',
  accountCreated: 'Account created — sign in to continue.',
  whatAProjectIs: 'A project is one site: its own documents, its own environments, its own keys.',
  somethingWentWrong: 'Something went wrong. Try again in a moment.',
  tryAgain: 'Try again',
  noTranslationYet: (locale: string) => `This document has no ${locale} translation yet.`,
  inheritedFrom: (locale: string) => `Inherited from ${locale}`,
  unpublishedChanges: 'Unpublished changes',
  secretShownOnce:
    'Copy this secret now. It is shown once and cannot be retrieved again — revoke the key and mint a new one if you lose it.',
} as const
