import { describe, expect, it } from 'vitest'
import { representabilityOf } from '@/lib/markdown/representable'

/**
 * The check runs on every keystroke (`markdown-document-editor.tsx` memoises
 * one call per body), so the cost of answering §2 by rendering rather than by
 * guessing has to be paid on a big document without anybody noticing.
 *
 * A file of its own on purpose: these two bodies are the shapes four rounds of
 * regular expressions went quadratic on, and a file to themselves keeps the
 * measurement away from two thousand other tests. The bound is loose enough
 * that CI noise cannot flake it and tight enough that a return to a quadratic
 * scan would fail it.
 *
 * Round 5's report said the same call took 4.5–7 s in a worker already warmed
 * by the rest of the markdown corpus, and a re-review could not reproduce that,
 * measuring 0.8 s warm. Both are right, and which one you get depends on one
 * thing: whether the worker has answered a *large* body before. Measured here,
 * after one pass over the whole corpus — first call on the 200 KB prose body
 * 4.65 s, second call on the same body 0.92 s, the dense body 0.85 s. The cost
 * is micromark meeting a 200 KB input in code V8 has just specialised for a few
 * hundred small ones, and it is paid once.
 *
 * So the bound below is honest only because this file runs in a worker of its
 * own: it is a regression guard against a return to quadratic scanning, not a
 * promise about the first big document of a session. 5 s rather than 3 s leaves
 * CI's noise somewhere to go.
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
    expect(took).toBeLessThan(5000)
  })
})
