import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { colorForeground, contrastRatio, MIN_TEXT_CONTRAST } from '../src/design-system/tokens/contrast.ts'
import { LABEL_COLORS, AVATAR_COLORS } from '../src/design-system/tokens/palette.ts'
import { checkContrast, checkMotionMirror, checkThemes, inspectTokens, readThemes, unusedTokens } from './token-contract.mjs'

const themes = `
:root { --scale: 8px; --edge: var(--scale); }
:root { color-scheme: light; --accent: green; }
[data-theme="dark"] { color-scheme: dark; --accent: lime; }`

test('a fallback and a commented declaration cannot define a missing token', () => {
  const { defined, used } = inspectTokens('a.css', '/* --old: 2px; */ .row { gap: var(--old, var(--edge)); }')
  assert.deepEqual(defined, [])
  assert.deepEqual(used.map(u => u.name), ['--old', '--edge'])
})

test('JS style objects and setProperty are valid local definitions', () => {
  const result = inspectTokens('part.jsx', `el.style.setProperty('--size', '1px'); <div style={{'--offset': 1}} />`)
  assert.deepEqual(result.defined, ['--size', '--offset'])
})

test('color roles must exist in both themes, while shared scales are declared once', () => {
  assert.deepEqual(checkThemes(themes), { problems: [], roleCount: 1 })
  const wrong = themes.replace('--accent: lime', '--jade: lime')
  assert.deepEqual(checkThemes(wrong).problems, ['Missing --jade in light theme', 'Missing --accent in dark theme'])
})

test('theme-specific alias cycles and undefined references fail the check', () => {
  assert.match(checkThemes(themes.replace('lime', 'var(--missing)')).problems[0], /unknown --missing in dark/)
  assert.match(checkThemes(themes.replace('lime', 'var(--accent)')).problems[0], /Circular reference in dark/)
})

test('contrast uses relative luminance and compares the unrounded ratio', () => {
  assert.equal(contrastRatio('#FFFFFF', '#000000'), 21)
  assert.equal(contrastRatio('#F0F0F0', '#f0f0f0'), 1)
  assert.equal(contrastRatio('#ffffff', 'var(--heading)'), null)
  assert.ok(contrastRatio('#767676', '#ffffff') >= MIN_TEXT_CONTRAST)
  assert.ok(contrastRatio('#777777', '#ffffff') < MIN_TEXT_CONTRAST)
})

test('a broken alias, a cycle or a low contrast color in either theme fails the pair', () => {
  const css = `
    :root { --fill: #FFFFFF; --text: var(--ink); }
    :root { color-scheme: light; --ink: #000000; }
    [data-theme=dark] { color-scheme: dark; --ink: #111111; }`
  const pairs = { '--text': ['--fill'] }
  assert.deepEqual(checkContrast(css, pairs), { count: 2, problems: [] })
  const darkFailure = value => checkContrast(css.replace('#111111', value), pairs).problems
  assert.match(darkFailure('#777777')[0], /dark --text on --fill .*below 4.5/)
  assert.match(darkFailure('var(--missing)')[0], /dark --text on --fill needs/)
  assert.match(darkFailure('var(--text)')[0], /dark --text on --fill needs/)
})

test('avatar initials and checkmarks stay legible on presets and custom grays in both themes', () => {
  const css = readFileSync(new URL('../src/design-system/tokens/tokens.css', import.meta.url), 'utf8')
  const grays = Array.from({ length: 256 }, (_, n) => '#' + n.toString(16).padStart(2, '0').repeat(3))
  assert.equal(colorForeground('var(--external-avatar)'), undefined)
  for (const tokens of Object.values(readThemes(css).roles)) {
    for (const fill of new Set([...LABEL_COLORS, ...AVATAR_COLORS, ...grays])) {
      const ink = tokens.get(colorForeground(fill).slice(4, -1))
      assert.ok(contrastRatio(fill, ink) >= MIN_TEXT_CONTRAST, ink + ' on ' + fill)
    }
  }
})

test('the JS motion mirror holds the same durations and curves as tokens.css', async () => {
  const css = readFileSync(new URL('../src/design-system/tokens/tokens.css', import.meta.url), 'utf8')
  const motion = await import('../src/design-system/foundations/motion.ts')
  assert.deepEqual(checkMotionMirror(css, motion), [])
  const tokens = ':root { --duration-shift: 220ms; --ease-list-shift: cubic-bezier(.28, .48, .04, 1); }'
  assert.deepEqual(checkMotionMirror(tokens, { DURATION: { shift: 220 }, EASE: { listShift: 'cubic-bezier(.28, .48, .04, 1)' } }), [])
  assert.deepEqual(checkMotionMirror(tokens, { DURATION: { shift: 200, drawer: 320 }, EASE: { listShift: 'cubic-bezier(.28, .5, .04, 1)' } }), [
    'motion.js has --duration-shift = 200ms, tokens.css has 220ms',
    'motion.js names --duration-drawer, which tokens.css does not define',
    'motion.js has --ease-list-shift = cubic-bezier(.28, .5, .04, 1), tokens.css has cubic-bezier(.28, .48, .04, 1)',
  ])
})

test('a token nothing uses is named, and one used by another token or by a computed name is not', () => {
  const css = ':root { --ink: #000; --mark: var(--ink); --dead: 1px; --dead-end: 2px; --space-9: 36px; }'
  assert.deepEqual(unusedTokens([css], [css, 'a { color: var(--mark); width: var(--dead-end) }'], ['--space-']), [
    '--dead is defined and never used; delete it, or use it outside the docs and stories',
  ])
})
