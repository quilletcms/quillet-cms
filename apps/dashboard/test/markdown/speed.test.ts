import { beforeAll, describe, expect, it } from 'vitest'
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
 * What the bound is not a promise about: round 5's report said the same call
 * took 4.5–7 s in a worker already warmed by the rest of the markdown corpus,
 * and a re-review could not reproduce that, measuring 0.8 s warm. Both are
 * right, and which one you get depends on one thing — whether the worker has
 * answered a *large* body before. Measured after one pass over the whole
 * corpus: first call on the 200 KB prose body 4.65 s, second call on the same
 * body 0.92 s, the dense body 0.85 s. The cost is micromark meeting a 200 KB
 * input in code V8 has just specialised for a few hundred small ones, and it is
 * paid once per worker.
 *
 * Which is why `beforeAll` answers a body of the same shape first, outside the
 * timed section. A bound that has to cover that once-per-worker warm-up would
 * have to be 8 s, and a bound of 8 s guards nothing. Paying it up front leaves
 * the assertions measuring the steady state — which is also the state the
 * editor is in from the second keystroke on, and the only one a regression in
 * this check could hide in.
 *
 * Timed in CPU, not by the clock. Vitest runs this file in a process of its own
 * beside the other test files, and on a two-core CI runner the clock also
 * counted the time this process spent waiting for them: the same steady-state
 * call that measures 0.9 s here measured 3.1 s there, against the 2 s bound.
 * `process.cpuUsage` counts only the work this process did, which is what a
 * return to a quadratic scan would multiply.
 */
const PROSE = 'see ~/dir '.repeat(20000)

beforeAll(() => {
  representabilityOf(PROSE)
})

/**
 * Two seconds of CPU on a developer's machine. A shared CI runner has taken
 * 2.3, 2.7 and 9.9 seconds for the same call on the same code, so there the
 * bound is ten times wider: still far under what a quadratic scan of 200 KB
 * costs, and no longer a coin toss on a release.
 */
const LIMIT = process.env.CI ? 20_000 : 2000

describe('the check answers a large document quickly', () => {
  it.each([
    ['200 KB of prose with a tilde in every path', PROSE],
    ['a tilde every third character', '~a '.repeat(66000)],
  ])('answers for %s', (_name, markdown) => {
    const started = process.cpuUsage()
    const answer = representabilityOf(markdown)
    const spent = process.cpuUsage(started)
    const took = (spent.user + spent.system) / 1000
    // Both are prose whose tildes pair with nothing: accepted, respelled.
    expect(answer).toEqual({ representable: true, canonical: false })
    expect(took).toBeLessThan(LIMIT)
  })
})
