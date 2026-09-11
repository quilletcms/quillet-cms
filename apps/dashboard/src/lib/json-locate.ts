/**
 * Where a field is in JSON *text*.
 *
 * A marker in the editor has to sit on a range of characters, and everything
 * else in the editor works on the parsed value — which has no positions at all.
 * `JSON.parse` throws them away, and keeping them would mean a second parser
 * that builds a tree; this walks the text instead and stops as soon as it has
 * found the one field it was asked about.
 *
 * A scanner rather than a regular expression because JSON's strings can hold
 * anything a document can hold: a `"note"` whose value is `{ "title": … }` is
 * text, not structure, and a marker that landed inside it would be pointing at
 * prose.
 */

/** A span of the text, as CodeMirror's diagnostics want it. */
export interface Range {
  from: number
  to: number
}

/**
 * The range to mark for `path`, or `null` when nothing on the way there exists.
 *
 * Three answers, in the order a reader would look for them:
 *
 * - a field that is there is marked **where it is named** — the key token,
 *   quotes and all. The message names the field, so the marker sits on the
 *   field's name: it is short whatever the value is, it does not swallow twenty
 *   lines of a nested object, and it is the only text an unknown field has that
 *   is worth pointing at.
 * - an array element has no name, so the element itself is marked.
 * - a field that is *not* there — a missing required property — is marked on
 *   the opening brace of the object it belongs in, which is the nearest place
 *   somebody can put it.
 *
 * The empty path is the body itself, marked at its first character.
 */
export function locate(text: string, path: string[]): Range | null {
  let at = skipSpace(text, 0)
  if (at >= text.length) return null

  for (let depth = 0; depth < path.length; depth += 1) {
    const segment = path[depth]
    const last = depth === path.length - 1
    const opener = text[at]

    if (opener === '{') {
      const member = findMember(text, at, segment)
      if (!member) return last ? { from: at, to: at + 1 } : null
      if (last) return { from: member.keyFrom, to: member.keyTo }
      at = member.valueAt
    } else if (opener === '[') {
      const element = findElement(text, at, segment)
      if (element === null) return last ? { from: at, to: at + 1 } : null
      if (last) return { from: element, to: endOfValue(text, element) }
      at = element
    } else {
      return null
    }
  }

  return { from: at, to: Math.min(at + 1, text.length) }
}

/** One member of an object: where its name is, and where its value starts. */
interface Member {
  keyFrom: number
  keyTo: number
  valueAt: number
}

/**
 * The member called `name` in the object that starts at `at`, or `null`.
 *
 * The name is compared as a *value* — `JSON.parse` of the key token — so
 * `"a\"b"` in the text is the field somebody knows as `a"b`, and a path is
 * never a second escaping scheme to learn.
 */
function findMember(text: string, at: number, name: string): Member | null {
  let i = skipSpace(text, at + 1)
  while (i < text.length && text[i] !== '}') {
    if (text[i] !== '"') return null
    const keyFrom = i
    const keyTo = endOfString(text, i)
    if (keyTo < 0) return null

    let key: string
    try {
      key = JSON.parse(text.slice(keyFrom, keyTo)) as string
    } catch {
      return null
    }

    i = skipSpace(text, keyTo)
    if (text[i] !== ':') return null
    const valueAt = skipSpace(text, i + 1)
    if (key === name) return { keyFrom, keyTo, valueAt }

    i = skipSpace(text, endOfValue(text, valueAt))
    if (text[i] === ',') i = skipSpace(text, i + 1)
    else break
  }
  return null
}

/** Where the element with this index starts, or `null` if the array is shorter. */
function findElement(text: string, at: number, index: string): number | null {
  const wanted = Number(index)
  if (!Number.isInteger(wanted) || wanted < 0 || !/^\d+$/.test(index)) return null

  let i = skipSpace(text, at + 1)
  for (let n = 0; i < text.length && text[i] !== ']'; n += 1) {
    if (n === wanted) return i
    i = skipSpace(text, endOfValue(text, i))
    if (text[i] === ',') i = skipSpace(text, i + 1)
    else break
  }
  return null
}

/** The index just past the value that starts at `at`. */
function endOfValue(text: string, at: number): number {
  const first = text[at]
  if (first === '"') {
    const end = endOfString(text, at)
    return end < 0 ? text.length : end
  }
  if (first === '{' || first === '[') return endOfContainer(text, at)

  // A number, `true`, `false` or `null`: everything up to whatever ends it.
  let i = at
  while (i < text.length && !',}] \t\r\n'.includes(text[i])) i += 1
  return i
}

/**
 * The index just past the object or array that starts at `at`.
 *
 * Depth counting, with strings skipped whole: braces and brackets inside a
 * string are characters in somebody's prose and close nothing.
 */
function endOfContainer(text: string, at: number): number {
  let depth = 0
  let i = at
  while (i < text.length) {
    const char = text[i]
    if (char === '"') {
      const end = endOfString(text, i)
      if (end < 0) return text.length
      i = end
      continue
    }
    if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) return i + 1
    }
    i += 1
  }
  return text.length
}

/** The index just past the string that starts at `at`, or `-1` if it never ends. */
function endOfString(text: string, at: number): number {
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1
      continue
    }
    if (text[i] === '"') return i + 1
  }
  return -1
}

/** The first index at or after `at` that is not whitespace. */
function skipSpace(text: string, at: number): number {
  let i = at
  while (
    i < text.length &&
    (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')
  ) {
    i += 1
  }
  return i
}
