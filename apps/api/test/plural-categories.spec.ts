import { pluralCategories } from '../src/locales/plural-categories'

describe('pluralCategories', () => {
  it.each([
    ['en-US', ['one', 'other']],
    ['uk-UA', ['one', 'few', 'many', 'other']],
    ['ja-JP', ['other']],
    ['ar-SA', ['zero', 'one', 'two', 'few', 'many', 'other']],
  ])('%s', (locale, categories) => expect(pluralCategories(locale)).toEqual(categories))

  it('answers only `other` for a tag the runtime has no rules for, never its own default', () => {
    expect(pluralCategories('xx-YY')).toEqual(['other'])
    expect(pluralCategories('not a tag')).toEqual(['other'])
  })
})
