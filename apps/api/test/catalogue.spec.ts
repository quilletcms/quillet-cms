import { CHOOSE_FROM_LIST, isKnownLocale, LOCALE_TAGS, LOCALES } from '../src/locales/catalogue'

/** The grammar `projects.controller` holds a tag to, so the catalogue cannot list one it would refuse. */
const TAG = /^[a-z]{2,3}-(?:[A-Z]{2}|\d{3})$/

/**
 * Tags ICU has no locale data of their own for. `Intl.DisplayNames` in such a
 * locale falls back to English, so it cannot say what the language calls
 * itself; the catalogue's autonym for these is the one the language's own
 * speakers write, and only the English name is checked. Listed so a tag added
 * later cannot slip past the check by being unknown.
 */
const NO_ICU_AUTONYM = new Set(['dv-MV', 'ht-HT'])

/**
 * `standard` rather than the default `dialect`: a picker sorted by tag wants
 * `English (United Kingdom)` under `English`, not `British English` filed
 * between `Basque` and `Bulgarian` — and never `Flemish` for `nl-BE`.
 */
const DISPLAY = { type: 'language', languageDisplay: 'standard' } as const

describe('the locale catalogue', () => {
  it('is alphabetised by tag, with no tag twice', () => {
    const tags = LOCALES.map((locale) => locale.tag)
    expect(tags).toEqual([...tags].sort())
    expect(new Set(tags).size).toBe(tags.length)
    expect(LOCALE_TAGS.size).toBe(tags.length)
  })

  it('holds only well-formed tags, each with both names and a direction', () => {
    for (const locale of LOCALES) {
      expect(locale.tag).toMatch(TAG)
      expect(locale.name.trim()).not.toBe('')
      expect(locale.nativeName.trim()).not.toBe('')
      expect(['ltr', 'rtl']).toContain(locale.direction)
    }
  })

  /**
   * Every name is what CLDR says, not one person's transcription. ICU ships
   * inside Node, so this is the same data `Intl` gives a browser — and the one
   * place a wrong autonym would be noticed by somebody who reads the language.
   */
  it('names and orients every locale as ICU does, in English and in the language itself', () => {
    const english = new Intl.DisplayNames(['en'], DISPLAY)
    const drift = LOCALES.flatMap((locale) => {
      const expected = {
        name: english.of(locale.tag),
        nativeName: NO_ICU_AUTONYM.has(locale.tag)
          ? locale.nativeName
          : new Intl.DisplayNames([locale.tag], DISPLAY).of(locale.tag),
        // The one field a wrong value would visibly break a dashboard on.
        direction: new Intl.Locale(locale.tag).getTextInfo().direction,
      }
      const actual = {
        name: locale.name,
        nativeName: locale.nativeName,
        direction: locale.direction,
      }
      return JSON.stringify(actual) === JSON.stringify(expected)
        ? []
        : [{ tag: locale.tag, actual, expected }]
    })
    expect(drift).toEqual([])
  })

  it('lists the tags it says ICU cannot name, and every one of them really is unknown', () => {
    for (const tag of NO_ICU_AUTONYM) {
      expect(LOCALE_TAGS.has(tag)).toBe(true)
      expect(Intl.DisplayNames.supportedLocalesOf([tag])).toEqual([])
    }
  })

  it('knows the tags the fixtures in this repository use, and not a made-up one', () => {
    for (const tag of [
      'en-US',
      'de-DE',
      'fr-FR',
      'uk-UA',
      'en-GB',
      'pt-BR',
      'zh-CN',
      'sr-RS',
      'es-419',
    ]) {
      expect(isKnownLocale(tag)).toBe(true)
    }
    expect(isKnownLocale('xx-XX')).toBe(false)
    expect(isKnownLocale('en')).toBe(false)
    expect(isKnownLocale('English')).toBe(false)
    expect(CHOOSE_FROM_LIST).toBe('Choose a locale from the list.')
  })
})
