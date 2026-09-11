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
  [/Expected ',' or/, 'a comma or a closing brace was expected here.'],
  [/property name/, 'a property name was expected here.'],
]

const ENDS_EARLY = 'The document ends before it is finished — a bracket or brace is still open.'

const NOT_JSON = 'this is not valid JSON.'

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
 * the end to point at; `pos` still marks the end for the gutter.
 */
export function describeJsonError(text: string): JsonError | null {
  let message: string
  try {
    JSON.parse(text)
    return null
  } catch (error) {
    message = (error as Error).message
  }

  const at = /position (\d+)/.exec(message)
  // A message with no position — `Unexpected end of JSON input`, and the
  // `Unexpected token` shapes — is placed at the end or the start: the end
  // when the engine says the document ended, the start otherwise, which is
  // where a reader has to begin looking anyway.
  const endedEarly = /Unexpected end|Unterminated/.test(message)
  const pos = at ? Number(at[1]) : endedEarly ? text.length : 0
  if (endedEarly || pos >= text.length) return { message: ENDS_EARLY, pos: text.length }

  const before = text.slice(0, pos)
  const line = (before.match(/\n/g)?.length ?? 0) + 1
  const column = pos - before.lastIndexOf('\n')
  const phrase = PHRASES.find(([pattern]) => pattern.test(message))?.[1] ?? NOT_JSON
  return { message: `Line ${line}, column ${column}: ${phrase}`, pos }
}
