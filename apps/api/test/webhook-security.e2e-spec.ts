import type { INestApplication } from '@nestjs/common'
import { JsonLogger } from '../src/common/logging/logger'
import { WebhookWorker } from '../src/webhooks/worker'
import {
  createProject,
  docs,
  registerAndLogin,
  webhooks,
  type TestProject,
  type WebhooksClient,
} from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

/**
 * The fourth, small suite of §11: `WEBHOOK_ALLOW_HTTP` unset, so the scheme
 * rule is in force. The only harness the constraints allow to boot without
 * it — every other suite talks to a loopback receiver over http.
 */
describe('webhook URLs, https only', () => {
  let harness: TestApp
  let api: WebhooksClient

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_HTTP: '0' } })
    const owner = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, owner.cookie)
    api = webhooks(harness.app, owner.cookie, project.slug)
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  it('refuses http:// with the https sentence, and lifting the address rule does not lift this one', async () => {
    // The harness still allows private networks here; the scheme is a separate switch.
    const res = await api
      .create({ name: 'Plain', url: 'http://127.0.0.1:4000/hook', events: ['content.published'] })
      .expect(422)
    expect(res.body.fields).toEqual({ url: 'Use an https:// URL.' })
    expect(res.body.message).toBe('Could not save the webhook.')
    const ftp = await api
      .create({ name: 'Plain', url: 'ftp://example.com/hook', events: ['content.published'] })
      .expect(422)
    expect(ftp.body.fields).toEqual({ url: 'Use an https:// URL.' })
  })
})

describe('what the log says about a delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let receiver: Receiver
  let api: WebhooksClient
  let project: TestProject
  let owner: string[]
  const lines: string[] = []

  beforeAll(async () => {
    harness = await withTestApp({
      logger: new JsonLogger({
        level: 'debug',
        stream: { write: (chunk: string) => lines.push(chunk) },
      }),
    })
    app = harness.app
    receiver = await startReceiver()
    owner = (await registerAndLogin(app)).cookie
    project = await createProject(app, owner)
    api = webhooks(app, owner, project.slug)
  }, 60_000)
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('names the delivery, the subscription, the event, the attempt, the outcome and the duration — and nothing secret', async () => {
    const token = 'QUERY-TOKEN-MUST-NOT-BE-LOGGED'
    const created = await api
      .create({
        name: 'Audited',
        url: `${receiver.url}?token=${token}`,
        events: ['content.published'],
        envs: ['prod'],
      })
      .expect(201)
    const secret: string = created.body.secret

    receiver.answer({ status: 503, body: 'RESPONSE-BODY-MUST-NOT-BE-LOGGED' })
    const ping = await api.test(created.body.id).expect(200)
    const content = docs(app, owner, project.slug, 'prod')
    await content
      .put('audit/page', 'en-US', { type: 'json', content: { title: 'CONTENT-NEVER-LEAVES' } })
      .expect(200)
    await content.publish([{ key: 'audit/page' }]).expect(200)
    await app.get(WebhookWorker).runOnce()
    const [, published] = receiver.requests
    const signature = String(published.headers['quillet-signature'])

    const everything = lines.join('')
    for (const forbidden of [
      secret,
      token,
      'RESPONSE-BODY-MUST-NOT-BE-LOGGED',
      'CONTENT-NEVER-LEAVES',
      signature.split(',')[1],
      published.body,
    ]) {
      expect(everything).not.toContain(forbidden)
    }
    expect(everything).not.toContain('whsec_')

    const about = lines.filter((line) => line.includes(ping.body.id))
    expect(about.length).toBeGreaterThan(0)
    const record = JSON.parse(about[0]) as { level: string; message: string; context: string }
    expect(record).toMatchObject({ level: 'warn', context: 'DeliveryRunner' })
    expect(record.message).toContain(
      `Delivery ${ping.body.id} (ping) for subscription ${created.body.id} attempt 1/1: failed Http503 in `,
    )
    expect(record.message).toMatch(/ in \d+ms/)
    // The URL itself is not in any line either: not its host, not its path.
    expect(everything).not.toContain(receiver.origin)
  })

  it('never puts the secret in an error, a list or a detail', async () => {
    const created = await api
      .create({ name: 'Quiet', url: receiver.url, events: ['content.published'] })
      .expect(201)
    const secret: string = created.body.secret
    const bodies = [
      (await api.list().expect(200)).body,
      (await api.get(created.body.id).expect(200)).body,
      (await api.patch(created.body.id, { colour: 'x' }).expect(422)).body,
      (await api.deliveries(created.body.id).expect(200)).body,
      (await api.test(created.body.id).expect(200)).body,
    ]
    expect(JSON.stringify(bodies)).not.toContain(secret)
    expect(JSON.stringify(bodies)).not.toContain('secretEnc')
  })
})
