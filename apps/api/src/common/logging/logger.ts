import type { LoggerService } from '@nestjs/common'
import { inspect } from 'node:util'
import { requestContext } from './request-id.middleware'

export type JsonLogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Ascending severity: a line is written only at or above the configured level. */
const SEVERITY: Record<JsonLogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

/**
 * Contexts Nest logs from while wiring itself up. Every line they produce is a
 * statement about the framework rather than about this API — a module
 * initialised, a controller found, a route mapped — and there are about a
 * hundred of them on a cold start. They are written at `debug`, so `LOG_LEVEL=
 * debug` still prints the whole route table when someone is working out why a
 * request went somewhere unexpected, and an ordinary start says one line
 * instead.
 */
const FRAMEWORK_CONTEXTS = new Set([
  'InstanceLoader',
  'NestApplication',
  'NestFactory',
  'RouterExplorer',
  'RoutesResolver',
])

/** Just enough of a writable stream to take a line; `process.stdout` satisfies it. */
export type LogSink = { write(chunk: string): unknown }

export type JsonLoggerOptions = {
  /** Anything below this is dropped. Comes from `LOG_LEVEL`. */
  level?: JsonLogLevel
  /** Overridable so tests can capture lines instead of printing them. */
  stream?: LogSink
}

/**
 * Nest's default logger prints colourised prose, which is unsearchable once it
 * reaches a log aggregator. This writes one JSON object per line to stdout
 * instead, each stamped with the id of the request that produced it (spec
 * §12.3), and lets the container runtime do the shipping.
 */
export class JsonLogger implements LoggerService {
  private readonly threshold: number
  private readonly stream: LogSink

  constructor({ level = 'info', stream = process.stdout }: JsonLoggerOptions = {}) {
    this.threshold = SEVERITY[level]
    this.stream = stream
  }

  log(message: unknown, ...params: unknown[]) {
    // Only the framework's own wiring is demoted; a `log()` from this codebase
    // means what it says.
    this.write(FRAMEWORK_CONTEXTS.has(contextOf(params) ?? '') ? 'debug' : 'info', message, params)
  }

  warn(message: unknown, ...params: unknown[]) {
    this.write('warn', message, params)
  }

  error(message: unknown, ...params: unknown[]) {
    this.write('error', message, params)
  }

  debug(message: unknown, ...params: unknown[]) {
    this.write('debug', message, params)
  }

  verbose(message: unknown, ...params: unknown[]) {
    this.write('debug', message, params)
  }

  fatal(message: unknown, ...params: unknown[]) {
    this.write('error', message, params)
  }

  private write(level: JsonLogLevel, message: unknown, params: unknown[]) {
    if (SEVERITY[level] < this.threshold) return

    // Nest calls `error(message, stack, context)` and everything else
    // `log(message, context)`, so the context is the last string either way and
    // a stack is only present when there is more than one trailing argument.
    const strings = params.filter((p): p is string => typeof p === 'string')
    const context = contextOf(params)
    const described = describe(message)
    // An Error carries its own stack, which points at where it was thrown
    // rather than where it was logged, so it wins over a passed-in one.
    const stack = described.stack ?? (strings.length > 1 ? strings[0] : undefined)

    this.stream.write(
      JSON.stringify({
        level,
        time: new Date().toISOString(),
        requestId: requestContext.getStore()?.requestId ?? null,
        context,
        ...(described.name === undefined ? {} : { name: described.name }),
        message: described.message,
        // Multi-line, but `JSON.stringify` escapes the newlines, so the record
        // still occupies exactly one line.
        ...(stack === undefined ? {} : { stack }),
      }) + '\n',
    )
  }
}

/**
 * The context a line was logged from, which Nest passes as the last string
 * argument of every call — `error(message, stack, context)` and
 * `log(message, context)` alike.
 */
function contextOf(params: unknown[]): string | null {
  const strings = params.filter((p): p is string => typeof p === 'string')
  return strings.length > 0 ? strings[strings.length - 1]! : null
}

type Described = { message: string; name?: string; stack?: string }

/**
 * Renders whatever was handed to the logger as a line's worth of fields.
 *
 * Total, and it has to be: a logger that throws turns a diagnostic into a
 * second, worse failure — and through the exception filter, into a 500 for
 * whoever was already having a bad request. `JSON.stringify` throws on a cycle
 * and answers `undefined` for `undefined`, functions and symbols; `inspect`
 * handles all four and renders a cycle as `[Circular *1]`, but it is not itself
 * total — a property lookup that reaches a throwing proxy trap defeats it — so
 * the last resort below says only what `typeof` can say.
 */
function describe(message: unknown): Described {
  // `JSON.stringify(new Error('boom'))` is `{}`, because `message`, `name` and
  // `stack` are all non-enumerable. Logging a caught error is the most common
  // thing anyone does with a logger, so it gets unpacked by hand.
  if (message instanceof Error) {
    return {
      message: message.message || message.name,
      name: message.name,
      stack: message.stack,
    }
  }
  if (typeof message === 'string') return { message }
  try {
    return { message: JSON.stringify(message) ?? inspect(message) }
  } catch {
    try {
      return { message: inspect(message, { breakLength: Infinity }) }
    } catch {
      return { message: `[unloggable ${typeof message}]` }
    }
  }
}
