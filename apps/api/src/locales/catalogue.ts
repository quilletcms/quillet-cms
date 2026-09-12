/** The direction a locale's text runs in, which a dashboard needs to lay it out. */
export type Direction = 'ltr' | 'rtl'

/** One entry of the catalogue: a BCP-47 tag and how to show it to a person. */
export type LocaleEntry = {
  tag: string
  /** The CLDR English name — what the dashboard lists. */
  name: string
  /** The language's own name for itself, so a reader recognises it without English. */
  nativeName: string
  direction: Direction
}

/**
 * Every locale a project may be authored in.
 *
 * Curated rather than derived from the IANA registry: the registry holds eight
 * thousand tags nobody writes content in, and a picker over it is a picker
 * nobody can use. This is every ISO 639-1 language with a widely used written
 * form, plus the regional and script variants a site actually publishes under.
 * Alphabetised by tag, because the dashboard shows it in this order and a test
 * proves it stays sorted; add an entry where it belongs, never at the end.
 *
 * The names are what ICU's CLDR data says — `Intl.DisplayNames` in English for
 * `name`, and in the locale itself for `nativeName` — and `test/catalogue.spec.ts`
 * holds every entry to that, so a name here is never one person's transcription.
 *
 * A tag a project already holds that is *not* here survives every update that
 * does not touch it (see `ProjectsService.assertCatalogued`), so growing or
 * pruning this list is never a migration.
 */
export const LOCALES: readonly LocaleEntry[] = [
  { tag: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', direction: 'ltr' },
  { tag: 'am', name: 'Amharic', nativeName: 'አማርኛ', direction: 'ltr' },
  { tag: 'ar', name: 'Arabic', nativeName: 'العربية', direction: 'rtl' },
  { tag: 'ar-EG', name: 'Arabic (Egypt)', nativeName: 'العربية (مصر)', direction: 'rtl' },
  {
    tag: 'ar-SA',
    name: 'Arabic (Saudi Arabia)',
    nativeName: 'العربية (المملكة العربية السعودية)',
    direction: 'rtl',
  },
  { tag: 'as', name: 'Assamese', nativeName: 'অসমীয়া', direction: 'ltr' },
  { tag: 'az', name: 'Azerbaijani', nativeName: 'azərbaycan', direction: 'ltr' },
  { tag: 'be', name: 'Belarusian', nativeName: 'беларуская', direction: 'ltr' },
  { tag: 'bg', name: 'Bulgarian', nativeName: 'български', direction: 'ltr' },
  { tag: 'bn', name: 'Bangla', nativeName: 'বাংলা', direction: 'ltr' },
  { tag: 'bo', name: 'Tibetan', nativeName: 'བོད་སྐད་', direction: 'ltr' },
  { tag: 'bs', name: 'Bosnian', nativeName: 'bosanski', direction: 'ltr' },
  { tag: 'ca', name: 'Catalan', nativeName: 'català', direction: 'ltr' },
  { tag: 'cs', name: 'Czech', nativeName: 'čeština', direction: 'ltr' },
  { tag: 'cy', name: 'Welsh', nativeName: 'Cymraeg', direction: 'ltr' },
  { tag: 'da', name: 'Danish', nativeName: 'dansk', direction: 'ltr' },
  { tag: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr' },
  { tag: 'de-AT', name: 'German (Austria)', nativeName: 'Deutsch (Österreich)', direction: 'ltr' },
  { tag: 'de-CH', name: 'German (Switzerland)', nativeName: 'Deutsch (Schweiz)', direction: 'ltr' },
  { tag: 'dv', name: 'Divehi', nativeName: 'ދިވެހި', direction: 'rtl' },
  { tag: 'dz', name: 'Dzongkha', nativeName: 'རྫོང་ཁ', direction: 'ltr' },
  { tag: 'el', name: 'Greek', nativeName: 'Ελληνικά', direction: 'ltr' },
  { tag: 'en', name: 'English', nativeName: 'English', direction: 'ltr' },
  {
    tag: 'en-AU',
    name: 'English (Australia)',
    nativeName: 'English (Australia)',
    direction: 'ltr',
  },
  { tag: 'en-CA', name: 'English (Canada)', nativeName: 'English (Canada)', direction: 'ltr' },
  {
    tag: 'en-GB',
    name: 'English (United Kingdom)',
    nativeName: 'English (United Kingdom)',
    direction: 'ltr',
  },
  { tag: 'en-IE', name: 'English (Ireland)', nativeName: 'English (Ireland)', direction: 'ltr' },
  { tag: 'en-IN', name: 'English (India)', nativeName: 'English (India)', direction: 'ltr' },
  {
    tag: 'en-NZ',
    name: 'English (New Zealand)',
    nativeName: 'English (New Zealand)',
    direction: 'ltr',
  },
  {
    tag: 'en-US',
    name: 'English (United States)',
    nativeName: 'English (United States)',
    direction: 'ltr',
  },
  { tag: 'eo', name: 'Esperanto', nativeName: 'Esperanto', direction: 'ltr' },
  { tag: 'es', name: 'Spanish', nativeName: 'español', direction: 'ltr' },
  {
    tag: 'es-419',
    name: 'Spanish (Latin America)',
    nativeName: 'español (Latinoamérica)',
    direction: 'ltr',
  },
  {
    tag: 'es-AR',
    name: 'Spanish (Argentina)',
    nativeName: 'español (Argentina)',
    direction: 'ltr',
  },
  { tag: 'es-ES', name: 'Spanish (Spain)', nativeName: 'español (España)', direction: 'ltr' },
  { tag: 'es-MX', name: 'Spanish (Mexico)', nativeName: 'español (México)', direction: 'ltr' },
  {
    tag: 'es-US',
    name: 'Spanish (United States)',
    nativeName: 'español (Estados Unidos)',
    direction: 'ltr',
  },
  { tag: 'et', name: 'Estonian', nativeName: 'eesti', direction: 'ltr' },
  { tag: 'eu', name: 'Basque', nativeName: 'euskara', direction: 'ltr' },
  { tag: 'fa', name: 'Persian', nativeName: 'فارسی', direction: 'rtl' },
  { tag: 'fi', name: 'Finnish', nativeName: 'suomi', direction: 'ltr' },
  { tag: 'fil', name: 'Filipino', nativeName: 'Filipino', direction: 'ltr' },
  { tag: 'fo', name: 'Faroese', nativeName: 'føroyskt', direction: 'ltr' },
  { tag: 'fr', name: 'French', nativeName: 'français', direction: 'ltr' },
  { tag: 'fr-BE', name: 'French (Belgium)', nativeName: 'français (Belgique)', direction: 'ltr' },
  { tag: 'fr-CA', name: 'French (Canada)', nativeName: 'français (Canada)', direction: 'ltr' },
  { tag: 'fr-CH', name: 'French (Switzerland)', nativeName: 'français (Suisse)', direction: 'ltr' },
  { tag: 'fy', name: 'Western Frisian', nativeName: 'Frysk', direction: 'ltr' },
  { tag: 'ga', name: 'Irish', nativeName: 'Gaeilge', direction: 'ltr' },
  { tag: 'gd', name: 'Scottish Gaelic', nativeName: 'Gàidhlig', direction: 'ltr' },
  { tag: 'gl', name: 'Galician', nativeName: 'galego', direction: 'ltr' },
  { tag: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', direction: 'ltr' },
  { tag: 'ha', name: 'Hausa', nativeName: 'Hausa', direction: 'ltr' },
  { tag: 'he', name: 'Hebrew', nativeName: 'עברית', direction: 'rtl' },
  { tag: 'hi', name: 'Hindi', nativeName: 'हिन्दी', direction: 'ltr' },
  { tag: 'hr', name: 'Croatian', nativeName: 'hrvatski', direction: 'ltr' },
  { tag: 'ht', name: 'Haitian Creole', nativeName: 'kreyòl ayisyen', direction: 'ltr' },
  { tag: 'hu', name: 'Hungarian', nativeName: 'magyar', direction: 'ltr' },
  { tag: 'hy', name: 'Armenian', nativeName: 'հայերեն', direction: 'ltr' },
  { tag: 'id', name: 'Indonesian', nativeName: 'Indonesia', direction: 'ltr' },
  { tag: 'ig', name: 'Igbo', nativeName: 'Igbo', direction: 'ltr' },
  { tag: 'is', name: 'Icelandic', nativeName: 'íslenska', direction: 'ltr' },
  { tag: 'it', name: 'Italian', nativeName: 'italiano', direction: 'ltr' },
  {
    tag: 'it-CH',
    name: 'Italian (Switzerland)',
    nativeName: 'italiano (Svizzera)',
    direction: 'ltr',
  },
  { tag: 'ja', name: 'Japanese', nativeName: '日本語', direction: 'ltr' },
  { tag: 'jv', name: 'Javanese', nativeName: 'Jawa', direction: 'ltr' },
  { tag: 'ka', name: 'Georgian', nativeName: 'ქართული', direction: 'ltr' },
  { tag: 'kk', name: 'Kazakh', nativeName: 'қазақ тілі', direction: 'ltr' },
  { tag: 'km', name: 'Khmer', nativeName: 'ខ្មែរ', direction: 'ltr' },
  { tag: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', direction: 'ltr' },
  { tag: 'ko', name: 'Korean', nativeName: '한국어', direction: 'ltr' },
  { tag: 'ku', name: 'Kurdish', nativeName: 'kurdî (kurmancî)', direction: 'ltr' },
  { tag: 'ky', name: 'Kyrgyz', nativeName: 'кыргызча', direction: 'ltr' },
  { tag: 'lb', name: 'Luxembourgish', nativeName: 'Lëtzebuergesch', direction: 'ltr' },
  { tag: 'lo', name: 'Lao', nativeName: 'ລາວ', direction: 'ltr' },
  { tag: 'lt', name: 'Lithuanian', nativeName: 'lietuvių', direction: 'ltr' },
  { tag: 'lv', name: 'Latvian', nativeName: 'latviešu', direction: 'ltr' },
  { tag: 'mg', name: 'Malagasy', nativeName: 'Malagasy', direction: 'ltr' },
  { tag: 'mi', name: 'Māori', nativeName: 'Māori', direction: 'ltr' },
  { tag: 'mk', name: 'Macedonian', nativeName: 'македонски', direction: 'ltr' },
  { tag: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', direction: 'ltr' },
  { tag: 'mn', name: 'Mongolian', nativeName: 'монгол', direction: 'ltr' },
  { tag: 'mr', name: 'Marathi', nativeName: 'मराठी', direction: 'ltr' },
  { tag: 'ms', name: 'Malay', nativeName: 'Melayu', direction: 'ltr' },
  { tag: 'mt', name: 'Maltese', nativeName: 'Malti', direction: 'ltr' },
  { tag: 'my', name: 'Burmese', nativeName: 'မြန်မာ', direction: 'ltr' },
  { tag: 'nb', name: 'Norwegian Bokmål', nativeName: 'norsk bokmål', direction: 'ltr' },
  { tag: 'ne', name: 'Nepali', nativeName: 'नेपाली', direction: 'ltr' },
  { tag: 'nl', name: 'Dutch', nativeName: 'Nederlands', direction: 'ltr' },
  { tag: 'nl-BE', name: 'Dutch (Belgium)', nativeName: 'Nederlands (België)', direction: 'ltr' },
  { tag: 'nn', name: 'Norwegian Nynorsk', nativeName: 'norsk nynorsk', direction: 'ltr' },
  { tag: 'no', name: 'Norwegian', nativeName: 'norsk', direction: 'ltr' },
  { tag: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', direction: 'ltr' },
  { tag: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', direction: 'ltr' },
  { tag: 'pl', name: 'Polish', nativeName: 'polski', direction: 'ltr' },
  { tag: 'ps', name: 'Pashto', nativeName: 'پښتو', direction: 'rtl' },
  { tag: 'pt', name: 'Portuguese', nativeName: 'português', direction: 'ltr' },
  { tag: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'português (Brasil)', direction: 'ltr' },
  {
    tag: 'pt-PT',
    name: 'Portuguese (Portugal)',
    nativeName: 'português (Portugal)',
    direction: 'ltr',
  },
  { tag: 'qu', name: 'Quechua', nativeName: 'Runasimi', direction: 'ltr' },
  { tag: 'rm', name: 'Romansh', nativeName: 'rumantsch', direction: 'ltr' },
  { tag: 'ro', name: 'Romanian', nativeName: 'română', direction: 'ltr' },
  { tag: 'ru', name: 'Russian', nativeName: 'русский', direction: 'ltr' },
  { tag: 'rw', name: 'Kinyarwanda', nativeName: 'Ikinyarwanda', direction: 'ltr' },
  { tag: 'sd', name: 'Sindhi', nativeName: 'سنڌي', direction: 'rtl' },
  { tag: 'si', name: 'Sinhala', nativeName: 'සිංහල', direction: 'ltr' },
  { tag: 'sk', name: 'Slovak', nativeName: 'slovenčina', direction: 'ltr' },
  { tag: 'sl', name: 'Slovenian', nativeName: 'slovenščina', direction: 'ltr' },
  { tag: 'sn', name: 'Shona', nativeName: 'chiShona', direction: 'ltr' },
  { tag: 'so', name: 'Somali', nativeName: 'Soomaali', direction: 'ltr' },
  { tag: 'sq', name: 'Albanian', nativeName: 'shqip', direction: 'ltr' },
  { tag: 'sr', name: 'Serbian', nativeName: 'српски', direction: 'ltr' },
  { tag: 'sr-Cyrl', name: 'Serbian (Cyrillic)', nativeName: 'српски (ћирилица)', direction: 'ltr' },
  { tag: 'sr-Latn', name: 'Serbian (Latin)', nativeName: 'srpski (latinica)', direction: 'ltr' },
  { tag: 'st', name: 'Southern Sotho', nativeName: 'Sesotho', direction: 'ltr' },
  { tag: 'su', name: 'Sundanese', nativeName: 'Basa Sunda', direction: 'ltr' },
  { tag: 'sv', name: 'Swedish', nativeName: 'svenska', direction: 'ltr' },
  { tag: 'sw', name: 'Swahili', nativeName: 'Kiswahili', direction: 'ltr' },
  { tag: 'ta', name: 'Tamil', nativeName: 'தமிழ்', direction: 'ltr' },
  { tag: 'te', name: 'Telugu', nativeName: 'తెలుగు', direction: 'ltr' },
  { tag: 'tg', name: 'Tajik', nativeName: 'тоҷикӣ', direction: 'ltr' },
  { tag: 'th', name: 'Thai', nativeName: 'ไทย', direction: 'ltr' },
  { tag: 'ti', name: 'Tigrinya', nativeName: 'ትግርኛ', direction: 'ltr' },
  { tag: 'tk', name: 'Turkmen', nativeName: 'türkmen dili', direction: 'ltr' },
  { tag: 'tr', name: 'Turkish', nativeName: 'Türkçe', direction: 'ltr' },
  { tag: 'tt', name: 'Tatar', nativeName: 'татар', direction: 'ltr' },
  { tag: 'ug', name: 'Uyghur', nativeName: 'ئۇيغۇرچە', direction: 'rtl' },
  { tag: 'uk', name: 'Ukrainian', nativeName: 'українська', direction: 'ltr' },
  { tag: 'ur', name: 'Urdu', nativeName: 'اردو', direction: 'rtl' },
  { tag: 'uz', name: 'Uzbek', nativeName: 'o‘zbek', direction: 'ltr' },
  { tag: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', direction: 'ltr' },
  { tag: 'xh', name: 'Xhosa', nativeName: 'IsiXhosa', direction: 'ltr' },
  { tag: 'yi', name: 'Yiddish', nativeName: 'ייִדיש', direction: 'rtl' },
  { tag: 'yo', name: 'Yoruba', nativeName: 'Èdè Yorùbá', direction: 'ltr' },
  { tag: 'zh', name: 'Chinese', nativeName: '中文', direction: 'ltr' },
  {
    tag: 'zh-HK',
    name: 'Chinese (Hong Kong SAR China)',
    nativeName: '中文（中國香港特別行政區）',
    direction: 'ltr',
  },
  { tag: 'zh-Hans', name: 'Chinese (Simplified)', nativeName: '中文（简体）', direction: 'ltr' },
  { tag: 'zh-Hant', name: 'Chinese (Traditional)', nativeName: '中文（繁體）', direction: 'ltr' },
  { tag: 'zh-TW', name: 'Chinese (Taiwan)', nativeName: '中文（台灣）', direction: 'ltr' },
  { tag: 'zu', name: 'Zulu', nativeName: 'isiZulu', direction: 'ltr' },
]

/** The tags alone, for the membership check every project write makes. */
export const LOCALE_TAGS: ReadonlySet<string> = new Set(LOCALES.map((locale) => locale.tag))

export function isKnownLocale(tag: string): boolean {
  return LOCALE_TAGS.has(tag)
}

/** What a tag outside the catalogue is told, on the field that carried it. */
export const CHOOSE_FROM_LIST = 'Choose a locale from the list.'
