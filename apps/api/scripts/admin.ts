import type { INestApplicationContext } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { parseArgs } from 'node:util'
import type { z } from 'zod'
import { AppModule } from '../src/app.module'
import { accountSchema } from '../src/auth/account-rules'
import { AuthService, SessionsNotEndedError } from '../src/auth/auth.service'
import { FieldValidationException } from '../src/common/errors/field-error'

/**
 * Everything the commands touch outside the database, so a test can play the
 * operator: the environment, whether a person is at a terminal, standard
 * input, and the two output streams.
 */
export type AdminIo = {
  env: Record<string, string | undefined>
  isTerminal: boolean
  /** Asks once, echoing nothing. Only called when `isTerminal`. */
  ask: (question: string) => Promise<string>
  /**
   * The first line of standard input without its line ending, or `null` when
   * the input ends before any byte arrives. Only called for `--password-stdin`.
   */
  readLine: () => Promise<string | null>
  out: (line: string) => void
  err: (line: string) => void
}

const USAGE = [
  'Usage: admin.js user create --email <address> --name <name> [--password-stdin]',
  '       admin.js user set-password --email <address> [--password-stdin]',
  'The password is read from standard input with --password-stdin, from QUILLET_PASSWORD, or asked for on a terminal.',
].join('\n')

const NO_PASSWORD_ARGUMENT =
  'A password is never passed as an argument. Set QUILLET_PASSWORD, pass --password-stdin, or run this on a terminal to be asked.'

const NO_PASSWORD_SOURCE =
  'Set QUILLET_PASSWORD, pass --password-stdin, or run this on a terminal to be asked for the password.'

const NO_PASSWORD_ON_STDIN = 'No password arrived on standard input.'

const PASSWORDS_DIFFER = 'The two passwords did not match.'

const LINE_BREAK = 'A password cannot contain a line break.'

/**
 * `value` without one final `\n` or `\r\n`, as `firstLine` reads standard
 * input. A Secret made with `--from-file`, or from `echo … | base64`, carries
 * that line ending into the variable, and a password stored with it is one
 * nobody can type.
 */
function withoutFinalLineEnding(value: string): string {
  if (value.endsWith('\r\n')) return value.slice(0, -2)
  if (value.endsWith('\n')) return value.slice(0, -1)
  return value
}

/** The flags each command takes. Anything else is a usage error. */
const COMMANDS = {
  create: {
    email: { type: 'string' },
    name: { type: 'string' },
    'password-stdin': { type: 'boolean' },
  },
  'set-password': { email: { type: 'string' }, 'password-stdin': { type: 'boolean' } },
} as const

type Command = keyof typeof COMMANDS

/** What the arguments asked for, once they are known to be well formed. */
type Request = {
  command: Command
  email: string
  name: string | undefined
  passwordStdin: boolean
}

/**
 * The arguments, or `null` for anything that is not exactly one of the two
 * commands with every flag it needs.
 *
 * Strict, so a mistyped flag is refused rather than ignored: an operator who
 * wrote `--nmae` should hear about it, not get an account without the name
 * they meant to give it.
 */
function parse(argv: string[]): Request | null {
  const [group, command] = argv
  if (group !== 'user' || !(command === 'create' || command === 'set-password')) return null
  try {
    const { values, positionals } = parseArgs({
      args: argv.slice(2),
      options: COMMANDS[command],
      strict: true,
      allowPositionals: true,
    })
    const {
      email,
      name,
      'password-stdin': passwordStdin,
    } = values as { email?: string; name?: string; 'password-stdin'?: boolean }
    if (positionals.length > 0 || email === undefined) return null
    if (command === 'create' && name === undefined) return null
    return { command, email, name, passwordStdin: passwordStdin === true }
  } catch {
    return null
  }
}

/** The first message a rule gives a value, or the value it accepted. */
function check<T>(
  rule: z.ZodType<T>,
  value: unknown,
): { ok: true; value: T } | { ok: false; message: string } {
  const result = rule.safeParse(value)
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, message: result.error.issues[0]?.message ?? 'That value is not accepted.' }
}

/**
 * Runs one account command and answers its exit code: 0 done, 1 refused, 2
 * not understood.
 *
 * Every 2 is decided before `boot` is called, so a command that could never
 * have worked costs no database connection and changes nothing. The password
 * comes from standard input with `--password-stdin`, from `QUILLET_PASSWORD`,
 * or from a terminal, never from the arguments: an argument sits in the
 * shell's history and in every process listing on the node, and is refused
 * even when it would have been the right password.
 */
export async function runAdmin(
  argv: string[],
  io: AdminIo,
  boot: () => Promise<INestApplicationContext>,
): Promise<0 | 1 | 2> {
  // Before parsing, so the refusal says why rather than printing the usage
  // text, which would leave the operator guessing which part was wrong. Exact
  // matches, not a prefix, so `--password-stdin` is not taken for it.
  if (argv.some((token) => token === '--password' || token.startsWith('--password='))) {
    io.err(NO_PASSWORD_ARGUMENT)
    return 2
  }
  const request = parse(argv)
  if (!request) {
    io.err(USAGE)
    return 2
  }
  // Empty counts as unset: `QUILLET_PASSWORD= node admin.js …` is a slip, and
  // an empty password would be refused by the rule a moment later anyway.
  const fromEnv = io.env.QUILLET_PASSWORD
  if (!request.passwordStdin && !fromEnv && !io.isTerminal) {
    io.err(NO_PASSWORD_SOURCE)
    return 2
  }

  // Trimmed and lowercased, as the stored address is: the command reports and
  // looks up the address the account actually has. Only a new account is held
  // to the sign-up rule's shape. An existing one may have an address that rule
  // refuses, as one a sign-in provider made can, and must still be recoverable;
  // an address nobody has is answered by the lookup.
  const address = request.email.trim().toLowerCase()
  let name: string | undefined
  if (request.command === 'create') {
    const email = check(accountSchema.shape.email, address)
    if (!email.ok) {
      io.err(email.message)
      return 1
    }
    const named = check(accountSchema.shape.name, request.name)
    if (!named.ok) {
      io.err(named.message)
      return 1
    }
    name = named.value
  }

  // Not trimmed, here, on standard input or at the prompt: the password is
  // whatever was typed, spaces and all, or the operator could never sign in
  // with it. Only a final line ending comes off, from standard input and the
  // variable alike. Standard input comes first because asking for it is
  // explicit, where the variable may only be left over in the environment.
  let password: string
  if (request.passwordStdin) {
    const line = await io.readLine()
    if (line === null) {
      io.err(NO_PASSWORD_ON_STDIN)
      return 2
    }
    password = line
  } else if (fromEnv) {
    password = withoutFinalLineEnding(fromEnv)
  } else {
    password = await io.ask('Password: ')
    if ((await io.ask('Again: ')) !== password) {
      io.err(PASSWORDS_DIFFER)
      return 1
    }
  }
  // Standard input cannot carry one, since it is read to the first, and
  // `hiddenPrompt` ends an answer at one. The variable can. The check covers
  // every source all the same, so none has to be trusted to: no sign-in form
  // would let a line break be typed.
  if (/[\r\n]/.test(password)) {
    io.err(LINE_BREAK)
    return 1
  }
  const accepted = check(accountSchema.shape.password, password)
  if (!accepted.ok) {
    io.err(accepted.message)
    return 1
  }

  const app = await boot()
  const auth = app.get(AuthService)
  if (request.command === 'create') {
    try {
      const user = await auth.register(address, password, name!)
      io.out(`Created the account ${user.email}.`)
      return 0
    } catch (err) {
      // The only field error `register` raises is the unique index refusing
      // the address. Its message is written for the sign-up form; this says
      // the same thing to someone at a shell.
      if (err instanceof FieldValidationException) {
        io.err(`An account with ${address} already exists.`)
        return 1
      }
      throw err
    }
  }

  let result: Awaited<ReturnType<AuthService['setPassword']>>
  try {
    result = await auth.setPassword(address, password)
  } catch (err) {
    // The password has changed and the old sessions still work, so this says
    // both. Running the command again sets the same password and sweeps again.
    if (err instanceof SessionsNotEndedError) {
      io.err(
        `Set the password for ${err.email}, but could not end the sessions. Run the command again.`,
      )
      return 1
    }
    throw err
  }
  if (!result) {
    io.err(`No account with ${address}.`)
    return 1
  }
  const sessions = result.sessionsEnded === 1 ? '1 session' : `${result.sessionsEnded} sessions`
  io.out(`Set the password for ${result.email} and ended ${sessions}.`)
  return 0
}

/** The part of standard input `firstLine` uses; `process.stdin`. */
export type LineInput = {
  setEncoding: (encoding: BufferEncoding) => unknown
  resume: () => unknown
  pause: () => unknown
  on: (event: 'data' | 'end', listener: (chunk: string) => void) => unknown
  removeListener: (event: 'data' | 'end', listener: (chunk: string) => void) => unknown
}

/**
 * The first line of `input` with only its final `\n` or `\r\n` removed, or
 * `null` when the input ends before any byte arrives. Input that ends without
 * a line ending answers what arrived.
 *
 * It stops reading as soon as the line is in, so a pipe that stays open, as
 * `kubectl exec -i` can leave one, does not hold the command open, and
 * anything after the first line is never read.
 */
export function firstLine(input: LineInput): Promise<string | null> {
  return new Promise((resolve) => {
    let received: string | null = null
    const finish = (line: string | null) => {
      input.removeListener('data', onData)
      input.removeListener('end', onEnd)
      input.pause()
      resolve(line)
    }
    const onData = (chunk: string) => {
      received = (received ?? '') + chunk
      const end = received.indexOf('\n')
      if (end === -1) return
      const line = received.slice(0, end)
      finish(line.endsWith('\r') ? line.slice(0, -1) : line)
    }
    const onEnd = () => finish(received)
    input.setEncoding('utf8')
    input.on('data', onData)
    input.on('end', onEnd)
    input.resume()
  })
}

/** The part of a terminal's input the prompt uses; `process.stdin` on a TTY. */
export type PromptInput = {
  setRawMode: (raw: boolean) => unknown
  setEncoding: (encoding: BufferEncoding) => unknown
  resume: () => unknown
  pause: () => unknown
  on: (event: 'data', listener: (chunk: string) => void) => unknown
  removeListener: (event: 'data', listener: (chunk: string) => void) => unknown
}

/** Where the questions go; `process.stderr`, so stdout carries only the result. */
export type PromptOutput = { write: (text: string) => unknown }

/**
 * A prompt that reads lines from the terminal without echoing them, and
 * answers each exactly as typed.
 *
 * The terminal and `exit` are parameters so the order of what it does to the
 * terminal can be tested without one.
 *
 * Raw mode also swallows Ctrl-C, which would otherwise end the process, so it
 * is handled here: the terminal is put back first, or the operator's shell
 * would be left not echoing either. Nothing has been booted while a question
 * is open, so exiting at once leaves nothing behind.
 */
export function hiddenPrompt(
  input: PromptInput,
  output: PromptOutput,
  exit: (code: number) => void,
): { ask: (question: string) => Promise<string>; close: () => void } {
  let raw = false
  /** Lines finished but not asked for yet: two answers sent in one burst. */
  const lines: string[] = []
  let typed = ''
  let afterReturn = false
  let waiting: ((line: string) => void) | null = null

  const onData = (chunk: string) => {
    for (const char of chunk) {
      // `\r\n` is one line ending, not an answer followed by an empty one.
      if (char === '\n' && afterReturn) {
        afterReturn = false
        continue
      }
      afterReturn = char === '\r'
      if (char === '\r' || char === '\n') {
        output.write('\n')
        lines.push(typed)
        typed = ''
        continue
      }
      if (char === '\u0003') {
        close()
        exit(130)
        return
      }
      if (char === '\u007f' || char === '\b') {
        typed = [...typed].slice(0, -1).join('')
        continue
      }
      typed += char
    }
    if (waiting && lines.length > 0) {
      const resolve = waiting
      waiting = null
      resolve(lines.shift()!)
    }
  }

  const close = () => {
    if (!raw) return
    raw = false
    input.removeListener('data', onData)
    input.setRawMode(false)
    input.pause()
  }

  // Echo goes off before the first question is written and stays off until
  // `close`. The other order leaves a window in which an answer sent the moment
  // the question appears — by an `expect` script, or a password manager's
  // auto-type — is echoed into the terminal, its scrollback and any recording.
  const ask = (question: string): Promise<string> => {
    if (!raw) {
      raw = true
      input.setRawMode(true)
      input.setEncoding('utf8')
      input.on('data', onData)
      input.resume()
    }
    output.write(question)
    const ready = lines.shift()
    if (ready !== undefined) return Promise.resolve(ready)
    return new Promise((resolve) => {
      waiting = resolve
    })
  }

  return { ask, close }
}

/**
 * The command as an operator runs it, inside the API's container.
 *
 * The delivery worker is switched off before anything boots: this process
 * lives for a second, and a worker in it would take the delivery lease from a
 * pod that is serving, then let it lapse. The application's own log lines are
 * buffered and never flushed, so what reaches the terminal is the one sentence
 * the command prints.
 */
async function main(): Promise<number> {
  process.env.WEBHOOK_WORKER = '0'
  const prompt = hiddenPrompt(process.stdin, process.stderr, (code) => process.exit(code))
  let app: INestApplicationContext | undefined
  try {
    return await runAdmin(
      process.argv.slice(2),
      {
        env: process.env,
        // Undefined, not false, when stdin is a pipe or `/dev/null`.
        isTerminal: process.stdin.isTTY === true,
        ask: prompt.ask,
        readLine: () => firstLine(process.stdin),
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
      },
      async () => {
        app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true })
        return app
      },
    )
  } finally {
    // Before anything else can fail, so the terminal is never left silent.
    prompt.close()
    await app?.close()
  }
}

// Only when run as the command, so importing `runAdmin` from a test does not
// dial a database of its own.
if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
      process.exit(1)
    },
  )
}
