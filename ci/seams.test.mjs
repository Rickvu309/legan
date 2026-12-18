import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { compare, findSeams } from './seams.mjs'

const BASE = {
  'packwerk.yml': 'include:\n  - "app/src/**/*.{js,jsx}"\nexclude:\n  - "**/*.stories.jsx"\n',
  'app/src/pages/a/pack.yml': 'layer: feature\npublic: [index.jsx]\n',
  'app/src/pages/a/index.jsx': 'export const A = 1\n',
  'app/src/pages/a/inner.js': 'export const inner = 1\n',
  'app/src/pages/a/a.css': '.a {}\n',
  'app/src/pages/b/pack.yml': 'layer: feature\npublic:\n  runtime: [index.jsx]\n  site: [word.js]\n',
  'app/src/pages/b/index.jsx': 'export const B = 1\n',
  'app/src/pages/b/word.js': 'export const word = 1\n',
  'app/src/lib/mode.js': 'export const remoteMode = () => false\n',
  'server/src/modules/m/pack.yml': 'public: [index.ts]\n',
  'server/src/modules/m/index.ts': 'export const m = 1\n',
  'server/src/modules/m/rules.json': '{}\n',
  'runner/cli.mjs': 'export const run = 1\n',
}

function scan(extra) {
  const root = mkdtempSync(join(tmpdir(), 'seams-'))
  try {
    const files = { ...BASE, ...extra }
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), body)
    }
    return findSeams({ root, files: Object.keys(files) }).map(f => `${f.file}:${f.line} ${f.rule}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('the base fixture has no crossing', () => {
  assert.deepEqual(scan({}), [])
})

test('a part may not import a part it is not allowed to reach', () => {
  assert.deepEqual(scan({ 'runner/up.mjs': "import { m } from '../server/src/modules/m/index.ts'\n" }), ['runner/up.mjs:1 part'])
  assert.deepEqual(scan({ 'server/src/app.ts': "import { A } from '../../app/src/pages/a/index.jsx'\n" }), ['server/src/app.ts:1 part'])
  assert.deepEqual(scan({ 'app/src/pages/a/run.js': "export { run } from '../../../../runner/cli.mjs'\n" }), ['app/src/pages/a/run.js:1 part'])
  assert.deepEqual(scan({ 'cli/x.js': "const r = await import('../runner/cli.mjs')\n" }), ['cli/x.js:1 part'])
})

test('an allowed part still enters a pack only through a public file', () => {
  assert.deepEqual(scan({ 'site/build.mjs': "import { word } from '../app/src/pages/b/word.js'\nimport { A } from '../app/src/pages/a/index.jsx'\n" }), [])
  assert.deepEqual(scan({ 'site/build.mjs': "import { inner } from '../app/src/pages/a/inner.js'\n" }), ['site/build.mjs:1 privacy'])
  assert.deepEqual(scan({ 'site/worker.js': "import rules from '../server/src/modules/m/rules.json' with { type: 'json' }\n" }), ['site/worker.js:1 privacy'])
  assert.deepEqual(scan({ 'ci/check.mjs': "const { inner } = await import('../app/src/pages/a/inner.js')\n" }), ['ci/check.mjs:1 privacy'])
})

test('a story may use its own pack but only the public files of another', () => {
  assert.deepEqual(scan({ 'app/src/pages/a/A.stories.jsx': "import { inner } from './inner.js'\nimport { B } from '../b/index.jsx'\n" }), [])
  assert.deepEqual(scan({ 'app/src/pages/b/B.stories.jsx': "import { inner } from '../a/inner.js'\nimport '../a/a.css'\n" }), ['app/src/pages/b/B.stories.jsx:1 privacy', 'app/src/pages/b/B.stories.jsx:2 privacy'])
})

test('files ts-packwerk reads are left to ts-packwerk', () => {
  assert.deepEqual(scan({ 'app/src/pages/b/reach.js': "import { inner } from '../a/inner.js'\n" }), [])
})

test('only the data layer calls /api and only lib and the entry ask remoteMode', () => {
  assert.deepEqual(scan({ 'app/src/pages/a/load.js': "export const load = () => fetch('/api/things')\n" }), ['app/src/pages/a/load.js:1 server-call', 'app/src/pages/a/load.js:1 server-call'])
  assert.deepEqual(scan({ 'app/src/lib/remote/api.js': "export const load = () => fetch('/api/things')\n" }), [])
  assert.deepEqual(scan({ 'app/src/pages/a/mode.js': "import { remoteMode } from '../../lib/mode.js'\nexport const x = remoteMode() ? 1 : 2\n" }), ['app/src/pages/a/mode.js:2 mode'])
  assert.deepEqual(scan({ 'app/src/areas.js': "import { remoteMode } from './lib/mode.js'\nexport const x = remoteMode()\n" }), [])
})

test('the todo passes what it lists, fails what is new and flags what was fixed', () => {
  const found = [{ rule: 'mode', file: 'a.js' }, { rule: 'mode', file: 'a.js' }, { rule: 'privacy', file: 'b.js' }]
  const { fresh, stale, listed, lowered } = compare(found, { mode: { 'a.js': 2, 'c.js': 1 } })
  assert.deepEqual(fresh, [{ rule: 'privacy', file: 'b.js' }])
  assert.deepEqual(stale, [{ rule: 'mode', file: 'c.js', listed: 1, now: 0 }])
  assert.equal(listed, 2)
  assert.deepEqual(lowered, { mode: { 'a.js': 2 } })
  assert.deepEqual(compare(found, { mode: { 'a.js': 1 } }).fresh.length, 3)
})
