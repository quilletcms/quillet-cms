import { Injectable } from '@nestjs/common'

/**
 * The in-process nudge (§5, §6.1).
 *
 * Not an event on the emitter: there is exactly one consumer and it is in the
 * same module. A producer calls `wake()` after its commit; the loop's
 * `waitFor(ms)` resolves at once if a wake arrived since it last looked, and
 * otherwise when one arrives or `ms` passes, whichever is first.
 */
@Injectable()
export class WebhookWakeup {
  private pending = false
  private waiters: (() => void)[] = []

  wake(): void {
    this.pending = true
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  waitFor(ms: number): Promise<void> {
    if (this.pending) {
      this.pending = false
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      // `done` names `timer` before the line that assigns it, which is safe
      // because nothing can call `done` until `setTimeout` has returned: the
      // timer has not been armed and the waiter is not on the list yet.
      const done = (): void => {
        clearTimeout(timer)
        this.waiters = this.waiters.filter((waiter) => waiter !== done)
        this.pending = false
        resolve()
      }
      const timer = setTimeout(done, ms)
      // The loop's own sleep must not keep a process alive that has nothing
      // else to do — jest reports that as a leaked handle.
      timer.unref()
      this.waiters.push(done)
    })
  }
}
