import { Semaphore } from '../src/common/semaphore'

/** Resolvable from outside, so a test decides when work finishes. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('Semaphore', () => {
  it('runs up to its limit at once and makes the rest wait', async () => {
    const gate = new Semaphore(2)
    const gates = [deferred(), deferred(), deferred()]
    let started = 0

    const runs = gates.map((g) =>
      gate.run(async () => {
        started += 1
        await g.promise
      }),
    )

    // Two are in; the third is behind them, not beside them.
    await Promise.resolve()
    expect(started).toBe(2)
    expect(gate.active).toBe(2)

    gates[0].resolve()
    await runs[0]
    expect(started).toBe(3)

    gates[1].resolve()
    gates[2].resolve()
    await Promise.all(runs)
    expect(gate.active).toBe(0)
  })

  it('gives the slot back when the work throws, rather than leaking it', async () => {
    // A leaked slot is permanent: enough of them and nothing ever runs again.
    const gate = new Semaphore(1)
    await expect(gate.run(() => Promise.reject(new Error('nope')))).rejects.toThrow('nope')
    expect(gate.active).toBe(0)
    await expect(gate.run(async () => 'through')).resolves.toBe('through')
  })

  it('returns what the work returned', async () => {
    expect(await new Semaphore(1).run(async () => 42)).toBe(42)
  })
})
