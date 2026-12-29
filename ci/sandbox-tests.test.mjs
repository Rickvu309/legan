import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { judged, listProblems, testsOf } from './sandbox-tests.mjs'

const FILE = 'server/src/one.test.ts'
const LIST = [{ file: FILE, names: ['one'] }]

function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'legan-sandbox-part-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const startIn = root => (files, reporters) => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  return spawnSync(process.execPath, ['--test', ...reporters, ...files], { cwd: join(root, 'server'), env, stdio: 'ignore' })
}

test('the list holds the server tests that need a sandbox, each file with its names', () => {
  assert.ok(testsOf().length > 0)
  for (const { file, names } of testsOf()) assert.ok(file.startsWith('server/src/') && names.length > 0, file)
  assert.deepEqual(listProblems(), [])
})

test('a listed file that has gone, and a file that skips for the sandbox and is not listed, are named', t => {
  const root = tree(t, { 'server/src/other.test.ts': "test('x', async t => { const desk = await grokDesk(t) })\n", 'server/src/plain.test.ts': "test('y', () => {})\n" })
  assert.deepEqual(listProblems(root, LIST), [`${FILE} is on the list and not there.`, 'server/src/other.test.ts skips without a sandbox. Add it to runner/install/sandbox-tests.mjs.'])
})

test('the part passes only when every named test passed', t => {
  const run = text => judged(LIST, startIn(tree(t, { [FILE]: `import { test } from 'node:test'\n${text}\n` })))
  assert.deepEqual(run("test('one', () => {})"), { problems: [], line: 'Tested with the sandbox on, the server with a runner: 1 of 1 named tests passed' })
  for (const [text, expected] of [
    ["test('one', t => t.skip('this computer has no safety sandbox'))", /# SKIP this computer has no safety sandbox\ndid not pass once: one/],
    ["test('one', () => { throw new Error('red') })", /not ok 1 - one\nit ended with 1\ndid not pass once: one/],
    ['', /did not pass once: one/],
    ["import './nowhere.ts'\ntest('one', () => {})", /it ended with 1\ndid not pass once: one/],
  ]) {
    const { problems, line } = run(text)
    assert.match(problems.join('\n'), expected, text)
    assert.match(line, /: 0 of 1 named tests passed$/)
  }
  assert.match(judged(LIST, () => ({ status: null, signal: 'SIGTERM' })).problems.join('\n'), /it ended with SIGTERM\ndid not pass once: one/)
})
