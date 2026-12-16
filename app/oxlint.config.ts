import { defineConfig } from 'oxlint'
import { withBaseline } from 'outtrue'
import recommended from 'outtrue/configs/recommended.json' with { type: 'json' }
import baseline from './lint/outtrue-baseline.json' with { type: 'json' }

// outtrue's recommended rules check accessibility, layout and design-system use. The baseline holds the
// violations that existed when they were turned on; only new ones fail. Rewrite it with `npm run lint:baseline`.
export default defineConfig(withBaseline({
  extends: [recommended],
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
  env: { browser: true, es2024: true },
  categories: { correctness: 'error' },
  rules: {
    'no-undef': 'error',
    'react/rules-of-hooks': 'error',
    'no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],

    // Dead code, not broken code: print it, don't block on it.
    'no-unused-vars': 'warn',
    'no-useless-escape': 'warn',
    'unicorn/no-useless-spread': 'warn',
    'unicorn/no-useless-fallback-in-spread': 'warn',
    'unicorn/prefer-string-starts-ends-with': 'warn',

    // Warn only: its 13 existing hits are intentional run-once and latest-callback effects.
    'react/exhaustive-deps': 'warn',
    // React Compiler rules: Legan doesn't use the compiler, they flag its latest-ref and handler patterns, and any one adds ~0.8s.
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

    // Tailwind-only checks. Legan styles with plain CSS classes: text-wrap is set in the stylesheets,
    // and class names are joined without a cn() helper.
    'outtrue/text-wrap': 'off',
    'outtrue/no-template-classname': 'off',
    // Legan lists its parts in .storybook/partCatalog.mjs, which check:harness keeps in sync, not in an INDEX.md.
    'outtrue/index-in-sync': 'off',
  },
  overrides: [
    { files: ['scripts/**', '*.config.js', '*.config.ts', '.storybook/**'], env: { node: true } },
    // Each example is named after the part it demonstrates; PartDocs finds it by that name.
    { files: ['.storybook/examples/**'], rules: { 'outtrue/no-duplicate-primitives': 'off' } },
  ],
}, baseline))
