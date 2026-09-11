/**
 * What `JSON.parse` says, in words a person editing a document can act on.
 *
 * The engine's sentence is written for a developer reading a stack trace —
 * `Expected double-quoted property name in JSON at position 8 (line 1 column
 * 9)` — and it changes between engines and between versions of one engine. A
 * person in an editor needs three things from it: where, what was expected,
 * and nothing that starts with `SyntaxError`. So the position is read out of
 * the message (the only place V8 puts it — there is no structured field on the
 * exception), turned into a line and column by counting the text itself, and
 * the engine's phrase is mapped onto one of four sentences of our own.
 */
export interface JsonError {
  /** The whole sentence: `Line 4, column 1: a colon was expected…`. */
  message: string
  /** The offset the parse stopped at, for a marker in the text. */
  pos: number
}

/**
 * The engine's phrases, and ours.
 *
 * Order matters: V8's `Expected ':' after property name` contains the words
 * `property name`, so the colon and comma rules must be tried before the
 * property-name one. The "ends early" case is not in this table — it is a
 * position rather than a phrase (see `describeJsonError`).
 */
const PHRASES: [RegExp, string][] = [
  [/Expected ':'/, 'a colon was expected after the property name.'],
  // The array rule before the object one: both start `Expected ',' or`, and
  // inside an array the missing thing is a bracket.
  [/Expected ',' or '\]'/, 'a comma or a closing bracket was expected here.'],
  [/Expected ',' or/, 'a comma or a closing brace was expected here.'],
  [/property name/, 'a property name was expected here.'],
]

const ENDS_EARLY = 'The document ends before it is finished — a bracket or brace is still open.'

const EMPTY = 'The document is empty.'

/** With coordinates in front of it, for an unmatched phrase that has an offset. */
const NOT_JSON_HERE = 'this is not valid JSON.'

/** On its own, for a message the engine gave no offset for. */
const NOT_JSON = 'This is not valid JSON.'

/**
 * `null` when the text parses; otherwise where it stopped, and why, in plain
 * words.
 *
 * A parse that stopped at the very end of the text is one sentence whatever
 * the engine called it: V8 says `Unexpected end of JSON input` for `[1,`, but
 * `Expected property name or '}'` for `{` and `Unterminated string` for
 * `{"a": "x` — all three are a document that stopped early, and "column 2:
 * a property name was expected" is no help to somebody looking at a lone
 * brace. That sentence carries no position, because there is nothing after
 * the end to point at; `pos` still marks the end for the gutter. An empty
 * document gets the same `Unexpected end` from the engine and is its own
 * sentence: nothing in it is open.
 *
 * Coordinates only where the engine gave an offset. Its `Unexpected token`
 * shape carries none, and "line 1, column 1" for a problem on line 40 would
 * be the confident lie this module exists to remove — so that case is the
 * bare sentence, marked at the start of the text, which is where a reader
 * has to begin looking anyway.
 *
 * `error` is the exception a caller already caught for this text, so the
 * failing path is not parsed a second time; without it the text is parsed
 * here.
 */
export function describeJsonError(text: string, error?: unknown): JsonError | null {
  let message: string
  if (error === undefined) {
    try {
      JSON.parse(text)
      return null
    } catch (thrown) {
      message = (thrown as Error).message
    }
  } else {
    message = (error as Error).message
  }

  if (text.trim() === '') return { message: EMPTY, pos: 0 }

  const at = /position (\d+)/.exec(message)
  const endedEarly = /Unexpected end|Unterminated/.test(message)
  if (endedEarly) return { message: ENDS_EARLY, pos: text.length }
  if (at === null) return { message: NOT_JSON, pos: 0 }

  const pos = Number(at[1])
  if (pos >= text.length) return { message: ENDS_EARLY, pos: text.length }

  const before = text.slice(0, pos)
  const line = (before.match(/\n/g)?.length ?? 0) + 1
  const column = pos - before.lastIndexOf('\n')
  const phrase = PHRASES.find(([pattern]) => pattern.test(message))?.[1] ?? NOT_JSON_HERE
  return { message: `Line ${line}, column ${column}: ${phrase}`, pos }
}
