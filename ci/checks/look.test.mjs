import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FACTORY, PHONE_FIELDS, findLookRules } from './look.mjs'

const found = (text, path = 'app/src/page.css') => findLookRules({ path, text })

test('values under a look pass, in a theme and in a media block too', () => {
  assert.deepEqual(found(':root[data-look="factory"] { --a: 1px; --b: url("a;b{c}") }\n@media (width < 768px) { :root[data-look="factory"][data-theme="dark"] del { --caption: var(--muted); } }'), [])
  assert.deepEqual(found(':root:not([data-look]) .report { --size: 17px; }'), [])
})

test('a look may say it is light or dark', () => {
  assert.deepEqual(found(':root[data-look="factory"] { color-scheme: dark; }'), [])
})

test('a look that styles a part fails with its line', () => {
  assert.deepEqual(found('.a { color: red }\n:root[data-look="factory"] .btn {\n  --a: 1px;\n  color: red;\n}'), ['app/src/page.css:4  :root[data-look="factory"] .btn sets color.'])
})

test('the last declaration needs no semicolon, and a block inside a look counts', () => {
  assert.equal(found('[data-look] .btn { color: red }').length, 1)
  assert.equal(found(':root[data-look="factory"] { .btn { color: red; } @media print { height: 0 } }').length, 2)
})

test('a class without the look is free', () => {
  assert.deepEqual(found('.fac-switch { flex: 1 } [data-lookup] { color: red }'), [])
})

test('fields on a phone are the one exception, only as they are written', () => {
  assert.deepEqual(found(`@media (width < 768px) { ${PHONE_FIELDS} { font-size: 16px; } }`, FACTORY), [])
  assert.equal(found(`${PHONE_FIELDS} { font-size: 16px; }`).length, 1)
  assert.equal(found(`${PHONE_FIELDS} { font-size: 15px; }`, FACTORY).length, 1)
})
