import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { firstLine, hiddenPrompt, runAdmin, type AdminIo } from '../scripts/admin'
import { accountSchema } from '../src/auth/account-rules'
import { AuthService } from '../src/auth/auth.service'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { SessionStore } from '../src/auth/session.store'
import { withTestApp, type TestApp } from './setup'

const PASSWORD = '  pässwörd with spaces  '

type RunOptions = {
  password?: string
  terminal?: boolean
  answers?: string[]
  /** What standard input's first line is; `null` for input that ends at once. */
  stdin?: string | null
}

describe('the account commands', () => {
  let harness: TestApp
  let auth: AuthService
  let sessions: SessionStore
  let users: Model<UserDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    auth = harness.app.get(AuthService)
    sessions = harness.app.get(SessionStore)
    users = harness.app.get<Model<UserDocument>>(getModelToken(User.name))
  })

  afterAll(async () => {
    await harness?.close()
  })

  /**
   * Runs one command against the suite's context, as an operator at a shell
   * would: the password in the environment, typed at a terminal, or sent on
   * standard input.
   */
  async function run(argv: string[], options: RunOptions = {}) {
    const out: string[] = []
    const err: string[] = []
    const answers = [...(options.answers ?? [])]
    let booted = false
    let asked = 0
    const io: AdminIo = {
      env: options.password === undefined ? {} : { QUILLET_PASSWORD: options.password },
      isTerminal: options.terminal ?? false,
      ask: () => {
        asked += 1
        return Promise.resolve(answers.shift() ?? '')
      },
      readLine: () => Promise.resolve(options.stdin ?? null),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    }
    const code = await runAdmin(argv, io, () => {
      booted = true
      return Promise.resolve(harness.app)
    })
    return { code, out, err, booted, asked }
  }

  it('creates an account that can sign in, and prints one line without the password', async () => {
    const r = await run(['user', 'create', '--email', 'Ann@Example.test', '--name', 'Ann'], {
      password: PASSWORD,
    })
    expect(r).toMatchObject({ code: 0, out: ['Created the account ann@example.test.'], err: [] })
    expect(await auth.login('ann@example.test', PASSWORD)).not.toBeNull()
    expect(await auth.login('ann@example.test', PASSWORD.trim())).toBeNull()
    expect([...r.out, ...r.err].join('\n')).not.toContain('pässwörd')
  })

  it('refuses an address that differs only by case and spaces', async () => {
    await run(['user', 'create', '--email', 'dup@example.test', '--name', 'Dup'], {
      password: PASSWORD,
    })
    const r = await run(['user', 'create', '--email', ' DUP@example.test ', '--name', 'Dup'], {
      password: PASSWORD,
    })
    expect(r).toMatchObject({ code: 1, err: ['An account with dup@example.test already exists.'] })
    expect(await users.countDocuments({ email: 'dup@example.test' })).toBe(1)
  })

  it('applies the register route’s rules', async () => {
    expect(
      (
        await run(['user', 'create', '--email', 'b@example.test', '--name', 'B'], {
          password: 'short',
        })
      ).err,
    ).toEqual(['Use at least 12 characters.'])
    expect(
      (await run(['user', 'create', '--email', 'nope', '--name', 'B'], { password: PASSWORD })).err,
    ).toEqual(['Enter a valid email address.'])
  })

  it('sets a password, ends that person’s sessions and leaves the old password dead', async () => {
    await run(['user', 'create', '--email', 'cara@example.test', '--name', 'Cara'], {
      password: PASSWORD,
    })
    const before = await auth.login('cara@example.test', PASSWORD)
    const r = await run(['user', 'set-password', '--email', 'cara@example.test'], {
      password: 'a new long password',
    })
    expect(r).toMatchObject({
      code: 0,
      out: ['Set the password for cara@example.test and ended 1 session.'],
    })
    expect(await sessions.resolve(before!.token)).toBeNull()
    expect(await auth.login('cara@example.test', PASSWORD)).toBeNull()
    expect(await auth.login('cara@example.test', 'a new long password')).not.toBeNull()
  })

  it('gives a password to an account that only used a provider sign-in', async () => {
    await users.create({ email: 'gh@example.test', name: 'Gh', github: { id: 7, login: 'gh' } })
    const r = await run(['user', 'set-password', '--email', 'gh@example.test'], {
      password: PASSWORD,
    })
    expect(r).toMatchObject({
      code: 0,
      out: ['Set the password for gh@example.test and ended 0 sessions.'],
    })
    expect(await auth.login('gh@example.test', PASSWORD)).not.toBeNull()
  })

  it('recovers an account whose address the sign-up rule would refuse', async () => {
    // A provider sign-in stores the address it was given, and nothing holds it
    // to the shape the register route asks for.
    expect(accountSchema.shape.email.safeParse('ops@localhost').success).toBe(false)
    await users.create({ email: 'ops@localhost', name: 'Ops', github: { id: 8, login: 'ops' } })
    const r = await run(['user', 'set-password', '--email', ' OPS@localhost '], {
      password: PASSWORD,
    })
    expect(r).toMatchObject({
      code: 0,
      out: ['Set the password for ops@localhost and ended 0 sessions.'],
    })
    expect(await auth.login('ops@localhost', PASSWORD)).not.toBeNull()
  })

  it('says so when the password is set but the sessions could not be ended', async () => {
    await run(['user', 'create', '--email', 'sweep@example.test', '--name', 'Sweep'], {
      password: PASSWORD,
    })
    const before = await auth.login('sweep@example.test', PASSWORD)
    const sweep = jest
      .spyOn(sessions, 'destroyAllFor')
      .mockRejectedValueOnce(new Error('Connection is closed.'))
    try {
      const r = await run(['user', 'set-password', '--email', 'sweep@example.test'], {
        password: 'a new long password',
      })
      expect(r).toMatchObject({
        code: 1,
        out: [],
        err: [
          'Set the password for sweep@example.test, but could not end the sessions. Run the command again.',
        ],
      })
    } finally {
      sweep.mockRestore()
    }
    expect(await auth.login('sweep@example.test', 'a new long password')).not.toBeNull()
    expect(await sessions.resolve(before!.token)).not.toBeNull()
  })

  it('says so when no account has the address', async () => {
    expect(
      await run(['user', 'set-password', '--email', 'ghost@example.test'], { password: PASSWORD }),
    ).toMatchObject({ code: 1, err: ['No account with ghost@example.test.'] })
  })

  it('drops one final line ending from the variable, as standard input does', async () => {
    // What a Secret made with `--from-file`, or from `echo … | base64`, holds.
    const r = await run(['user', 'create', '--email', 'nl@example.test', '--name', 'Nl'], {
      password: `${PASSWORD}\n`,
    })
    expect(r).toMatchObject({ code: 0, out: ['Created the account nl@example.test.'], err: [] })
    expect(await auth.login('nl@example.test', PASSWORD)).not.toBeNull()
    const crlf = await run(['user', 'set-password', '--email', 'nl@example.test'], {
      password: 'a new long password\r\n',
    })
    expect(crlf.code).toBe(0)
    expect(await auth.login('nl@example.test', 'a new long password')).not.toBeNull()
  })

  it.each<[string, RunOptions]>([
    ['the variable', { password: 'first line\nsecond line' }],
    ['the variable, after its final line ending', { password: 'first line here\n\n' }],
    ['the prompt', { terminal: true, answers: ['first line\rsecond', 'first line\rsecond'] }],
  ])('refuses a password with a line break in it from %s', async (_, options) => {
    const r = await run(['user', 'create', '--email', 'break@example.test', '--name', 'B'], options)
    expect(r).toMatchObject({
      code: 1,
      booted: false,
      err: ['A password cannot contain a line break.'],
    })
    expect(await users.countDocuments({ email: 'break@example.test' })).toBe(0)
  })

  it('asks twice on a terminal and stores what was typed, exactly', async () => {
    const r = await run(['user', 'create', '--email', 'tty@example.test', '--name', 'T'], {
      terminal: true,
      answers: [PASSWORD, PASSWORD],
    })
    expect(r.code).toBe(0)
    expect(await auth.login('tty@example.test', PASSWORD)).not.toBeNull()
    const differs = await run(['user', 'set-password', '--email', 'tty@example.test'], {
      terminal: true,
      answers: [PASSWORD, 'another long one'],
    })
    expect(differs).toMatchObject({ code: 1, err: ['The two passwords did not match.'] })
  })

  it('reads the password from one line of standard input, exactly as sent', async () => {
    const r = await run(
      ['user', 'create', '--email', 'stdin@example.test', '--name', 'S', '--password-stdin'],
      { stdin: '  pässwörd with spaces  ' },
    )
    expect(r).toMatchObject({ code: 0, out: ['Created the account stdin@example.test.'], err: [] })
    expect(await auth.login('stdin@example.test', '  pässwörd with spaces  ')).not.toBeNull()
    expect([...r.out, ...r.err].join('\n')).not.toContain('pässwörd')
  })

  it('lets standard input win over the variable and never asks on a terminal', async () => {
    const r = await run(
      ['user', 'set-password', '--email', 'stdin@example.test', '--password-stdin'],
      {
        stdin: 'from standard input',
        password: 'from the variable!',
        terminal: true,
        answers: ['never asked for', 'never asked for'],
      },
    )
    expect(r.code).toBe(0)
    expect(r.asked).toBe(0)
    expect(await auth.login('stdin@example.test', 'from standard input')).not.toBeNull()
    expect(await auth.login('stdin@example.test', 'from the variable!')).toBeNull()
  })

  it('exits 2 before booting when standard input ends with nothing', async () => {
    const r = await run(
      ['user', 'create', '--email', 'none@example.test', '--name', 'N', '--password-stdin'],
      { stdin: null },
    )
    expect(r).toMatchObject({
      code: 2,
      booted: false,
      err: ['No password arrived on standard input.'],
    })
    expect(await users.countDocuments({ email: 'none@example.test' })).toBe(0)
  })

  it('holds a password from standard input to the ordinary rule', async () => {
    const r = await run(
      ['user', 'create', '--email', 'short@example.test', '--name', 'N', '--password-stdin'],
      { stdin: '' },
    )
    expect(r).toMatchObject({ code: 1, err: ['Use at least 12 characters.'] })
  })

  it.each<[string, string[], RunOptions, string]>([
    [
      'no source of a password',
      ['user', 'create', '--email', 'x@example.test', '--name', 'X'],
      {},
      'Set QUILLET_PASSWORD, pass --password-stdin, or run this on a terminal to be asked for the password.',
    ],
    [
      'a password argument',
      [
        'user',
        'create',
        '--email',
        'x@example.test',
        '--name',
        'X',
        '--password',
        'on the command line',
      ],
      { password: PASSWORD },
      'A password is never passed as an argument. Set QUILLET_PASSWORD, pass --password-stdin, or run this on a terminal to be asked.',
    ],
    [
      'a password argument with =',
      [
        'user',
        'create',
        '--email',
        'x@example.test',
        '--name',
        'X',
        '--password=on the command line',
      ],
      { password: PASSWORD },
      'A password is never passed as an argument. Set QUILLET_PASSWORD, pass --password-stdin, or run this on a terminal to be asked.',
    ],
    // `--password-stdin` starts with `--password`; it is the flag that reads
    // standard input, not the refused argument.
    [
      '--password-stdin, which is not --password',
      ['user', 'create', '--email', 'x@example.test', '--name', 'X', '--password-stdin'],
      { stdin: null },
      'No password arrived on standard input.',
    ],
    [
      'a command that does not exist',
      ['user', 'delete', '--email', 'x@example.test'],
      { password: PASSWORD },
      [
        'Usage: admin.js user create --email <address> --name <name> [--password-stdin]',
        '       admin.js user set-password --email <address> [--password-stdin]',
        'The password is read from standard input with --password-stdin, from QUILLET_PASSWORD, or asked for on a terminal.',
      ].join('\n'),
    ],
  ])('says why it exits 2: %s', async (_, argv, options, message) => {
    const r = await run(argv, options)
    expect(r).toMatchObject({ code: 2, booted: false, err: [message] })
  })

  it.each<[string[], RunOptions]>([
    [['user', 'create', '--email', 'x@example.test', '--name', 'X'], {}],
    [['user', 'create', '--email', 'x@example.test', '--name', 'X'], { password: '' }],
    [
      [
        'user',
        'create',
        '--email',
        'x@example.test',
        '--name',
        'X',
        '--password',
        'on the command line',
      ],
      { password: PASSWORD },
    ],
    [['user', 'create', '--email', 'x@example.test'], { password: PASSWORD }],
    [['user', 'delete', '--email', 'x@example.test'], { password: PASSWORD }],
    [[], { password: PASSWORD }],
  ])('exits 2 before booting anything: %j', async (argv, options) => {
    const r = await run(argv, options)
    expect(r.code).toBe(2)
    expect(r.booted).toBe(false)
    expect(await users.countDocuments({ email: 'x@example.test' })).toBe(0)
    expect(r.err.join('\n')).not.toContain('on the command line')
  })
})

describe('the hidden prompt', () => {
  /**
   * A terminal that records, in one list, what was done to it and what was
   * written to it, so a test can say what happened before what.
   */
  function terminal() {
    const log: string[] = []
    let listener: ((chunk: string) => void) | null = null
    const input = {
      setRawMode: (raw: boolean) => log.push(`raw ${raw}`),
      setEncoding: () => undefined,
      resume: () => undefined,
      pause: () => undefined,
      on: (_: 'data', fn: (chunk: string) => void) => (listener = fn),
      removeListener: () => (listener = null),
    }
    const output = { write: (text: string) => log.push(`write ${JSON.stringify(text)}`) }
    const type = (chunk: string) => listener?.(chunk)
    return { input, output, log, type }
  }

  it('turns echo off before asking, and keeps it off until it is closed', async () => {
    const t = terminal()
    const prompt = hiddenPrompt(t.input, t.output, () => undefined)
    const first = prompt.ask('Password: ')
    t.type(`${PASSWORD}\r`)
    expect(await first).toBe(PASSWORD)
    const second = prompt.ask('Again: ')
    t.type(`${PASSWORD}\r`)
    expect(await second).toBe(PASSWORD)
    prompt.close()
    expect(t.log).toEqual([
      'raw true',
      'write "Password: "',
      'write "\\n"',
      'write "Again: "',
      'write "\\n"',
      'raw false',
    ])
  })

  it('answers both questions from one burst, exactly as typed', async () => {
    const t = terminal()
    const prompt = hiddenPrompt(t.input, t.output, () => undefined)
    const first = prompt.ask('Password: ')
    t.type(`${PASSWORD}\r\n another one \r`)
    expect(await first).toBe(PASSWORD)
    expect(await prompt.ask('Again: ')).toBe(' another one ')
    prompt.close()
  })

  it('puts the terminal back before Ctrl-C exits 130', () => {
    const t = terminal()
    const prompt = hiddenPrompt(t.input, t.output, (code) => t.log.push(`exit ${code}`))
    void prompt.ask('Password: ')
    t.type('half\u0003')
    expect(t.log.slice(-2)).toEqual(['raw false', 'exit 130'])
  })
})

describe('the first line of standard input', () => {
  /**
   * A stream that, once resumed, sends `chunks` one by one and then ends,
   * stopping early if it is paused, and records whether it was.
   */
  function stream(chunks: string[]) {
    const listeners: { data?: (chunk: string) => void; end?: () => void } = {}
    let paused = false
    const input = {
      setEncoding: () => undefined,
      on: (event: 'data' | 'end', fn: (chunk: string) => void) => (listeners[event] = fn),
      removeListener: (event: 'data' | 'end') => delete listeners[event],
      resume: () => {
        for (const chunk of chunks) if (!paused) listeners.data?.(chunk)
        if (!paused) listeners.end?.()
      },
      pause: () => (paused = true),
    }
    return { input, paused: () => paused, listening: () => Object.keys(listeners) }
  }

  it('answers the first line without its line ending, and stops reading', async () => {
    const s = stream(['secret line\r\nsecond line\n'])
    expect(await firstLine(s.input)).toBe('secret line')
    expect(s.paused()).toBe(true)
    expect(s.listening()).toEqual([])
  })

  it('finds a line ending split across two chunks', async () => {
    expect(await firstLine(stream(['secret line\r', '\nsecond line\n']).input)).toBe('secret line')
  })

  it('answers null for input that ends at once', async () => {
    expect(await firstLine(stream([]).input)).toBeNull()
  })

  it('keeps leading and trailing spaces', async () => {
    expect(await firstLine(stream(['  spaced  \n']).input)).toBe('  spaced  ')
  })
})
