import { z } from 'zod'

/**
 * What `GET /healthz` answers.
 *
 * It touches no dependency, so the only thing it can report is whether this
 * process still intends to serve: `ok`, or `shutting_down` with a 503 once a
 * termination signal has arrived.
 */
export const livenessSchema = z
  .strictObject({ status: z.enum(['ok', 'shutting_down']) })
  .meta({ description: 'Whether the process is still taking traffic.' })

/** What `GET /readyz` answers, at 200 and at 503 alike. */
export const readinessSchema = z
  .strictObject({
    status: z.enum(['ok', 'degraded']),
    mongo: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  })
  .meta({
    description:
      'Whether every dependency is reachable. `degraded` arrives with a 503, so a ' +
      'load balancer stops sending traffic without the pod being restarted.',
  })
