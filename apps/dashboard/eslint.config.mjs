import globals from 'globals'
import config from '@quillet/eslint-config'

export default [
  ...config,
  { ignores: ['src/routeTree.gen.ts', 'src/api/schema.d.ts', 'dist/**'] },
  {
    // `scripts/icons.mjs` is a Node program, not part of the bundle: it reads
    // `Buffer` and writes to `process.stdout`. The shared config hands Node's
    // globals to `.ts` and to CommonJS `.js`, and flat config has no way to
    // say "ES modules, but Node" without naming the extension.
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // A file route exports its `Route` object rather than the component, and a
    // shadcn primitive exports its cva variants beside one. Both are the
    // conventions of the libraries we chose, not fast-refresh mistakes.
    files: ['src/routes/**/*.tsx', 'src/components/ui/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // The two modules that import the JSON Schema validator are fetched on
    // demand, through `useLazyModule` — the docblock on `schema-validate.ts`
    // says why. A static import anywhere under `src/` would put the library
    // back into a route's chunk without anything else changing, so it is a lint
    // error rather than a note. Tests import them however they like.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/schema-validate', '**/meta-schema'],
              message:
                'Loaded on demand: use `useLazyModule(() => import(…))`, or the light helpers in `json-schema-problems.ts` and `schema-refs.ts`.',
            },
            {
              // The two editing surfaces, for the reason the group below gives
              // about the libraries inside them: a static import of either
              // would put TipTap or CodeMirror back into a route's chunk
              // without anything else changing. `richtext-field.tsx` and
              // `code-field.tsx` reach them through `React.lazy`.
              group: ['**/tiptap-surface', '**/code-surface'],
              message:
                'Loaded on demand: reach it through the `lazy()` in `richtext-field.tsx` or `code-field.tsx`.',
            },
            {
              // TipTap carries ProseMirror and each CodeMirror language carries
              // its own Lezer grammar. A component with one rich text field must
              // not put either into the documents route's chunk, so they are
              // reached through `React.lazy` or `useLazyModule` and a static
              // import anywhere under `src/` is an error rather than a note.
              //
              // Every language grammar, with two exempted rather than two
              // listed, so a language added later is covered by default.
              // `lang-json` and `lang-markdown` are exempt because their only
              // importers — `json-editor.tsx` and `markdown-editor.tsx` — *are*
              // the boundary: `document-body.tsx` reaches both through
              // `React.lazy`, so each grammar is already in a chunk of its own
              // and banning the import would ban the thing the guard exists to
              // produce.
              group: [
                '@tiptap/*',
                '@codemirror/lang-*',
                '!@codemirror/lang-json',
                '!@codemirror/lang-markdown',
              ],
              message:
                'Loaded on demand behind the editor boundary: import it inside a `lazy()` or `useLazyModule(() => import(…))` callback.',
            },
            {
              // `@codemirror/merge` is the same bargain as the grammars above,
              // and a heavier one: it carries its own diff algorithm and a
              // second `EditorView` per pane. `body-diff.tsx` is the only
              // module allowed to import it — the version viewer and the
              // promote row both reach it through `React.lazy` — so it stays
              // in a chunk of its own instead of joining the documents route's.
              group: ['@codemirror/merge'],
              message:
                'Loaded on demand: reach it through the `lazy()` around `body-diff.tsx`, which is the one module allowed to import it.',
            },
          ],
        },
      ],
    },
  },
  {
    // The files the rule above exists to create.
    //
    // A guard that says "reach TipTap through `React.lazy`" has to allow the
    // modules on the other side of that `lazy()` to import it: the rich text
    // boundary is `tiptap-surface.tsx`, and the Markdown one is
    // `markdown-visual.tsx` plus the round-trip library it is built on —
    // `src/lib/markdown/` derives its ProseMirror schema from the same
    // extension list the editor mounts, so the two can never describe
    // different documents. `markdown-toolbar.tsx`, `link-dialog.tsx`,
    // `image-attributes-popover.tsx`, `insert-picture.ts` and
    // `use-image-paste.ts` are on the same side of the boundary: each takes an
    // `Editor` or a ProseMirror view, and none is reachable except from a
    // surface that was itself fetched on demand.
    // `document-body.tsx` reaches all of it through one `lazy()`, so it is
    // already a chunk of its own. Every other module under
    // `src/` is still an error. The same arrangement the two CodeMirror
    // grammars are in, spelled here by file because a package exemption would
    // exempt every importer.
    files: [
      'src/components/schema-form/tiptap-surface.tsx',
      'src/components/editor/markdown-visual.tsx',
      'src/components/editor/markdown-io.ts',
      'src/components/editor/markdown-toolbar.tsx',
      'src/components/editor/link-dialog.tsx',
      'src/components/editor/image-attributes-popover.tsx',
      'src/components/editor/insert-picture.ts',
      'src/components/editor/use-image-paste.ts',
      'src/lib/markdown/**/*.ts',
    ],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // The other side of the `@codemirror/merge` boundary, by itself: this file
    // is what the `lazy()` in `version-viewer.tsx` and `compare-row.tsx`
    // fetches, so it is the one module that may import the library. A package
    // exemption would exempt every importer and there would be no boundary
    // left to keep.
    //
    // The rule is re-stated minus that one group rather than turned off, which
    // is the difference between an exemption and a hole: this file still may
    // not import TipTap, a language grammar, the two editing surfaces or the
    // JSON Schema validator, and a future edit that reached for one of them
    // would still be told so.
    files: ['src/components/versions/body-diff.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/schema-validate', '**/meta-schema'],
              message:
                'Loaded on demand: use `useLazyModule(() => import(…))`, or the light helpers in `json-schema-problems.ts` and `schema-refs.ts`.',
            },
            {
              group: ['**/tiptap-surface', '**/code-surface'],
              message:
                'Loaded on demand: reach it through the `lazy()` in `richtext-field.tsx` or `code-field.tsx`.',
            },
            {
              // `lang-json` and `lang-markdown` are exempt for everybody, as
              // above; this file mounts both and nothing else.
              group: [
                '@tiptap/*',
                '@codemirror/lang-*',
                '!@codemirror/lang-json',
                '!@codemirror/lang-markdown',
              ],
              message:
                'Loaded on demand behind the editor boundary: import it inside a `lazy()` or `useLazyModule(() => import(…))` callback.',
            },
          ],
        },
      ],
    },
  },
]
