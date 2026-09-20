import Redis from 'ioredis'
import { LEASE_KEY, LEASE_TTL_MS, LeaderLease } from '../src/webhooks/lease'
import { WebhookWorker } from '../src/webhooks/worker'
import { testKeyPrefix, testRedisUrl, withTestApp, type TestApp } from './setup'

describe('the leader lease', () => {
  let harness: TestApp
  beforeAll(async () => {
    harness = await withTestApp()
  })
  afterAll(async () => {
    await harness?.close()
  })
  beforeEach(async () => {
    await harness.redis.del(LEASE_KEY)
  })

  it('is won by exactly one of two instances, and by the other once the first releases it', async () => {
    const a = new LeaderLease(harness.redis)
    const b = new LeaderLease(harness.redis)
    expect(await a.tryLead(Date.now())).toBe(true)
    expect(await b.tryLead(Date.now())).toBe(false)
    expect(await harness.redis.get(LEASE_KEY)).toBe(a.instanceId)
    const ttl = await harness.redis.pttl(LEASE_KEY)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(LEASE_TTL_MS)

    await a.release()
    expect(await harness.redis.get(LEASE_KEY)).toBeNull()
    expect(await b.tryLead(Date.now())).toBe(true)
    expect(await a.tryLead(Date.now())).toBe(false)
    await b.release()
  })

  it('renews only its own lease: a holder that lost it cannot extend somebody else’s', async () => {
    const a = new LeaderLease(harness.redis)
    const b = new LeaderLease(harness.redis)
    const start = Date.now()
    expect(await a.tryLead(start)).toBe(true)
    // The lease lapsed (a long pause) and b took it.
    await harness.redis.del(LEASE_KEY)
    expect(await b.tryLead(start)).toBe(true)
    // a's renewal, ten seconds on, finds b's id and gives up rather than extending it.
    expect(await a.tryLead(start + 10_001)).toBe(false)
    expect(await harness.redis.get(LEASE_KEY)).toBe(b.instanceId)
    // And a's release does not delete b's lease either.
    await a.release()
    expect(await harness.redis.get(LEASE_KEY)).toBe(b.instanceId)
    await b.release()
  })
})

describe('the worker loop', () => {
  it('takes the lease when it runs, and releases it on shutdown', async () => {
    const harness = await withTestApp({ env: { WEBHOOK_WORKER: '1' } })
    let closed = false
    try {
      const worker = harness.app.get(WebhookWorker)
      expect(worker.isRunning).toBe(true)
      worker.wake()
      // The first tick is a wake away; a bounded poll rather than a sleep.
      let holder: string | null = null
      for (let i = 0; i < 50 && holder === null; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        holder = await harness.redis.get(LEASE_KEY)
      }
      expect(holder).not.toBeNull()
      closed = true
      await harness.close()
      // Released explicitly on the way out, not left to lapse in thirty seconds.
      // The probe carries this run's key namespace, as every other client here
      // does: without it the `get` would look under a key nobody ever wrote and
      // answer `null` whatever the worker did.
      const probe = new Redis(testRedisUrl(), {
        keyPrefix: testKeyPrefix(),
        maxRetriesPerRequest: 1,
      })
      try {
        expect(await probe.get(LEASE_KEY)).toBeNull()
      } finally {
        probe.disconnect()
      }
    } finally {
      if (!closed) await harness.close().catch(() => undefined)
    }
  })

  it('stays off under WEBHOOK_WORKER=0, which is what every other suite runs under', async () => {
    const harness = await withTestApp()
    try {
      expect(harness.app.get(WebhookWorker).isRunning).toBe(false)
    } finally {
      await harness.close()
    }
  })
})
