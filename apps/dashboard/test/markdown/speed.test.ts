import { describe, expect, it } from 'vitest'
import { representabilityOf } from '@/lib/markdown/representable'

/**
 * The check runs on every keystroke (`markdown-document-editor.tsx` memoises
 * one call per body), so the cost of answering §2 by rendering rather than by
 * guessing has to be paid on a big document without anybody noticing.
 *
 * A file of its own on purpose: a measurement taken after two thousand other
 * tests have warmed the same worker is a measurement of V8's mood, and these
 * two bodies are the shapes four rounds of regular expressions went quadratic
 * on. The bound is loose enough that CI noise cannot flake it and tight enough
 * that a return to a quadratic scan would fail it.
 */
describe('the check answers a large document quickly', () => {
  it.each([
    ['200 KB of prose with a tilde in every path', 'see ~/dir '.repeat(20000)],
    ['a tilde every third character', '~a '.repeat(66000)],
  ])('answers for %s', (_name, markdown) => {
    const started = performance.now()
    const answer = representabilityOf(markdown)
    const took = performance.now() - started
    // Both are prose whose tildes pair with nothing: accepted, respelled.
    expect(answer).toEqual({ representable: true, canonical: false })
    expect(took).toBeLessThan(3000)
  })
})
