import {
  Controller,
  Get,
  InternalServerErrorException,
  Logger,
  type INestApplication,
} from '@nestjs/common'
import request from 'supertest'
import { FieldValidationException } from '../src/common/errors/field-error'
import { JsonLogger } from '../src/common/logging/logger'
import { withTestApp, type TestApp } from './setup'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/**
 * No real endpoint throws yet — this task lands the error contract before the
 * endpoints that rely on it — so the probe stands in for them.
 */
@Controller('probe')
class ProbeController {
  private readonly logger = new Logger(ProbeController.name)

  @Get('log')
  logs() {
    this.logger.log('handling the probe')
    return { ok: true }
  }

  @Get('fields')
  fields(): never {
    throw new FieldValidationException(
      { email: 'Already registered.' },
      'Could not create the account.',
    )
  }

  @Get('boom')
  boom(): never {
    throw new Error('mongodb://admin:hunter2@cluster refused the write')
  }

  @Get('deliberate-500')
  deliberate(): never {
    throw new InternalServerErrorException('The importer is offline.')
  }
}

describe('request ids and structured logging', () => {
  let harness: TestApp | undefined
  let app: INestApplication
  let lines: string[] = []

  const records = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>)

  beforeAll(async () => {
    harness = await withTestApp({
      controllers: [ProbeController],
      logger: new JsonLogger({
        level: 'debug',
        stream: {
          write(chunk: string) {
            lines.push(chunk)
            return true
          },
        },
      }),
    })
    app = harness.app
  })

  afterAll(async () => {
    await harness?.close()
  })

  beforeEach(() => {
    lines = []
  })

  it('echoes a request id the caller supplied, on every route including the probes', async () => {
    const res = await request(app.getHttpServer())
      .get('/healthz')
      .set('x-request-id', 'abc-123')
      .expect(200)

    expect(res.headers['x-request-id']).toBe('abc-123')
  })

  it('mints a request id when the caller sends none', async () => {
    const res = await request(app.getHttpServer()).get('/healthz').expect(200)

    expect(res.headers['x-request-id']).toMatch(UUID)
  })

  it('mints its own id rather than echoing one too long or oddly shaped', async () => {
    const tooLong = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'a'.repeat(129))
      .expect(200)
    expect(tooLong.headers['x-request-id']).toMatch(UUID)

    const hostile = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'abc <script>')
      .expect(200)
    expect(hostile.headers['x-request-id']).toMatch(UUID)
  })

  it('still adopts one that fits the grammar', async () => {
    const res = await request(app.getHttpServer())
      .get('/probe/log')
      .set('x-request-id', 'trace-01.abc_DEF')
      .expect(200)
    expect(res.headers['x-request-id']).toBe('trace-01.abc_DEF')
  })

  it('stamps every line logged during a request with that request id', async () => {
    await request(app.getHttpServer()).get('/probe/log').set('x-request-id', 'trace-me').expect(200)

    const handled = records().find((l) => l.message === 'handling the probe')
    expect(handled).toMatchObject({
      level: 'info',
      requestId: 'trace-me',
      context: 'ProbeController',
    })
  })

  it('renders a field validation failure as the 422 body the dashboard reads', async () => {
    const res = await request(app.getHttpServer()).get('/probe/fields').expect(422)

    expect(res.body).toEqual({
      error: 'validation_failed',
      message: 'Could not create the account.',
      fields: { email: 'Already registered.' },
    })
    // A field failure is the caller's problem, not an incident: nothing logged.
    expect(records().filter((l) => l.level === 'error')).toEqual([])
  })

  it('masks an unexpected error and never leaks its internals to the caller', async () => {
    const res = await request(app.getHttpServer())
      .get('/probe/boom')
      .set('x-request-id', 'boom-1')
      .expect(500)

    expect(res.body).toEqual({ error: 'internal', message: 'Something went wrong.' })
    expect(JSON.stringify(res.body)).not.toContain('hunter2')
  })

  it('logs the unexpected error with its stack and the failing request id', async () => {
    await request(app.getHttpServer()).get('/probe/boom').set('x-request-id', 'boom-2').expect(500)

    const failure = records().find((l) => l.level === 'error')
    expect(failure).toBeDefined()
    expect(failure).toMatchObject({ requestId: 'boom-2', context: 'FieldErrorFilter' })
    expect(String(failure?.stack)).toContain('hunter2')
    expect(String(failure?.stack)).toContain('at ')
  })

  it('keeps a deliberate 5xx body but still logs it as an incident', async () => {
    const res = await request(app.getHttpServer())
      .get('/probe/deliberate-500')
      .set('x-request-id', 'offline-1')
      .expect(500)

    // The framework's envelope, rewritten like every other one: a code and a
    // sentence, and no `statusCode` beside the status that already said it.
    expect(res.body).toEqual({ error: 'http_500', message: 'The importer is offline.' })
    expect(records().find((l) => l.level === 'error')).toMatchObject({ requestId: 'offline-1' })
  })

  it('gives an unrouted request the same envelope every other failure has', async () => {
    const res = await request(app.getHttpServer()).get('/no-such-route').expect(404)

    expect(res.body).toMatchObject({ error: 'not_found', message: expect.any(String) })
    expect(res.headers['x-request-id']).toMatch(UUID)
  })
})
