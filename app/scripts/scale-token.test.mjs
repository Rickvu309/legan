import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')

function reports(css, rule) {
  const root = mkdtempSync(join(tmpdir(), 'legan-scale-token-'))
  try {
    for (const dir of ['scripts', 'src/pages/demo', ...['components', 'layout', 'overlays', 'templates', 'icons'].map(d => 'src/design-system/' + d)]) mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, 'scripts/motion-todo.txt'), '')
    cpSync(join(APP, 'src/design-system/tokens'), join(root, 'src/design-system/tokens'), { recursive: true })
    writeFileSync(join(root, 'src/pages/demo/demo.css'), css)
    let out
    try {
      out = execFileSync(process.execPath, [join(APP, 'scripts/check-harness.mjs'), '--root', root, '--rule', rule, '--json'], { encoding: 'utf8' })
    } catch (error) {
      out = error.stdout
    }
    return JSON.parse(out).findings
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const findings = (css, rule = 'css/scale-token') => reports(css, rule).map(f => f.message.split('; ')[1])

test('scale errors keep their selector lines across nested blocks and blank lines', () => {
  const css = [
    '@media screen {',
    '  .a,',
    '  .b {',
    '    font-size: 13px',
    '  }',
    '}',
    '',
    '   .c { font-weight: 500 }',
  ].join('\r\n')
  assert.deepEqual(reports(css, 'css/scale-token').map(f => f.line), [2, 8])
})

test('a corner, size or weight that has a token is named with that token', () => {
  assert.deepEqual(findings('.a { border-radius: 8px 0; font-size: 13px; font-weight: 500 }').sort(), ['use var(--r-item)', 'use var(--text-sm)', 'use var(--weight-medium)'])
})

test('a value with no token, a round shape and the token itself pass', () => {
  assert.deepEqual(findings('.a { border-radius: 50%; font-size: 1.2cqw; font-weight: 700 } .b { border-radius: 2px; font-size: var(--text-sm); padding: 8px }'), [])
})

test('a shadow color written by hand is named, also inside a mix, a fallback and a later layer', () => {
  const css = [
    '.a { box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 40%, transparent) }',
    '.b { box-shadow: 0 1px 2px rgba(0, 0, 0, .2) }',
    '.c { box-shadow: var(--shadow-control), 0 0 0 1px #0E4A2E }',
    '.d { box-shadow: var(--control-edge, 0 0 0 1px black) }',
    '.e { text-shadow: 0 1px 0 currentColor }',
    '.f { filter: drop-shadow(0 1px 2px white) }',
  ].join('\n')
  assert.deepEqual(findings(css, 'css/shadow-token'), ['currentColor', 'rgba', '#0E4A2E', 'black', 'currentColor', 'white'].map(raw => `take ${raw} from a color token or a --shadow-* token`))
})

test('a soft shadow written by hand is named, also with a token color, in a fallback and in a later layer', () => {
  const css = [
    '.a { box-shadow: 0 6px 24px color-mix(in srgb, var(--ink) 10%, transparent) }',
    '.b { box-shadow: 0 0 0 1px var(--rule), 0 1px .5em -2px var(--ink) }',
    '.c { box-shadow: var(--dock-shadow, inset 0 0 3px var(--ink)) }',
    '.d { filter: drop-shadow(0 0 calc(2px + 1px) var(--ink)) }',
  ].join('\n')
  assert.deepEqual(findings(css, 'css/shadow-token'), ['24px', '.5em', '3px', 'calc(2px + 1px)'].map(blur => `a blur of ${blur} takes the whole shadow from a --shadow-* token`))
})

test('a shadow made of tokens passes, with any width, a tint of a token, or none', () => {
  const css = [
    '.a { box-shadow: inset 0 0 0 .5px var(--key-edge-on-fill), var(--shadow-control) }',
    '.b { box-shadow: 0 0 0 .25cqw color-mix(in srgb, var(--accent), transparent 70%) !important }',
    '.c { box-shadow: var(--control-edge, 0 0 0 .5px var(--hairline)), 0 1px 0 transparent }',
    '.d { box-shadow: none; color: currentColor; filter: blur(2px) }',
    '.e { box-shadow: 0 0 0 calc(1px + .5px) var(--rule); text-shadow: none }',
  ].join('\n')
  assert.deepEqual(findings(css, 'css/shadow-token'), [])
})
