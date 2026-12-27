import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { TEST_GLOBS, isFile, selectTests, testMap } from './tests.mjs'

const root = resolve(import.meta.dirname, '..')
const map = testMap(root)
const pick = (...paths) => selectTests(root, paths, [], map)
const at = (top, rest) => `${top}/${rest}`

test('an app or server change reaches no ci or skill test unless one imports or names the file', () => {
  for (const path of [at('app', 'src/pages/settings/data.ts'), at('server', 'src/migrate.ts')]) {
    assert.deepEqual(pick(path), { tests: [], why: [] }, path)
  }
  assert.ok(pick(at('server', 'src/modules/machines/availability.ts')).tests.includes('ci/oldest-builder.test.mjs'), 'oldest-builder reads the server’s number')
  assert.ok(pick(at('site', 'worker/index.js')).tests.includes('ci/local-site.test.mjs'), 'local-site imports the Worker')
  assert.ok(pick(at('app', '.storybook/main.js')).tests.includes('ci/stories.test.mjs'), 'stories.test reads the story globs')
})

test('a file added or deleted outside ci and .agents runs every test that names a folder holding it, as #442 needed', () => {
  const remote = rest => at('app', `src/lib/remote/${rest}`)
  const modified = ['client.js', 'client.test.js', 'documents.js', 'index.js', 'pack.yml'].map(remote)
  const added = ['saveState.js', 'saveState.test.js', 'testing/saveState.js'].map(remote)
  const got = selectTests(root, [...modified, ...added], added, map)
  assert.ok(got.tests.includes('ci/stories.test.mjs'), got.tests.join(' '))
  assert.ok(got.tests.includes('ci/seams.test.mjs'), got.tests.join(' '))
  assert.ok(got.why.some(line => line.startsWith(`${added[0]} was added or deleted`)), got.why.join(' | '))
  assert.ok(!selectTests(root, modified, [], map).tests.includes('ci/stories.test.mjs'), 'an edit keeps the file set, so it stays narrow')
  assert.deepEqual(selectTests(root, [at('nowhere', 'new.js')], [at('nowhere', 'new.js')], map), { tests: [], why: [] })
})

test('a ci file runs its own test and the tests of every file that imports or names it', () => {
  const { tests, why } = pick('ci/title.mjs')
  assert.deepEqual(why, [])
  assert.ok(tests.includes('ci/title.test.mjs'))
  assert.ok(tests.includes('ci/dev/land.test.mjs'), 'land imports the title check')
  assert.ok(!tests.includes('ci/ops/deploy.test.mjs'))
  assert.ok(pick('ci/verify/journeys/sign-in.steps').tests.includes('ci/journeys.test.mjs'), 'journeys reads the steps folder')
  assert.deepEqual(pick(at('ci/ops', 'release/harness.mjs')).tests.filter(t => !t.startsWith('ci/ops/') && t !== 'ci/tests.test.mjs'), [])
})

test('a change to the Nx config, tools, registry, plugin, launcher, adapter or check runs both Nx tests', () => {
  for (const path of ['nx.json', 'ci/nx/bun.lock', 'ci/nx/package.json', at('ci/nx', 'projects.json'), 'ci/nx/plugin.cjs', at('ci/nx', 'task.mjs'), at('ci/nx', 'boundaries.mjs'), at('ci/nx', 'audit.mjs'), at('ci', 'nx.mjs'), at('ci/checks', 'nx.mjs')]) {
    const { tests, why } = pick(path)
    assert.deepEqual(why, [], path)
    assert.ok(tests.includes(at('ci', 'nx.test.mjs')), `${path}: ${tests.join(' ')}`)
    assert.ok(tests.includes(at('ci/checks', 'nx.test.mjs')), `${path}: ${tests.join(' ')}`)
  }
  for (const path of [at('ci/nx', 'audit.mjs'), at('ci/nx', 'projects.json'), 'nx.json']) assert.ok(pick(path).tests.includes(at('ci/nx', 'audit.test.mjs')), path)
})

test('a ci or skill file that no test maps runs that whole group and says why', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-tests-'))
  try {
    mkdirSync(join(dir, 'ci/checks'), { recursive: true })
    mkdirSync(join(dir, '.agents/skills/tool/bin'), { recursive: true })
    writeFileSync(join(dir, 'ci/a.mjs'), "export const a = 1\n")
    writeFileSync(join(dir, 'ci/a.test.mjs'), "import { a } from './a.mjs'\n")
    writeFileSync(join(dir, 'ci/checks/b.test.mjs'), "import '../../app/scripts/b.mjs'\n")
    writeFileSync(join(dir, 'ci/orphan.mjs'), "export const o = 1\n")
    writeFileSync(join(dir, '.agents/skills/tool/bin/tool.test.mjs'), "import './tool.mjs'\n")
    writeFileSync(join(dir, '.agents/skills/tool/bin/tool.mjs'), '')
    assert.deepEqual(selectTests(dir, ['ci/a.mjs']), { tests: ['ci/a.test.mjs'], why: [] })
    assert.deepEqual(selectTests(dir, ['ci/orphan.mjs']), { tests: ['ci/a.test.mjs', 'ci/checks/b.test.mjs'], why: ["ci/orphan.mjs is in no ci test's map, so every ci test runs"] })
    assert.deepEqual(selectTests(dir, ['.agents/skills/tool/SKILL.md']), { tests: ['.agents/skills/tool/bin/tool.test.mjs'], why: [] })
    assert.deepEqual(selectTests(dir, ['.agents/skills/other/SKILL.md']).why, ["/.agents/skills/other/SKILL.md is in no skills test's map, so every skills test runs".slice(1)])
    assert.deepEqual(selectTests(dir, ['app/src/x.js']), { tests: [], why: [] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every test file the globs find maps at least itself, and the globs are the ones the static lane runs', () => {
  const all = map.flatMap(group => group.tests)
  assert.ok(all.length > 30)
  for (const { test: file, covers } of all) assert.ok(covers.includes(file), file)
  assert.deepEqual(TEST_GLOBS, map.flatMap(group => group.globs))
})

test('repeated folder literals can name both a sibling and a root folder, while missing paths are ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-folder-literals-'))
  try {
    mkdirSync(join(dir, 'ci/examples'), { recursive: true })
    mkdirSync(join(dir, 'examples'))
    const file = 'ci/sample.test.mjs'
    writeFileSync(join(dir, 'examples/named.js'), '')
    writeFileSync(join(dir, file), "import '../examples/named.js'\nconst folders = ['examples', './examples', 'examples', 'missing']\n")
    assert.equal(isFile(join(dir, file)), true)
    assert.equal(isFile(join(dir, 'examples')), false)
    assert.equal(isFile(join(dir, 'missing')), false)
    const sample = testMap(dir)[0].tests[0]
    assert.deepEqual(sample.covers.filter(path => path.endsWith('examples/')), ['ci/examples/'])
    assert.deepEqual(sample.trees, ['examples/'])
    assert.deepEqual(selectTests(dir, ['examples/named.js']).tests, [file])
    assert.deepEqual(selectTests(dir, ['examples/other.js']).tests, [])
    assert.deepEqual(selectTests(dir, ['examples/other.js'], ['examples/other.js']).tests, [file])
    assert.deepEqual(selectTests(dir, ['ci/examples/other.js']), { tests: [file], why: [] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a period after quoted text does not name the folder of every importing test', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-quoted-folders-'))
  try {
    mkdirSync(join(dir, 'ci/checks'), { recursive: true })
    writeFileSync(join(dir, 'ci/checks/a.mjs'), 'export const message = `Missing "Variable".`')
    writeFileSync(join(dir, 'ci/checks/b.test.mjs'), '')
    writeFileSync(join(dir, 'ci/deploy.test.mjs'), "import './checks/a.mjs'")
    const a = 'ci/checks/a.mjs'
    const b = 'ci/checks/b.test.mjs'
    const deploy = 'ci/deploy.test.mjs'
    assert.deepEqual(selectTests(dir, [b]).tests, [b])
    assert.ok(selectTests(dir, [a]).tests.includes(deploy))
    for (const quote of ["'", '"', '`']) {
      writeFileSync(join(dir, a), `export const folder = ${quote}.${quote}`)
      assert.deepEqual(selectTests(dir, [b]).tests, [b, deploy])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
