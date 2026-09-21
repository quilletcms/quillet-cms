import { NO_LANGUAGE, languageFor } from '../src/search/language'

/**
 * The map is half the index: Mongo stems and drops stop words per language,
 * and a query stemmed as English against text stemmed as German finds nothing
 * (spec §3.3). Both ends call this, which is what makes them agree.
 */
describe('languageFor', () => {
  it.each([
    ['da-DK', 'danish'],
    ['nl-NL', 'dutch'],
    ['en-US', 'english'],
    ['fi-FI', 'finnish'],
    ['fr-FR', 'french'],
    ['de-DE', 'german'],
    ['hu-HU', 'hungarian'],
    ['it-IT', 'italian'],
    ['nb-NO', 'norwegian'],
    ['nn-NO', 'norwegian'],
    ['no', 'norwegian'],
    ['pt-BR', 'portuguese'],
    ['ro-RO', 'romanian'],
    ['ru-RU', 'russian'],
    ['es-ES', 'spanish'],
    ['sv-SE', 'swedish'],
    ['tr-TR', 'turkish'],
  ])('maps %s to %s', (locale, language) => {
    expect(languageFor(locale)).toBe(language)
  })

  it('ignores the region subtag, so every German is German', () => {
    expect(languageFor('de-AT')).toBe('german')
    expect(languageFor('de-CH')).toBe('german')
    expect(languageFor('DE')).toBe('german')
  })

  it('answers none for a language Mongo’s community build does not stem', () => {
    // Deliberately not mapped: naming an Enterprise-only language is an index
    // build that fails at deploy time rather than a search that works.
    expect(languageFor('ar-EG')).toBe(NO_LANGUAGE)
    expect(languageFor('zh-CN')).toBe(NO_LANGUAGE)
    expect(languageFor('ja-JP')).toBe(NO_LANGUAGE)
  })

  it('answers none for a locale that is not one', () => {
    expect(languageFor('')).toBe(NO_LANGUAGE)
    expect(languageFor('----')).toBe(NO_LANGUAGE)
  })
})
