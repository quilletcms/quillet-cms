import { placeholderProblem, placeholdersIn } from '../src/schemas/placeholders'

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
