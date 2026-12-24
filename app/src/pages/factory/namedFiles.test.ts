import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { MAX_NAMED, namedFiles } from './namedFiles.ts'

const p = (text: string): Block => ({ id: 'a', type: 'p', text })
const named = (text: string) => namedFiles([p(text)]).map(({ path, isNew }) => (isNew ? `${path} new` : path))

test('the names of files are found in plain words, with what is marked new', () => {
  assert.deepEqual(named('Change src/stock.mjs, and add src/low-stock.mjs (new).'), ['src/stock.mjs', 'src/low-stock.mjs new'])
  assert.deepEqual(named('Sửa `app/[id]/page.tsx` và "app/(shop)/list.tsx" (new)'), ['app/[id]/page.tsx', 'app/(shop)/list.tsx new'])
  assert.deepEqual(named('It is in the module (src/stock.mjs:12) and in ./README.md.'), ['src/stock.mjs', 'README.md'])
  assert.deepEqual(named('src/a.ts first, later src/a.ts (new)'), ['src/a.ts new'])
  assert.deepEqual(named('../up.ts and /etc/x.conf'), ['../up.ts', '/etc/x.conf'])
  assert.deepEqual(namedFiles([{ id: 't', type: 'table', rows: [['File', 'Why'], ['.github/workflows/ci.yml', 'Runs the checks']] }]).map(file => file.path), ['.github/workflows/ci.yml'])
})

test('words that are no file are left alone', () => {
  assert.deepEqual(named('and/or, 24/12, v1.5/2.0, https://legan.app/docs/a.html, legan.app/docs/a.html, user.name, src/*.ts, src/, e.g. this'), [])
  assert.deepEqual(namedFiles([{ id: 'c', type: 'code', text: "import './x.mjs'" }]), [])
  assert.equal(namedFiles([p(Array.from({ length: MAX_NAMED + 50 }, (_, n) => `src/f${n}.ts`).join(' '))]).length, MAX_NAMED)
})

test('the server and the app find the same names', () => {
  const [app, server] = ['namedFiles.ts', '../../../../server/src/modules/factory/namedFiles.ts'].map(path => readFileSync(join(import.meta.dirname, path), 'utf8'))
  assert.equal(app, server)
})
