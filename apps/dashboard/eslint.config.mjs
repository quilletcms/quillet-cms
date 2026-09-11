import config from '@quillet/eslint-config'

export default [
  ...config,
  { ignores: ['src/routeTree.gen.ts', 'src/api/schema.d.ts', 'dist/**'] },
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
          ],
        },
      ],
    },
  },
]
