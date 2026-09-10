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
]
