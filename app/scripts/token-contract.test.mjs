import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { colorForeground, contrastRatio, MIN_TEXT_CONTRAST } from '../src/design-system/tokens/contrast.ts'
import { LABEL_COLORS, AVATAR_COLORS } from '../src/design-system/tokens/palette.ts'
import { checkContrast, checkMotionMirror, checkThemes, inspectTokens, laidOver, readThemes, unusedTokens } from './token-contract.mjs'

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

test('small grey words in Factory are read on an open row, picked or not, in the light theme', () => {
  const read = path => readFileSync(new URL('../src/design-system/' + path, import.meta.url), 'utf8')
  const { roles, shared } = readThemes(laidOver(read('tokens/tokens.css'), read('tokens/factory.css')))
  const tokens = new Map([...shared, ...roles.light])
  const colorOf = name => {
    const value = tokens.get(name)
    const alias = value.match(/^var\((--[\w-]+)\)$/)
    return alias ? colorOf(alias[1]) : value
  }
  const channels = hex => hex.slice(1).match(/../g).map(part => parseInt(part, 16))
  const over = (front, back, share) => '#' + front.map((c, i) => Math.round(c * share + channels(back)[i] * (1 - share)).toString(16).padStart(2, '0')).join('')
  const rows = read('layout/RecordTable/RecordTable.css').split('\n')
  const tintOf = selector => rows.find(line => line.startsWith(selector + ' {')).match(/--rt-tint: (.+?); }/)[1]
  const [, open] = tintOf('.rt-row[data-open]').match(/^var\((--[\w-]+)\)$/)
  const [, red, green, blue, alpha] = colorOf(open).match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/)
  const [, picked, ink, share] = tintOf('.rt-row[data-open][data-selected]').match(/^color-mix\(in srgb, var\((--[\w-]+)\), var\((--[\w-]+)\) (\d+)%\)$/)
  const grounds = {
    'an open row': over([red, green, blue], colorOf('--panel'), Number(alpha)),
    'an open and picked row': over(channels(colorOf(ink)), colorOf(picked), share / 100),
  }
  const faint = Object.entries(grounds).map(([name, ground]) => [name, contrastRatio(colorOf('--caption'), ground)]).filter(([, ratio]) => ratio < MIN_TEXT_CONTRAST)
  assert.deepEqual(faint.map(([name, ratio]) => `--caption on ${name} has ${ratio.toFixed(2)}:1`), [])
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

test('line numbers, carets, step marks, hints and waiting button edges are read in both themes, faded or not', () => {
  const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
  const { roles, shared } = readThemes(read('design-system/tokens/tokens.css'))
  const paper = readThemes(read('design-system/tokens/paper.css')).shared
  const channels = hex => hex.slice(1).match(/../g).map(part => parseInt(part, 16))
  const over = (front, back, share) => '#' + channels(front).map((c, i) => Math.round(c * share + channels(back)[i] * (1 - share)).toString(16).padStart(2, '0')).join('')
  const marks = [
    ['pages/issue/issue.css', '.ni-title.error::placeholder', ['--panel', '--raised'], 4.5],
    ['pages/issue/issue.css', '.ev-delivery.is-not_sent', ['--panel', '--raised'], 4.5],
    ['pages/issue/issue.css', '.ev-delivery.is-part, .ev-delivery.is-unknown', ['--panel', '--raised'], 4.5],
    ['pages/org/org.css', '.operr', ['--panel', '--raised'], 4.5],
    ['design-system/components/data-display/CodeBlock/CodeBlock.css', '.cblock-num', ['--panel', '--raised'], 4.5],
    ['pages/workspace/home/HomePage.css', '.home-caret', ['--panel', '--raised'], 3],
    ['design-system/layout/WorkSession/WorkSession.css', '.wsess-caret-btn', ['--shell', '--panel'], 3],
    ['design-system/layout/WorkSession/WorkSession.css', '.wsess-done', ['--shell', '--panel'], 3],
    ['pages/settings/computer.css', '.pc-agent-state.missing, .pc-agent-state.sandbox', ['--panel', '--raised'], 4.5],
    ['pages/workspace/documents/SlideView.css', '.dk-slide textarea::placeholder, .dk-slide input::placeholder', ['--paper'], 4.5],
  ]
  const faint = []
  for (const [theme, values] of Object.entries(roles)) {
    const tokens = new Map([...shared, ...paper, ...values])
    const colorOf = value => {
      const mixed = value.match(/^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/)
      if (mixed) return over(colorOf(mixed[1]), colorOf(mixed[3]), mixed[2] / 100)
      const [, name, fallback] = value.match(/^var\((--[\w-]+)(?:, (.+))?\)$/) ?? []
      return name ? colorOf(tokens.get(name) ?? fallback) : value
    }
    const tint = read('design-system/components/feedback/Callout/Callout.css').match(/\.callout\.tone-pending { background: color-mix\(in srgb, var\(--pending\) (\d+)%, transparent\)/)[1]
    const edge = read('pages/assist/session.css').match(/\.ses-waiting \.ses-callout-actions \.btn { border-color: ([^;]+);/)?.[1]
    for (const surface of ['--panel', '--raised', '--shell']) {
      const card = over(colorOf('var(--pending)'), colorOf(tokens.get(surface)), Number(tint) / 100)
      const ratio = contrastRatio(colorOf(edge ?? 'var(--raised)'), card)
      if (ratio < 3) faint.push(`${theme} waiting button edge on ${surface} has ${ratio.toFixed(2)}:1, below 3:1`)
    }
    for (const [file, selector, surfaces, least] of marks) {
      const css = read(file)
      for (const [, name, value] of css.matchAll(/(--wsess-[\w-]+): ([^;]+);/g)) tokens.set(name, value)
      const rule = css.split('\n').find(line => line.startsWith(selector + ' {'))
      const color = colorOf(rule.match(/[{;] ?color: ([^;]+);/)[1])
      const opacity = Number(rule.match(/[{;] ?opacity: ([\d.]+)/)?.[1] ?? 1)
      for (const surface of surfaces) {
        const back = colorOf(tokens.get(surface))
        const ratio = contrastRatio(over(color, back, opacity), back)
        if (ratio < least) faint.push(`${theme} ${selector} on ${surface} has ${ratio.toFixed(2)}:1, below ${least}:1`)
      }
    }
  }
  assert.deepEqual(faint, [])
})

test('Factory review reasons wrap inside the card', () => {
  const review = readFileSync(new URL('../src/pages/factory/review/review.css', import.meta.url), 'utf8')
  const reason = review.match(/\.fac-rv-extra\.is-card (?:p > )?span \{([^}]+)\}/)[1]
  assert.match(reason, /overflow-wrap: anywhere;/)
  assert.doesNotMatch(reason, /nowrap|ellipsis|(?:^|\s)height:/)
})

test('Factory phase names keep a full button target for mouse and touch', () => {
  const settings = readFileSync(new URL('../src/pages/factory/settings/settings.css', import.meta.url), 'utf8')
  assert.match(settings, /\.btn\.fac-set-name \{[^}]*min-width: var\(--control-md\)/)
  assert.match(settings, /@media \(pointer: coarse\) \{[^@]*\.btn\.fac-set-name \{[^}]*min-width: var\(--control-touch\)/)
})

test('Factory test cases, runs and results share the record title typography', () => {
  const read = path => readFileSync(new URL('../src/pages/factory/' + path, import.meta.url), 'utf8')
  const titleField = read('kit/RecordPage.tsx').match(/<Textarea [^>]+aria-label=\{label\}/)[0]
  const missing = ['CaseRecord', 'RunPage', 'ResultRecord'].filter(name => {
    const [, tag, classes] = read('tests/' + name + '.tsx').match(/<(Title|h1) className="([^"]*\btst-title\b[^"]*)"/)
    return !classes.split(' ').includes('type-title') && !(tag === 'Title' && titleField.includes('type-title'))
  })
  assert.deepEqual(missing, [])
  const layout = read('tests/tests.css').match(/\.tst-title \{([^}]+)\}/)[1]
  assert.doesNotMatch(layout, /font(?:-[\w-]+)?:|letter-spacing:/)
})

test('Factory keyboard outlines reach 3:1 on cards, rows, chips and filled controls in both themes', () => {
  const read = path => readFileSync(new URL('../src/design-system/' + path, import.meta.url), 'utf8')
  const hover = read('components/data-display/Chip/Chip.css').match(/button\.chip\[aria-pressed=true\]:hover \{ background: ([^;]+);/)[1]
  const css = laidOver(read('tokens/tokens.css'), read('tokens/factory.css') + ` :root { --pressed-hover: ${hover}; }`)
  const base = read('foundations/base.css')
  const outline = selector => base.split('\n').find(line => line.includes(selector) && line.includes(':focus-visible { --focus-outline:'))?.match(/--focus-outline: 2px solid var\((--[\w-]+)\)/)?.[1] ?? '--focus-ring'
  const pairs = [
    ['--focus-ring', ['--panel', '--raised', '--group-surface', '--shell', '--accent-tint', '--pressed', '--hover-raised', '--pressed-hover']],
    [outline('.btn.primary'), ['--accent', '--accent-hover']],
    [outline('.btn.danger'), ['--destructive', '--destructive-hover']],
  ]
  const problems = pairs.flatMap(([ring, surfaces]) => checkContrast(css, { [ring]: surfaces }, 3).problems)
  assert.deepEqual(problems, [])
})

test('Factory keeps a two-pixel ring inside rows and outside bare links', () => {
  const read = path => readFileSync(new URL('../src/design-system/' + path, import.meta.url), 'utf8')
  const { shared } = readThemes(read('tokens/factory.css'))
  assert.equal(shared.get('--focus-outline'), '2px solid var(--focus-ring)')
  assert.equal(shared.get('--focus-offset'), '-2px')
  const base = read('foundations/base.css')
  const link = base.split('\n').find(line => line.includes('a[href]') && line.includes('--focus-offset'))
  assert.ok(parseFloat(readThemes(link).shared.get('--focus-offset')) > 0)
})
