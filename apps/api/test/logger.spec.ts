import { ConfigError } from '../src/config/config.schema'
import { JsonLogger } from '../src/common/logging/logger'
import { requestContext } from '../src/common/logging/request-id.middleware'

/** Collects what the logger writes, so nothing reaches the Jest console. */
function capture() {
  const lines: string[] = []
  return {
    lines,
    parsed: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>),
    stream: {
      write(chunk: string) {
        lines.push(chunk)
        return true
      },
    },
  }
}

describe('JsonLogger', () => {
  it('emits one parseable JSON object per line', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    logger.log('server started', 'Bootstrap')

    expect(sink.lines).toHaveLength(1)
    expect(sink.lines[0].endsWith('\n')).toBe(true)
    // Exactly one newline: a multi-line record would break log shipping.
    expect(sink.lines[0].split('\n').filter(Boolean)).toHaveLength(1)

    const line = sink.parsed()[0]
    expect(line).toMatchObject({
      level: 'info',
      message: 'server started',
      context: 'Bootstrap',
      requestId: null,
    })
    expect(Date.parse(line.time as string)).not.toBeNaN()
  })

  it('stamps every line emitted during a request with that request id', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    requestContext.run({ requestId: 'abc-123' }, () => {
      logger.log('inside')
      logger.warn('also inside')
    })
    logger.log('outside')

    expect(sink.parsed().map((l) => l.requestId)).toEqual(['abc-123', 'abc-123', null])
  })

  it('drops lines below the configured level', () => {
    const sink = capture()
    const logger = new JsonLogger({ level: 'warn', stream: sink.stream })

    logger.debug('noise')
    logger.log('still noise')
    logger.warn('kept')
    logger.error('kept too')

    expect(sink.parsed().map((l) => l.level)).toEqual(['warn', 'error'])
  })

  it('records the stack when one is passed alongside the message', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    logger.error('Unhandled exception', 'Error: boom\n    at somewhere', 'FieldErrorFilter')

    expect(sink.parsed()[0]).toMatchObject({
      level: 'error',
      message: 'Unhandled exception',
      stack: 'Error: boom\n    at somewhere',
      context: 'FieldErrorFilter',
    })
    // The stack lives in its own field rather than breaking the line in two.
    expect(sink.lines[0].split('\n').filter(Boolean)).toHaveLength(1)
  })

  it('unpacks an Error rather than flattening it to {}', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    // The shortest way to log a failure, and the one later tasks will reach for.
    logger.error(new Error('mongo refused the write'))

    const line = sink.parsed()[0]
    expect(line).toMatchObject({
      level: 'error',
      name: 'Error',
      message: 'mongo refused the write',
    })
    expect(String(line.stack)).toContain('at ')
    // The stack's newlines are escaped, so the record is still one line.
    expect(sink.lines[0].split('\n').filter(Boolean)).toHaveLength(1)
  })

  it('names a custom error class, so a ConfigError does not read as a plain Error', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    logger.error(new ConfigError('Invalid configuration:\nMONGO_URI: required'))

    expect(sink.parsed()[0]).toMatchObject({
      name: 'ConfigError',
      message: 'Invalid configuration:\nMONGO_URI: required',
    })
  })

  it('survives a cyclic message instead of failing the code that logged it', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })
    const cyclic: Record<string, unknown> = { mongo: 'up' }
    cyclic.self = cyclic

    expect(() => logger.log(cyclic)).not.toThrow()

    expect(sink.lines).toHaveLength(1)
    expect(String(sink.parsed()[0].message)).toContain('mongo')
  })

  it('emits a readable message for undefined and null', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    logger.log(undefined)
    logger.log(null)

    // Not a record with the `message` key missing altogether.
    expect(sink.parsed().map((l) => l.message)).toEqual(['undefined', 'null'])
  })

  it('serialises a non-string message rather than printing [object Object]', () => {
    const sink = capture()
    const logger = new JsonLogger({ stream: sink.stream })

    logger.log({ mongo: 'up', redis: 'down' })

    expect(sink.parsed()[0].message).toBe('{"mongo":"up","redis":"down"}')
  })

  it('logs something rather than throwing for a value util.inspect cannot render', () => {
    const lines: string[] = []
    const logger = new JsonLogger({ level: 'debug', stream: { write: (line) => lines.push(line) } })
    // Inherited from a hostile proxy rather than being one: `inspect` reads a
    // proxy's target without running its traps, so the way to defeat it is to
    // put the traps on the prototype chain every property lookup walks.
    const hostile = Object.create(
      new Proxy(
        {},
        {
          get() {
            throw new Error('no')
          },
          ownKeys() {
            throw new Error('no')
          },
          getOwnPropertyDescriptor() {
            throw new Error('no')
          },
        },
      ),
    ) as object

    expect(() => logger.log(hostile)).not.toThrow()
    expect(JSON.parse(lines[0]).message).toBe('[unloggable object]')
  })

  it('writes to stdout by default', () => {
    const written: string[] = []
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      written.push(String(chunk))
      return true
    })
    try {
      new JsonLogger().log('to stdout')
    } finally {
      spy.mockRestore()
    }

    expect(JSON.parse(written[0])).toMatchObject({ level: 'info', message: 'to stdout' })
  })
})
