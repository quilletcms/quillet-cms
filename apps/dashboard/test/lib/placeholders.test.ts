import { describe, expect, it } from 'vitest'
import { placeholderNameProblem, placeholderProblem, placeholdersIn } from '@/lib/placeholders'
import { exampleFor, pluralCategories } from '@/lib/plural-categories'

/**
 * The cases of `apps/api/test/placeholders.spec.ts` and
 * `apps/api/test/plural-categories.spec.ts`, asked of the dashboard's copies:
 * the two have to agree about every text, and the way to know is to ask them
 * the same questions.
 */
describe('placeholders', () => {
  it('names each placeholder once, in first-seen order', () => {
    expect(placeholdersIn('Hi {{ name }}, {{count}} left, {{ name }}')).toEqual(['name', 'count'])
  })

  it('reads an escaped brace as text', () => {
    expect(placeholdersIn('Write \\{{ name }} to greet {{ user.first }}')).toEqual(['user.first'])
  })

  it('accepts exactly the declared set, in any order and any number of times', () => {
    expect(placeholderProblem('{{ a }} and {{ b }} and {{ a }}', ['b', 'a'])).toBeNull()
    expect(placeholderProblem('{{ a }}', ['a', 'b'])).toBe(
      'Use exactly these placeholders: {{ a }}, {{ b }}.',
    )
    expect(placeholderProblem('{{ a }} {{ c }}', ['a'])).toBe(
      'Use exactly these placeholders: {{ a }}.',
    )
    expect(placeholderProblem('Hi {{ a }}', [])).toBe('This text takes no placeholders.')
    expect(placeholderProblem('Hi', [])).toBeNull()
  })
})

describe('a name joining a declared list', () => {
  it('is a name such as count or user.name, of at most 64 characters', () => {
    expect(placeholderNameProblem('user.name', [])).toBeNull()
    expect(placeholderNameProblem('a'.repeat(64), [])).toBeNull()
    for (const bad of ['1st', 'user.', 'two words', '{{ name }}', 'a'.repeat(65)]) {
      expect(placeholderNameProblem(bad, [])).toBe(
        'A placeholder is a name such as count or user.name.',
      )
    }
  })

  it('is not one already listed', () => {
    expect(placeholderNameProblem('count', ['count'])).toBe('"count" is listed twice.')
  })

  it('is not a twenty-first', () => {
    const twenty = Array.from({ length: 20 }, (_, index) => `n${index}`)
    expect(placeholderNameProblem('more', twenty)).toBe('List at most 20 placeholders.')
    expect(placeholderNameProblem('more', twenty.slice(1))).toBeNull()
  })
})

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

describe('the number a form is shown with', () => {
  it('is the smallest count a translator thinks of for it', () => {
    expect(pluralCategories('uk-UA').map((form) => exampleFor('uk-UA', form))).toEqual([
      1, 2, 5, 1.5,
    ])
    expect(pluralCategories('en-US').map((form) => exampleFor('en-US', form))).toEqual([1, 2])
  })

  it('reaches the many of French with a million', () => {
    expect(exampleFor('fr-FR', 'many')).toBe(1000000)
  })

  it('is nothing for a form no candidate falls in', () => {
    expect(exampleFor('en-US', 'few')).toBeNull()
  })

  it('is nothing for a tag the runtime has no rules for, never the runtime’s own default', () => {
    // Its rules would be the runtime's default locale's, which label `other`
    // with a number the tag's own language may not put there.
    expect(exampleFor('xx-YY', 'other')).toBeNull()
    expect(exampleFor('xx-YY', 'one')).toBeNull()
    expect(exampleFor('not a tag', 'other')).toBeNull()
  })
})
