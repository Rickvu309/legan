import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')

function findings(files) {
  const root = mkdtempSync(join(tmpdir(), 'legan-shorten-'))
  try {
    for (const dir of ['scripts', 'src/pages/demo', ...['components', 'layout', 'overlays', 'templates', 'icons'].map(d => 'src/design-system/' + d)]) mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, 'scripts/motion-todo.txt'), '')
    cpSync(join(APP, 'src/design-system/tokens'), join(root, 'src/design-system/tokens'), { recursive: true })
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'src/pages/demo', name), text)
    let out
    try {
      out = execFileSync(process.execPath, [join(APP, 'scripts/check-harness.mjs'), '--root', root, '--rule', 'css/shorten-keeps-accents', '--json'], { encoding: 'utf8' })
    } catch (error) {
      out = error.stdout
    }
    return JSON.parse(out).findings.map(f => `${f.line} ${f.message}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a rule that ends text in an ellipsis with overflow: hidden is named', () => {
  const css = [
    '.a { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }',
    '@media (max-width: 600px) { .b { overflow-x: hidden; text-overflow: ellipsis } }',
  ].join('\n')
  assert.deepEqual(findings({ 'demo.css': css }), [
    '1 .a shortens text with overflow: hidden; use overflow: var(--shorten) with a min-width',
    '2 .b shortens text with overflow: hidden; use overflow: var(--shorten) with a min-width',
  ])
})

test('var(--shorten) needs a min-width in the same rule', () => {
  assert.deepEqual(findings({ 'demo.css': '.a { overflow: var(--shorten); text-overflow: ellipsis }\n.b { min-width: 40px; overflow: var(--shorten); text-overflow: ellipsis }' }), [
    '1 .a shortens with var(--shorten) and sets no min-width; a flex or grid item then keeps its full width, so add min-width: 0',
  ])
})

test('room above the text and a box that only hides pass', () => {
  const css = [
    '.a { min-width: 0; margin-block: -3px; padding-block: 3px; overflow: hidden; text-overflow: ellipsis }',
    '.c { overflow: hidden } .e { overflow: clip; text-overflow: ellipsis }',
    '.d { text-overflow: ellipsis }',
  ].join('\n')
  assert.deepEqual(findings({ 'demo.css': css }), [])
})

const CLAMPED = 'display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden'
const NAMED = 'clamps lines and cuts the accent of the first one; add padding-top: var(--first-line) and take it off the top margin: calc(-1 * var(--first-line))'

test('a line clamp without room above its first line is named', () => {
  const css = [
    `.a { ${CLAMPED} }`,
    `.b { ${CLAMPED}; padding-top: var(--first-line) }`,
    `.c { ${CLAMPED}; margin-top: calc(-1 * var(--first-line)) }`,
    `.d { ${CLAMPED}; margin-top: var(--first-line); padding-top: var(--first-line) }`,
    `.e { ${CLAMPED}; margin-top: calc(-1 * var(--first-line)); padding-top: var(--first-line); padding: 0 }`,
    '.f { display: -webkit-box; line-clamp: var(--lines) }',
    '@media (max-width: 600px) { .g { overflow: hidden; -webkit-line-clamp: 3 } }',
  ].join('\n')
  assert.deepEqual(findings({ 'demo.css': css }), ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name, i) => `${i + 1} .${name} ${NAMED}`))
})

test('a line clamp with that room passes, and so does a rule that only changes the number of lines', () => {
  const css = [
    `.a { ${CLAMPED}; margin-top: calc(-1 * var(--first-line)); padding-top: var(--first-line) }`,
    `.b { ${CLAMPED}; margin: calc(var(--space-1) - var(--first-line)) 0 0; padding-top: var(--first-line) }`,
    '.a.is-small { -webkit-line-clamp: 1 }',
    '.a.is-open { -webkit-line-clamp: none; overflow: hidden }',
  ].join('\n')
  assert.deepEqual(findings({ 'demo.css': css }), [])
})

test('an inline line clamp follows the same rule, a story does not', () => {
  const box = "export const Box = () => <p style={{ display: '-webkit-box', WebkitLineClamp: 2, overflow: 'hidden' }}>Name</p>\n"
  const fine = box.replace("overflow: 'hidden'", "overflow: 'hidden', marginTop: 'calc(-1 * var(--first-line))', paddingTop: 'var(--first-line)'")
  assert.deepEqual(findings({ 'Demo.tsx': box, 'Demo.stories.tsx': box, 'Fine.tsx': fine }), [
    "1 an inline style clamps lines and cuts the accent of the first one; add paddingTop: 'var(--first-line)' and marginTop: 'calc(-1 * var(--first-line))'",
  ])
})

test('an inline style follows the same rule, a story does not', () => {
  const box = "export const Box = () => <p style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>Name</p>\n"
  assert.deepEqual(findings({ 'Demo.tsx': box, 'Demo.stories.tsx': box, 'Fine.tsx': box.replace("'hidden'", "'var(--shorten)'") }), [
    "1 an inline style shortens text with overflow: hidden; use overflow: 'var(--shorten)' with a minWidth",
  ])
})
