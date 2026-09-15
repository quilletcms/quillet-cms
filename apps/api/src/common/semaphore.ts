/**
 * Lets `limit` pieces of work run at once and queues the rest.
 *
 * A bound on *concurrency*, which is not the same thing as a bound on rate: a
 * rate limit says how often work may be asked for, and this says how much of it
 * may be happening when it is. Both are needed where the work is expensive and
 * the caller is a stranger — the limit keeps a burst that fits inside the
 * budget from putting the whole burst in flight at once.
 *
 * It queues rather than refuses. The callers it was written for are already
 * behind a request budget, so the queue is bounded by that; refusing instead
 * would turn a burst into errors for requests that were going to be served
 * perfectly well a few milliseconds later.
 */
export class Semaphore {
  /** How many pieces of work are running right now. */
  private running = 0

  /** Waiting callers, each resolved as a slot comes free, oldest first. */
  private readonly queue: (() => void)[] = []

  constructor(private readonly limit: number) {}

  get active(): number {
    return this.running
  }

  /** How many callers are waiting for a slot. */
  get waiting(): number {
    return this.queue.length
  }

  /**
   * Runs `work` once a slot is free and answers what it answered.
   *
   * The slot is given back in a `finally`, so work that throws does not take
   * the slot with it — a leaked slot is permanent, and enough of them would
   * stop the queue moving for the life of the process.
   */
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    this.running += 1
    try {
      return await work()
    } finally {
      this.running -= 1
      this.queue.shift()?.()
    }
  }
}
