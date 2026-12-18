import { defineConfig } from 'oxlint'

export default defineConfig({
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'node', 'promise'],
  jsPlugins: [{ name: 'outtrue', specifier: 'outtrue' }],
  env: { node: true, es2024: true },
  categories: { correctness: 'error', suspicious: 'warn' },
  rules: {
    'no-undef': 'off',
    'no-unused-vars': 'error',
    'typescript/no-floating-promises': 'off',
    'eqeqeq': 'error',
    'no-console': 'error',
  },
  overrides: [
    {
      files: ['src/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              { name: 'node:module', message: 'Import with import or a literal import() so ts-packwerk sees it, not createRequire.' },
              { name: 'module', message: 'Import with import or a literal import() so ts-packwerk sees it, not createRequire.' },
            ],
          },
        ],
      },
    },
    {
      files: ['**/runner/**'],
      rules: {
        'no-console': 'off',
        'eqeqeq': 'off',
        'unicorn/no-useless-spread': 'off',
        'unicorn/no-array-sort': 'off',
        'unicorn/consistent-function-scoping': 'off',
        'eslint/no-shadow': 'off',
        'eslint/preserve-caught-error': 'off',
      },
    },
  ],
  ignorePatterns: ['**/node_modules/**', 'runner/fixtures/**'],
})
