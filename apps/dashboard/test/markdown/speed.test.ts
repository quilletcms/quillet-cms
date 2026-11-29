import { describe, expect, it } from 'vitest'
import { representabilityOf } from '@/lib/markdown/representable'
import { wholeOverPieces } from '../cost'

/**
 * The check runs on every keystroke (`markdown-document-editor.tsx` memoises
 * one call per body), so the cost of answering §2 by rendering rather than by
 * guessing has to be paid on a big document without anybody noticing.
 *
 * These two bodies are the shapes four rounds of regular expressions went
 * quadratic on, and what this file guards is that none comes back: that a
 * body costs about what its thirty-two pieces cost, checked one after another
 * (`test/cost.ts`). A quadratic scan makes the whole body cost thirty-two
 * times as much as its pieces; linear work costs about the same. Asked that
 * way rather than as a time against a bound, because a bound had to choose
 * between a busy CI runner and the regression and could not have both: the
 * same steady-state call measured 0.9 s on a developer's machine and 2.3 s,
 * 2.7 s and 9.9 s on a shared runner, against 2 s.
 *
 * Measured, idle and beside fourteen CPU burners alike: the dense body costs
 * 0.9–1.0 times its pieces, and the prose body 1.8–2.1 times — its round trip
 * is not quite linear, and that is the cost the editor has today. With round
 * 4's tilde scan put back (every lone tilde that opens checked against every
 * later one), the prose body costs 9.8 times its pieces and the dense one 15.
 * The bound sits between the two.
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
    ['200 KB of prose with a tilde in every path', 'see ~/dir ', 20_000],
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
