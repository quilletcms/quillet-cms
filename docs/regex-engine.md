# The `pattern` gate, and what would replace it

Status: the heuristic described below ships today. Moving to RE2 is a decision
that has not been taken; this records what it would cost and what it would
break, so it can be taken with the facts rather than re-derived.

## What ships today

A JSON Schema stored by Quillet may carry `pattern`, and that pattern is
compiled and run by Ajv inside the API process, against content an editor is
saving. Node cannot time a regular expression out. A pattern that backtracks
exponentially therefore does not slow one request down — it takes the shared
event loop away from **every project served by that process**, for as long as it
runs, which for `^(a+)+$` against thirty characters is longer than anyone will
wait.

Three checks stand in front of that, in `apps/api/src/schemas/meta-validation.ts`:

1. a length bound (`MAX_PATTERN_LENGTH`),
2. a compile check under the `u` flag, the flag Ajv's `unicodeRegExp` uses,
3. `mayBacktrack`, which reads the pattern as a structure and refuses two
   shapes: a backreference anywhere, and a group under a repetition whose body
   can match the same text in more than one way.

The third is a heuristic, and heuristics are a **denylist**: they refuse the
shapes somebody thought of. The 2026-09-15 review found one that had not been —
`^(aa*)+$` passed, because the check asked only whether a repeated body began
with a fixed character and not whether the rest of that body could consume the
same character. It now asks both (`leadingAtom` and `reachesInto`), and the
regressions are in `apps/api/test/meta-validation.spec.ts`.

Confirmed on Node 26.8.2, against `'a'.repeat(26) + '!'`, each in its own
process killed at three seconds:

| Pattern | Before the fix | Matching |
| --- | --- | --- |
| `^(a+)+$` | refused | killed at 3s |
| `^(aa*)+$` | **accepted** | killed at 3s |
| `^([a-z][a-z]*)+$` | **accepted** | killed at 3s |
| `^(\d\d*)+$` | **accepted** | killed at 3s |

The hole is closed. The *class* of hole is not: the next shape nobody thought of
is refused by nothing.

## What RE2 would change

Ajv documents the real fix. `new Ajv({ code: { regExp: RE2 } })` makes Ajv
generate code that builds every `pattern` with a linear-time engine, so no
pattern can backtrack at all and the gate stops being a security boundary —
it becomes a courtesy that tells an author early what RE2 will not accept.

Verified locally on Node 26.8.2, macOS arm64: `re2@1.26.1` installs and loads
from a prebuilt binary.

**What it would break, and this is the part that decides it.** RE2 has no
backtracking, so it cannot express the constructs that need it:

```
new RE2('^(?=.*a)b')  →  invalid perl operator: (?=
```

- **Lookahead and lookbehind stop being allowed.** `mayBacktrack` permits them
  today (`GROUP_PREFIX` names `?=`, `?!`, `?<=`, `?<!`), and they are what a
  schema author reaches for to say "at least one digit and one capital". Any
  stored schema using one would stop compiling. There is no data on how many do;
  finding out means a migration script over every project's schemas, and that
  survey is the first task, not the last.
- **Backreferences stop being allowed**, which changes nothing: `mayBacktrack`
  already refuses them, for exactly this reason.
- **`^(a+)+$` becomes *accepted***, along with every other shape the gate
  currently refuses, because under RE2 none of them is dangerous. The
  `REFUSED` table in `meta-validation.spec.ts` would be rewritten to assert the
  opposite of what it asserts now — which is the correct outcome, and worth
  saying out loud before someone reads the diff as a regression.

**What it would cost.** `re2` is a native module. The runtime image is
`node:26-alpine`, so musl: the `deps` stage already installs `python3 make g++`
as a fallback, but RE2 is a large C++ library and a source build is minutes of
image build time, not seconds. Whether a musl prebuild is published for the
pinned version is the thing to check first — if there is not one, this is a
standing cost on every image build.

## Recommended order, if it is taken up

1. Survey stored schemas for lookaround in `pattern`. That number decides
   whether this is a config change or a migration.
2. Check for a linux/musl prebuild of the pinned `re2`; measure the image build
   if there is not one.
3. Wire `code: { regExp: RE2 }` into `createAjv`, and make the gate refuse what
   RE2 will not compile instead of guessing at shapes.
4. Rewrite the `REFUSED`/`ACCEPTED` tables to the new contract.
5. Keep the length bound. It is unrelated to backtracking — it bounds how much
   work a *linear* match can be asked to do, and RE2 does not make an
   unbounded pattern free.

Until then the heuristic is what stands between a schema author and the shared
event loop, and it should be read as what it is: a denylist that is one
unimagined shape away from being wrong again.

Reference: [Ajv security](https://github.com/ajv-validator/ajv/blob/master/docs/security.md).
