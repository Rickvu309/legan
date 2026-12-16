import { defineConfig } from 'oxlint'

// Lints server/ and runner/ (npm run lint from server/). The app keeps its own config in app/oxlint.config.ts.
export default defineConfig({
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'node', 'promise'],
  env: { node: true, es2024: true },
  categories: { correctness: 'error', suspicious: 'warn' },
  rules: {
    'no-undef': 'off', // tsc checks names, and oxlint does not know Node's globals in .ts files
    'no-unused-vars': 'error',
    'typescript/no-floating-promises': 'off', // needs type information; `void` marks intended fire-and-forget
    'eqeqeq': 'error',
    'no-console': 'error', // log through platform log, one JSON line per event
  },
  ignorePatterns: ['**/node_modules/**'],
})
