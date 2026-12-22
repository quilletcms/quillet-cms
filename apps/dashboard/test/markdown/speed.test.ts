import { describe, expect, it } from 'vitest'
import { representabilityOf } from '@/lib/markdown/representable'
import { wholeOverPieces } from '../cost'

/**
 * The check runs on every keystroke (`markdown-document-editor.tsx` memoises
 * one call per body), so the cost of answering §2 by rendering rather than by
 * guessing has to be paid on a big document without anybody noticing.
 *
 * Four rounds of regular expressions went quadratic on one long paragraph of
 * tildes that open and never close — a path in a home directory, a tilde in
 * front of every word — and what this file guards is that none comes back:
 * that such a body costs about what its thirty-two pieces cost, checked one
 * after another (`test/cost.ts`). A quadratic scan makes the whole body cost
 * thirty-two times as much as its pieces; linear work costs about the same.
 * Asked that way rather than as a time against a bound, because a bound had
 * to choose between a busy CI runner and the regression and could not have
 * both: the same steady-state call measured 0.9 s on a developer's machine
 * and 2.3 s, 2.7 s and 9.9 s on a shared runner, against 2 s.
 *
 * Each is also a body the preview's own parser reads in linear time, and the
 * ratio says nothing about our code on one it does not. Between two tildes
 * there is a single run of text: micromark merges adjacent runs with one
 * `splice` of the paragraph's whole event list per stretch, and a word after
 * a space starts a new run. The first body used to be prose, `see ~/dir `,
 * which is twenty thousand stretches of two runs each and as many splices,
 * where these two bodies cause none. On it the two renders were all but a
 * hundredth of the check's time and cost 2.1 and 2.8 times their pieces, and
 * how much those splices weigh beside the rest depends on how the heap is
 * sized, which is the machine's business: the check cost 1.9 times its pieces
 * on a developer's machine, 3.8 with `--max-old-space-size=256`, 5.3 to 6.7
 * with `--max-semi-space-size=1` and 7.4 on a shared runner, against a bound
 * of 4. That cost is the parser's, on a paragraph no writer has; these bodies
 * leave it nothing to merge, so what moves the ratio is ours.
 *
 * Measured with the default heap, with `--max-semi-space-size=1` and with
 * `--max-old-space-size=256`: the paths cost 0.9–1.0 times their pieces, and
 * the dense body 1.0–1.3, or 1.7 under the 256 MB limit. With round 4's tilde
 * scan put back (every lone tilde that opens checked against every later
 * one), the paths cost 10 times their pieces and the dense body 20, with the
 * default heap and the small young generation alike. The bound sits between
 * the two.
 *
 * Both bodies are answered once before anything is measured, which is also
 * the check that they are accepted: the first call on a large body after
 * small ones pays for V8 specialising the code for it, once per worker, and
 * the editor is in the steady state from the second keystroke on.
 */
/** How many pieces the body is also checked in. */
const PIECES = 32

/**
 * Some seconds when linear and minutes when not: the test is to fail on the
 * ratio, not on vitest's five seconds.
 */
const TIMEOUT = 300_000

describe('the check answers a large document in time that grows with its length', () => {
  it.each([
    ['200 KB of paths with a tilde in each', '~/dir/sub ', 20_000],
    ['200 KB with a tilde every third character', '~a ', 66_560],
  ])(
    'answers for %s',
    async (_name, unit, times) => {
      const large = unit.repeat(times)
      const small = unit.repeat(times / PIECES)
      // Both are prose whose tildes pair with nothing: accepted, respelled.
      expect(representabilityOf(large)).toEqual({ representable: true, canonical: false })
      expect(representabilityOf(small)).toEqual({ representable: true, canonical: false })

      const ratio = await wholeOverPieces(
        () => representabilityOf(large),
        () => representabilityOf(small),
        PIECES,
      )
      expect(ratio).toBeLessThan(4)
    },
    TIMEOUT,
  )
})
