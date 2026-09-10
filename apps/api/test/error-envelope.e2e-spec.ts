import {
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  NotFoundException,
  UnauthorizedException,
  type INestApplication,
} from '@nestjs/common'
import request from 'supertest'
import { NOT_SIGNED_IN } from '../src/auth/guards/session.guard'
import { FieldValidationException } from '../src/common/errors/field-error'
import { WriteConflictException } from '../src/common/errors/write-conflict'
import { SAVE_RACE_LOST } from '../src/documents/documents.service'
import { OWNER_IS_A_PERSON, NO_SUCH_PROJECT } from '../src/projects/guards/project-role.guard'
import { withTestApp, type TestApp } from './setup'

/**
 * The exceptions the API constructs, one route each.
 *
 * A probe rather than seven real endpoints because the envelope is the
 * *filter's* work, not any handler's: `FieldErrorFilter` is the single place a
 * thrown value becomes a body, so throwing exactly what the API throws proves
 * exactly what a caller of the API receives. The three failures that are not
 * thrown by application code at all — no such route, a body over the limit, a
 * spent rate limit — are exercised through the real transport below.
 */
@Controller('envelope')
class EnvelopeProbeController {
  @Get('unauthorized')
  unauthorized(): never {
    throw new UnauthorizedException(NOT_SIGNED_IN)
  }

  @Get('forbidden')
  forbidden(): never {
    throw new ForbiddenException(OWNER_IS_A_PERSON)
  }

  @Get('not-found')
  notFound(): never {
    throw new NotFoundException(NO_SUCH_PROJECT)
  }

  @Get('conflict')
  conflict(): never {
    throw new WriteConflictException(SAVE_RACE_LOST)
  }

  @Get('validation')
  validation(): never {
    throw new FieldValidationException({ locale: 'Choose a locale.' }, 'Could not save.')
  }

  /** A status nothing maps by name, thrown with a bare string body. */
  @Get('teapot')
  teapot(): never {
    throw new HttpException('A message and nothing else.', 418)
  }
}

/** Every key an envelope is allowed to carry. */
const ALLOWED = ['error', 'message', 'fields']

describe('the error envelope', () => {
  let harness: TestApp
  let app: INestApplication
  const http = () => request(app.getHttpServer())

  beforeAll(async () => {
    harness = await withTestApp({
      controllers: [EnvelopeProbeController],
      // A limit small enough to trip with a request body, and an auth budget
      // of one attempt — the two failures raised before a handler is ever
      // reached.
      env: { JSON_BODY_LIMIT: '1kb', AUTH_RATE_LIMIT: '1' },
    })
    app = harness.app

    // Spends that one attempt, so the sign-in below is already over the line.
    // The 413 case costs nothing: a body the parser refuses never reaches the
    // guard that would have counted it.
    await http().post('/api/v1/auth/login').send({ email: 'a@b.test', password: 'x' })
  })

  afterAll(async () => {
    await harness?.close()
  })

  /**
   * Every failure a caller can be handed, and the machine code it carries.
   *
   * Written out rather than derived, for the reason the OpenAPI route list is:
   * this is the contract a generated client branches on, and a list read off
   * the implementation would agree with it whatever it said.
   */
  const ENVELOPES: { what: string; status: number; error: string; send: () => request.Test }[] = [
    {
      what: 'no credential',
      status: 401,
      error: 'unauthorized',
      send: () => http().get('/envelope/unauthorized'),
    },
    {
      what: 'a credential that may not do this',
      status: 403,
      error: 'forbidden',
      send: () => http().get('/envelope/forbidden'),
    },
    {
      what: 'a resource that is not there',
      status: 404,
      error: 'not_found',
      send: () => http().get('/envelope/not-found'),
    },
    {
      what: 'a route that does not exist',
      status: 404,
      error: 'not_found',
      send: () => http().get('/no-such-route-at-all'),
    },
    {
      what: 'a write that lost its race',
      status: 409,
      error: 'conflict',
      send: () => http().get('/envelope/conflict'),
    },
    {
      what: 'a body over the limit',
      status: 413,
      error: 'payload_too_large',
      send: () =>
        http()
          .post('/api/v1/auth/login')
          .send({ email: 'a@b.test', password: 'x'.repeat(4096) }),
    },
    {
      what: 'input refused field by field',
      status: 422,
      error: 'validation_failed',
      send: () => http().get('/envelope/validation'),
    },
    {
      what: 'a budget already spent',
      status: 429,
      error: 'rate_limited',
      // Small enough to pass the body limit above, so this is the failure it
      // meets rather than the 413.
      send: () => http().post('/api/v1/auth/login').send({ email: 'a@b.test', password: 'x' }),
    },
  ]

  it.each(ENVELOPES)('answers $what with $status $error', async ({ status, error, send }) => {
    const res = await send().expect(status)

    // A machine code, always: `error` means the same thing in every envelope
    // this API serves, which is the whole point of the contract. It was
    // previously the framework's human reason phrase in some of them — and
    // `"Forbidden"` and `forbidden` collided on 403, where a batch refusal and
    // a guard refusal are genuinely different answers.
    expect(res.body.error).toBe(error)
    expect(res.body.error).toMatch(/^[a-z_]+$/)
    // Human-readable, and separate from the code. Never an array.
    expect(typeof res.body.message).toBe('string')
    // `statusCode` above all: the HTTP status already carries it, and a body
    // that repeated it invited a client to read the wrong one.
    expect(Object.keys(res.body).filter((key) => !ALLOWED.includes(key))).toEqual([])
  })

  it('falls back to the status for a code nothing names, and still drops statusCode', async () => {
    const res = await http().get('/envelope/teapot').expect(418)

    expect(res.body).toEqual({ error: 'http_418', message: 'A message and nothing else.' })
  })
})
