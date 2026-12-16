import { defineConfig } from 'oxlint'
import { withBaseline } from 'outtrue'
import recommended from 'outtrue/configs/recommended.json' with { type: 'json' }
import baseline from './lint/outtrue-baseline.json' with { type: 'json' }

export default defineConfig(withBaseline({
  extends: [recommended],
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
  env: { browser: true, es2024: true },
  categories: { correctness: 'error' },
  rules: {
    'no-undef': 'error',
    'react/rules-of-hooks': 'error',
    'no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],

    'no-unused-vars': 'warn',
    'no-useless-escape': 'warn',
    'unicorn/no-useless-spread': 'warn',
    'unicorn/no-useless-fallback-in-spread': 'warn',
    'unicorn/prefer-string-starts-ends-with': 'warn',

    'react/exhaustive-deps': 'warn',
    'react/error-boundaries': 'off',
    'react/globals': 'off',
    'react/immutability': 'off',
    'react/incompatible-library': 'off',
    'react/preserve-manual-memoization': 'off',
    'react/purity': 'off',
    'react/refs': 'off',
    'react/set-state-in-effect': 'off',
    'react/set-state-in-render': 'off',
    'react/static-components': 'off',
    'react/use-memo': 'off',
    'react/void-use-memo': 'off',

    'outtrue/text-wrap': 'off',
    'outtrue/no-template-classname': 'off',
    'outtrue/index-in-sync': 'off',
    'outtrue/no-comments': 'error',
  },
  overrides: [
    { files: ['scripts/**', 'worker/**', '*.config.js', '.storybook/**'], env: { node: true } },
    { files: ['.storybook/examples/**'], rules: { 'outtrue/no-duplicate-primitives': 'off' } },
  ],
}, baseline))
