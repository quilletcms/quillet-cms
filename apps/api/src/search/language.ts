/**
 * What an entry the map has nothing to say about is indexed as.
 *
 * Not a failure: `none` indexes the text as whole words with no stemming and
 * no stop-word list, which is what "we do not know this language" honestly
 * means. It is also the index's `default_language`, so a row written before
 * this map knew a subtag behaves the same way.
 */
export const NO_LANGUAGE = 'none'

/**
 * The primary subtags MongoDB's *community* build stems, and nothing else.
 *
 * The Enterprise-only languages — Arabic, Farsi, Urdu, Chinese — are
 * deliberately absent: naming a language the server does not have is an index
 * build that fails at deploy time rather than a search that quietly works less
 * well.
 */
const LANGUAGES: Readonly<Record<string, string>> = {
  da: 'danish',
  nl: 'dutch',
  en: 'english',
  fi: 'finnish',
  fr: 'french',
  de: 'german',
  hu: 'hungarian',
  it: 'italian',
  nb: 'norwegian',
  nn: 'norwegian',
  no: 'norwegian',
  pt: 'portuguese',
  ro: 'romanian',
  ru: 'russian',
  es: 'spanish',
  sv: 'swedish',
  tr: 'turkish',
}

/**
 * The text-search language for a locale, from its primary subtag (spec §3.3).
 *
 * Per document rather than per index, because one environment holds every
 * translation of a page in one collection: an index declared `english` would
 * stem `läuft` as if it were English and drop `die` from a German page as a
 * stop word. The region is ignored — `de-AT` is German — because Mongo has one
 * stemmer per language and no opinion about Austria.
 *
 * The query side calls this too, with the locale it is querying. A query
 * stemmed one way against text stemmed another is an index that cannot be
 * read, and one function is what stops the two from drifting.
 */
export function languageFor(locale: string): string {
  if (typeof locale !== 'string') return NO_LANGUAGE
  const primary = locale.split('-')[0].toLowerCase()
  return LANGUAGES[primary] ?? NO_LANGUAGE
}
