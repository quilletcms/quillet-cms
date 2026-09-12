/**
 * A request held until the test says so.
 *
 * For the states between a request and its answer — a loading skeleton, a
 * picker that has to be usable before its options arrive. A resolver that
 * `await`s `held` and then returns nothing hands the request on to the seeded
 * handler, so the answer is the real one, only later; and the test decides
 * when "later" is, rather than racing a timer against a render that takes
 * longer on a loaded machine than the timer allowed.
 */
export function gate(): { held: Promise<void>; release: () => void } {
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}
