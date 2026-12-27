import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { check } from './checks/seams.mjs'
import { findSeams } from './seams.mjs'

const BASE = {
  'packwerk.yml': 'include:\n  - "app/src/**/*.{js,jsx}"\nexclude:\n  - "**/*.stories.jsx"\n',
  'app/src/pages/a/pack.yml': 'layer: feature\npublic: [index.jsx]\n',
  'app/src/pages/a/index.jsx': 'export const A = 1\n',
  'app/src/pages/a/inner.js': 'export const inner = 1\n',
  'app/src/pages/a/a.css': '.a {}\n',
  'app/src/pages/b/pack.yml': 'layer: feature\npublic:\n  runtime: [index.jsx]\n  site: [word.js]\n  testing: [testing/fake.js]\n',
  'app/src/pages/b/testing/fake.js': "export { word } from '../word.js'\n",
  'app/src/pages/b/index.jsx': 'export const B = 1\n',
  'app/src/pages/b/word.js': 'export const word = 1\n',
  'app/src/lib/mode.js': 'export const remoteMode = () => false\n',
  'server/src/modules/m/pack.yml': 'public: [index.ts]\n',
  'server/src/modules/m/index.ts': 'export const m = 1\n',
  'server/src/modules/m/rules.json': '{}\n',
  'server/src/modules/t/pack.yml': 'public:\n  runtime: [index.ts]\n  testing: [testing/rule.ts]\n',
  'server/src/modules/t/index.ts': 'export const t = 1\n',
  'server/src/modules/t/rule.ts': 'export const rule = 1\n',
  'server/src/modules/t/testing/rule.ts': "export { rule } from '../rule.ts'\n",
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
  assert.deepEqual(scan({ 'app/src/lib/agent/agentTransport.ts': "export const load = () => fetch('/x')\n" }), ['app/src/lib/agent/agentTransport.ts:1 server-call'])
  assert.deepEqual(scan({ 'app/src/lib/remote/api.js': "export const load = () => fetch('/api/things')\n" }), [])
  assert.deepEqual(scan({ 'app/src/pages/a/mode.js': "import { remoteMode } from '../../lib/mode.js'\nexport const x = remoteMode() ? 1 : 2\n" }), ['app/src/pages/a/mode.js:2 mode'])
  assert.deepEqual(scan({ 'app/src/areas.js': "import { remoteMode } from './lib/mode.js'\nexport const x = remoteMode()\n" }), [])
})

test('on the server only the platform brings text to NFC', () => {
  const direct = ["text.normalize('NFC')", 'text.normalize()', "text?.normalize( 'NFC' )", 'text.normalize(`NFC`)']
  for (const call of direct) assert.deepEqual(scan({ 'server/src/modules/m/words.ts': `const text = 'a'\nexport const word = ${call}\n` }), ['server/src/modules/m/words.ts:2 nfc'], call)
  for (const call of ["text.normalize('NFD')", "text.normalize('NFKC')", 'posix.normalize(text)', 'nfc(text)']) assert.deepEqual(scan({ 'server/src/modules/m/words.ts': `export const word = ${call}\n` }), [], call)
  for (const path of ['server/src/platform/whole.ts', 'server/src/modules/m/words.test.ts', 'server/src/modules/m/words.testkit.ts', 'app/src/pages/a/words.js', 'runner/words.mjs']) assert.deepEqual(scan({ [path]: "export const word = 'a'.normalize('NFC')\n" }), [], path)
})

test('a testing interface opens only to tests, stories and testing/ files', () => {
  const door = '../server/src/modules/t/testing/rule.ts'
  assert.deepEqual(scan({ 'site/rule.test.mjs': `import { rule } from '${door}'\n` }), [])
  assert.deepEqual(scan({ 'site/testing/fake.mjs': `import { rule } from '.${door}'\n` }), [])
  assert.deepEqual(scan({ 'app/src/pages/a/A.stories.jsx': "import { word } from '../b/testing/fake.js'\n" }), [])
  assert.deepEqual(scan({ 'app/scripts/seed.js': "import { word } from '../src/pages/b/testing/fake.js'\n" }), ['app/scripts/seed.js:1 privacy'])
  assert.deepEqual(scan({ 'site/worker.js': `import { rule } from '${door}'\n` }), ['site/worker.js:1 privacy'])
  assert.deepEqual(scan({ 'site/rule.test.mjs': "import { rule } from '../server/src/modules/t/rule.ts'\n" }), ['site/rule.test.mjs:1 privacy'])
})

test('each registered project is its own part, so two sibling services reach each other only through implicitDependencies', () => {
  const registry = deps => JSON.stringify({ cacheEpoch: 1, projects: [
    { name: 'a', root: 'services/a', implicitDependencies: deps, targets: {} },
    { name: 'b', root: 'services/b', implicitDependencies: [], targets: {} },
  ] })
  const files = {
    'services/b/src/index.ts': 'export const b = 1\n',
    'services/a/src/index.ts': "import { b } from '../../b/src/index.ts'\nexport const a = b\n",
    'services/b/src/back.ts': "import { a } from '../../a/src/index.ts'\n",
    'services/a/src/own.ts': "import { a } from './index.ts'\n",
  }
  assert.deepEqual(scan({ ...files, 'ci/nx/projects.json': registry([]) }), ['services/a/src/index.ts:1 part', 'services/b/src/back.ts:1 part'])
  assert.deepEqual(scan({ ...files, 'ci/nx/projects.json': registry(['b']) }), ['services/b/src/back.ts:1 part'])
})

test('without a registry of its own a scan uses the repo registry, where ci reaches the nx-cache service and nothing else does', () => {
  const worker = { 'services/nx-cache/src/worker.mjs': 'export default {}\n' }
  assert.deepEqual(scan({ ...worker, 'ci/cache.mjs': "import w from '../services/nx-cache/src/worker.mjs'\n" }), [])
  assert.deepEqual(scan({ ...worker, 'services/other/x.mjs': "import w from '../nx-cache/src/worker.mjs'\n" }), ['services/other/x.mjs:1 part'])
  assert.deepEqual(scan({ ...worker, 'site/w.mjs': "import w from '../services/nx-cache/src/worker.mjs'\n" }), ['site/w.mjs:1 part'])
})

const PLANTED = {
  part: ['runner/up.mjs', "import { m } from '../server/src/modules/m/index.ts'\n"],
  privacy: ['site/worker.js', "import rules from '../server/src/modules/m/rules.json' with { type: 'json' }\n"],
  'server-call': ['app/src/pages/a/load.js', "export const load = () => fetch('/x')\n"],
  mode: ['app/src/pages/a/mode.js', "import { remoteMode } from '../../lib/mode.js'\nexport const x = remoteMode()\n"],
}

for (const [rule, [file, body]] of Object.entries(PLANTED)) {
  test(`the gate fails a planted ${rule} crossing, and no allow-list file can pass it`, () => {
    const root = mkdtempSync(join(tmpdir(), 'seams-gate-'))
    try {
      const todo = JSON.stringify({ [rule]: { [file]: 1 } })
      for (const [path, text] of Object.entries({ ...BASE, [file]: body, 'ci/seams-todo.json': todo, 'pack_todo.yml': todo })) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), text)
      }
      execFileSync('git', ['init', '-q'], { cwd: root })
      const lines = check({ root })
      assert.equal(lines.length, 1, lines.join('\n'))
      assert.match(lines[0], new RegExp(`^${file}:\\d+  ${rule}  `))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

test('imports keep their original names and lines across Unicode and consecutive files', () => {
  assert.deepEqual(scan({
    'runner/first.mjs': "const label = 'Đỗ 🌍'\nexport * from '../server/src/modules/m/index.ts'\n",
    'runner/second.mjs': "const greeting = 'Xin chào 🌍'\n\nawait import('../server/src/modules/m/index.ts')\n",
  }), ['runner/first.mjs:2 part', 'runner/second.mjs:3 part'])
})

test('production imports cannot turn a test-only change into an untested product change', () => {
  assert.deepEqual(scan({
    'app/src/a.test.ts': 'export const value = 1',
    'app/src/client.ts': "export { value } from './a.test'",
    'app/src/b.test.ts': "import './a.test.ts'",
    'ci/task.mjs': "await import('./task.test.mjs')",
    'ci/task.test.mjs': '',
    'server/src/index.ts': "import './server.test.ts'",
    'server/src/server.test.ts': '',
  }), ['app/src/client.ts:1 test-import', 'ci/task.mjs:1 test-import', 'server/src/index.ts:1 test-import'])
})
