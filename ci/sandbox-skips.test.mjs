import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import * as sandbox from '../runner/install/sandbox-tests.mjs'
import { LIST } from './products.mjs'

const root = join(import.meta.dirname, '..')
const LINUX = 'needs a sandbox: The safety sandbox needs bubblewrap and socat, and this comp'
const skipped = (names, reason) => ["import test from 'node:test'", ...names.map(name => `test(${JSON.stringify(name)}, { skip: ${JSON.stringify(reason)} }, () => {})`), ''].join('\n')
const GREEN = "import test from 'node:test'\ntest('one that runs', () => {})\n"

function lane(t, args, files, workflow = '') {
  const dir = mkdtempSync(join(tmpdir(), 'legan-sandbox-skips-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(import.meta.dirname, join(dir, 'ci'), { recursive: true })
  for (const path of ['app/scripts', LIST, 'runner/install/sandbox-tests.mjs']) cpSync(join(root, path), join(dir, path), { recursive: true })
  for (const path of ['runner/node_modules', 'server/node_modules']) mkdirSync(join(dir, path), { recursive: true })
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const { status, stdout, stderr } = spawnSync(process.execPath, ['ci/run.mjs', ...args], { cwd: dir, encoding: 'utf8', env: { ...env, CI: '1', GITHUB_ACTIONS: '', GITHUB_WORKFLOW: workflow, GITHUB_STEP_SUMMARY: '', CI_ARTIFACTS_DIR: join(dir, 'artifacts') } })
  return { status, out: stdout + stderr }
}
const server = (t, files, workflow) => lane(t, ['server', '--shard', '1/1'], {
  'server/package.json': JSON.stringify({ type: 'module', scripts: { test: 'node part.mjs' } }),
  'server/part.mjs': "import { spawnSync } from 'node:child_process'\nimport { globSync } from 'node:fs'\nprocess.exitCode = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...globSync('src/**/*.test.ts')], { stdio: 'inherit' }).status\n",
  ...files,
}, workflow)
const runner = (t, files) => lane(t, ['runner', '--shard', '1/1'], { 'runner/test/plain.test.mjs': GREEN, ...files })

test('the runner lane is red for a test that is skipped for want of a sandbox and that no job runs', t => {
  const [named] = sandbox.SANDBOX_TESTS.find(({ file }) => file.endsWith('/grok-program.test.mjs')).names
  for (const [what, files, name] of [
    ['a name that is not on the list', { 'runner/test/new.test.mjs': skipped(['a new test'], LINUX) }, 'a new test'],
    ['one more test in a listed file', { 'runner/test/grok-program.test.mjs': skipped([named, 'a third test'], LINUX) }, 'a third test'],
    ['other words, from within', { 'runner/test/new.test.mjs': "import test from 'node:test'\ntest('from within', t => t.skip('this computer has no sandbox'))\n" }, 'from within'],
  ]) {
    const { status, out } = runner(t, files)
    assert.equal(status, 1, `${what}\n${out}`)
    assert.match(out, /^fail {2}runner /m, what)
    assert.ok(out.includes(`needs a sandbox, and run nowhere: ${name}. Add it to runner/install/sandbox-tests.mjs.`), out)
    assert.ok(!out.includes(`run in the job install (programs), which a change to the runner starts: ${name}`), what)
  }
})

test('the runner lane stays green when every listed test is skipped, on each system, and names the job that runs it', t => {
  const listed = sandbox.SANDBOX_TESTS.filter(({ file }) => file.startsWith('runner/test/'))
  const namesOf = ({ file, names }) => names ?? sandbox.titlesOf(readFileSync(join(root, file), 'utf8'))
  assert.ok(listed.flatMap(namesOf).length >= 35)
  for (const reason of [LINUX, 'needs a sandbox: Legan works with Grok Build only on Linux', 'needs a sandbox: Legan tests on Linux and macOS', 'needs the real Claude Code and its sandbox']) {
    const { status, out } = runner(t, Object.fromEntries(listed.map(one => [`runner/test/${basename(one.file)}`, skipped(namesOf(one), reason)])))
    assert.equal(status, 0, out)
    for (const name of listed.flatMap(namesOf)) assert.ok(out.includes(`needs a sandbox, and run in the job install (programs), which a change to the runner starts: ${name}\n`), name)
  }
})

test('the server lane is red for a sandbox test that no job runs, also when only the first of two tries showed it', t => {
  const flaky = "import { existsSync, writeFileSync } from 'node:fs'\nimport test from 'node:test'\ntest('from the start', t => { if (!existsSync('tried')) t.skip('this computer has no safety sandbox') })\ntest('shaky', () => { if (existsSync('tried')) return; writeFileSync('tried', ''); throw new Error('once') })\n"
  for (const [name, files, workflow] of [['a new test', { 'server/src/new.test.ts': skipped(['a new test'], 'this computer has no safety sandbox') }], ['from the start', { 'server/src/flaky.test.ts': flaky }, 'ci']]) {
    const { status, out } = server(t, files, workflow)
    assert.equal(status, 1, out)
    assert.match(out, /^fail {2}server /m)
    assert.ok(out.includes(`needs a sandbox, and run nowhere: ${name}. Add it to runner/install/sandbox-tests.mjs.`), out)
  }
})

test('the server lane stays green when its listed tests are skipped, and names the part that runs them', t => {
  const listed = sandbox.SANDBOX_TESTS.filter(({ job }) => job === sandbox.SERVER)
  assert.equal(listed.length, 2)
  const { status, out } = server(t, Object.fromEntries(listed.map(({ file, names }) => [file, skipped(names, 'this computer has no safety sandbox')])))
  assert.equal(status, 0, out)
  for (const name of listed.flatMap(({ names }) => names)) assert.ok(out.includes(`needs a sandbox, and run in the job server (sandbox): ${name}\n`), out)
})
