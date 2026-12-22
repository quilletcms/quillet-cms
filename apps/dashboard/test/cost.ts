import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

/**
 * What a call on a whole input costs, as a multiple of the same calls on the
 * input cut into `pieces` — measured side by side in one process, so that
 * what the machine is like is in both halves and cancels out.
 *
 * A time against a fixed bound cannot guard a cost on a machine nobody
 * controls. The same call on the same 200 KB body, warm, in the same worker,
 * measured 0.85 s, 2.2 s and 5.3 s on one machine depending only on the state
 * of the heap it started in — and a slow state lasts for several calls in a
 * row — while a CI runner of two to four shared cores is slower to begin with
 * and starves V8's collector threads (run with `--single-threaded-gc`, the
 * same call took 4.5 s). CPU time does not filter any of that out: it is work
 * this process really did. No bound is loose enough for that and still tight
 * enough to catch a regression.
 *
 * What a regression changes is the *shape* of the cost. Linear work costs the
 * same whether the input comes whole or in pieces — a little less whole, which
 * pays each call's fixed costs once — and a quadratic scan costs `pieces`
 * times as much whole. So a ratio near 1 is linear and one near `pieces` is
 * quadratic, and a bound between the two cannot be moved by the machine.
 *
 * That holds only for work that is linear to begin with. A quadratic step
 * already inside the call — a parser's, on an input it merges piece by piece —
 * weighs more or less beside the linear rest depending on the machine and on
 * the heap, and the ratio moves with it: one body measured 1.9 on a
 * developer's machine and 7.4 on a shared runner (`markdown/speed.test.ts`).
 * So the input has to be one that everything the call rests on reads in
 * linear time, and a new one is worth measuring once under a small heap
 * (`--execArgv=--max-semi-space-size=1`) before its ratio is trusted.
 *
 * Two things keep the halves comparable. Each measurement starts from a
 * collected heap, because the heap's state is the larger difference between
 * one call and the next: a full collection, then a pause for the collector's
 * threads to finish sweeping rather than sweep inside the measurement. And the
 * two halves are measured in turn, three times, keeping the cheapest of each:
 * a busy machine adds to a measurement and cannot take away from it, so the
 * cheapest is the one nearest what the work itself costs. Both halves are the
 * same amount of input, so neither is a short measurement at the mercy of
 * the scheduler.
 *
 * Process CPU time rather than the main thread's: V8 hands part of a call to
 * its own threads — compiling, sweeping, marking — and how much depends on
 * how busy the machine is, so the main thread's share of the same work moves
 * between the halves when the total does not.
 */
export async function wholeOverPieces(
  whole: () => unknown,
  piece: () => unknown,
  pieces: number,
): Promise<number> {
  const cheapest = { whole: Infinity, pieces: Infinity }
  for (let round = 0; round < 3; round++) {
    cheapest.pieces = Math.min(
      cheapest.pieces,
      await cpuMs(() => {
        for (let i = 0; i < pieces; i++) piece()
      }),
    )
    cheapest.whole = Math.min(cheapest.whole, await cpuMs(whole))
  }
  return cheapest.whole / cheapest.pieces
}

// `gc` is a global only under `--expose-gc`. Set at run time, the flag takes
// effect in a context created after it, which is where this reads it from,
// and the workers' own command line is left as it is.
setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void

/** CPU milliseconds `run` takes, from a collected heap. */
async function cpuMs(run: () => unknown): Promise<number> {
  collect()
  await new Promise((resolve) => setTimeout(resolve, 30))
  const started = process.cpuUsage()
  run()
  const spent = process.cpuUsage(started)
  return (spent.user + spent.system) / 1000
}
