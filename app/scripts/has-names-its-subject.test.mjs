import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')
const RULE = 'css/has-names-its-subject'

function run(root) {
  let out
  try {
    out = execFileSync(process.execPath, [join(APP, 'scripts/check-harness.mjs'), '--root', root, '--rule', RULE, '--json'], { encoding: 'utf8' })
  } catch (error) {
    out = error.stdout
  }
  return JSON.parse(out).findings.map(f => `${f.line} ${f.message}`)
}

function findings(css) {
  const root = mkdtempSync(join(tmpdir(), 'legan-has-'))
  try {
    for (const dir of ['scripts', 'src/pages/demo', ...['components', 'layout', 'overlays', 'templates', 'icons'].map(d => 'src/design-system/' + d)]) mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, 'scripts/motion-todo.txt'), '')
    cpSync(join(APP, 'src/design-system/tokens'), join(root, 'src/design-system/tokens'), { recursive: true })
    writeFileSync(join(root, 'src/pages/demo/demo.css'), css.join('\n'))
    return run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a bare tag, * or :not() after :has() is named', () => {
  assert.deepEqual(findings([
    '.row:has(a.title) button { z-index: 1 }',
    '.tools:has(> .pick.is-compact) > :not(.pick, .tools) { min-width: 0 }',
    '.list:has(.open) * { color: red }',
    '.a, .table:not(:has(> tfoot)) tbody tr:last-child td { border: 0 }',
    ':is(.t > thead, .t:not(:has(> thead)) > tbody) > tr:first-child > :first-child { border-radius: 0 }',
    '.home tr:is(:hover, :has([aria-expanded=true])) td { color: red }',
    '.card:has(.x) + :is(.y, p) { color: red }',
    '.card:has(.x) ~ li::before { color: red }',
  ]), [
    '1 .row:has(a.title) button restyles every button under its :has() at each change; give "button" a class, an id or an attribute',
    '2 .tools:has(> .pick.is-compact) > :not(.pick, .tools) restyles every element under its :has() at each change; give ":not(.pick, .tools)" a class, an id or an attribute',
    '3 .list:has(.open) * restyles every element under its :has() at each change; give "*" a class, an id or an attribute',
    '4 .table:not(:has(> tfoot)) tbody tr:last-child td restyles every tbody under its :has() at each change; give "tbody" a class, an id or an attribute',
    '5 :is(.t > thead, .t:not(:has(> thead)) > tbody) > tr:first-child > :first-child restyles every tr under its :has() at each change; give "tr:first-child" a class, an id or an attribute',
    '6 .home tr:is(:hover, :has([aria-expanded=true])) td restyles every td under its :has() at each change; give "td" a class, an id or an attribute',
    '7 .card:has(.x) + :is(.y, p) restyles every element under its :has() at each change; give ":is(.y, p)" a class, an id or an attribute',
    '8 .card:has(.x) ~ li::before restyles every li under its :has() at each change; give "li::before" a class, an id or an attribute',
  ])
})

test(':has() on the last part, a named part after it and a print rule pass', () => {
  assert.deepEqual(findings([
    '.row.selected:has(+ .row.selected) { border-radius: 0 }',
    'body:has(.dragging) { cursor: grabbing }',
    'table tr:has(:focus-visible) { --fill: red }',
    '.row:has(a.title) .row-check { position: absolute }',
    '.panel:has(.busy) :is(.doc [data-changed], .gone) { scroll-margin-top: 0 }',
    '.slide:has(> .painted) .ask::after, .btn:where(:has(> .ico:first-child)) { opacity: 1 }',
    '.card:has(.x) > #main, .card:has(.x) [hidden], .card:has(.x) > button.primary:not(:hover) { color: red }',
    '.tools > .pick.is-compact ~ :not(.pick) { min-width: 0 }',
    '@media print { body:has(.layout) > :not(#root) { display: none } }',
  ]), [])
})

test('no stylesheet of the app puts a bare part after :has()', () => {
  assert.deepEqual(run(APP), [])
})
