import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const listed = [...read('src/design-system/styles.ts').matchAll(/import '\.\/(.+)'/g)].map(m => m[1])
const unusedPart = new RegExp(/const unusedPart = \/(.+)\/\n/.exec(read('vite.config.js'))[1])

test('tokens come first and the shared interaction rules come after every part', () => {
  assert.equal(listed[0], 'tokens/tokens.css')
  assert.deepEqual(listed.slice(-3), ['foundations/utilities.css', 'foundations/press.css', 'foundations/interaction.css'])
  assert.equal(new Set(listed).size, listed.length)
})

test('the product build may drop any unused part, and nothing that works by being imported', () => {
  const at = path => '/repo/app/src/design-system/' + path
  assert.ok(unusedPart.test(at('layout/DataTable/DataTable.tsx')))
  assert.ok(unusedPart.test(at('overlays/exit.ts')))
  assert.ok(unusedPart.test(at('hooks/useHotkey.ts')))
  for (const path of ['overlays/modality.ts', 'styles.ts', 'index.ts', 'icons/Icon.tsx', 'layout/DataTable/DataTable.css']) assert.ok(!unusedPart.test(at(path)), path)
})

test('no module in a part folder is imported only for its effect, except the ones the build keeps', () => {
  const root = new URL('../src/', import.meta.url)
  const files = readdirSync(root, { recursive: true }).filter(f => /\.tsx?$/.test(f) && !/\.stories\.|\.test\./.test(f))
  const bare = files.flatMap(f => [...readFileSync(new URL(f, root), 'utf8').matchAll(/^import '(\.[^']+\.tsx?)'/gm)]
    .map(m => new URL(m[1], new URL(f, root)).pathname))
  assert.ok(bare.length)
  assert.deepEqual(bare.filter(path => unusedPart.test(path)), [])
})
