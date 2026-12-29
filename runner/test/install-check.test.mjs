import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { faultOf, serveFiles } from '../install/check.mjs'
import { skippedOrFailed } from '../install/sandbox-tests.mjs'

test('a check that ends well without its closing line did not run', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-install-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fault = code => {
    const file = join(dir, 'some-check.mjs')
    writeFileSync(file, code)
    return faultOf(file, 'The check passed.')
  }
  assert.equal(fault(''), 'some-check.mjs did not run: it ended without “The check passed.”')
  assert.equal(fault("console.log('\\nThe check passed.')"), null)
  assert.equal(fault("console.log('The check passed.'); process.exit(1)"), 'some-check.mjs failed.')
  assert.equal(fault("console.log('FAIL  a file stays closed\\npass  a file opens\\nFAIL  it builds: code 1\\n\\n2 failed.'); process.exit(1)"), 'some-check.mjs failed.\n  failed | a file stays closed\n  failed | it builds: code 1')
})

test('both checks of a build end with the line the installer check waits for', () => {
  const asked = [...readFileSync(join(import.meta.dirname, '../install/check.mjs'), 'utf8').matchAll(/faultOf\(join\(import\.meta\.dirname, '(.+?)'\), '(.+?)'/g)]
  assert.deepEqual(asked.map(([, file]) => file), ['build-check.mjs', 'escape-check.mjs'])
  for (const [, file, closing] of asked) assert.ok(readFileSync(join(import.meta.dirname, '../install', file), 'utf8').includes(closing), file)
})

test('a sandbox test that was skipped, failed or never ran fails the check, and only a full count passes', () => {
  const source = "import test from 'node:test'\ntest('one', async () => {})\ntest('two', WALL, async () => {})\n"
  const ended = (...lines) => skippedOrFailed({ status: 0, signal: null, stdout: ['TAP version 13', ...lines, '1..2'].join('\n') }, source)
  assert.deepEqual(ended('ok 1 - one', 'ok 2 - two'), { problems: [], passed: 2 })
  assert.deepEqual(ended('ok 1 - one', 'ok 2 - two # SKIP needs a sandbox').problems, ['ok 2 - two # SKIP needs a sandbox', '1 of 2 tests passed'])
  assert.deepEqual(ended('ok 1 - one').problems, ['1 of 2 tests passed'])
  assert.deepEqual(skippedOrFailed({ status: 1, signal: null, stdout: 'ok 1 - one\nnot ok 2 - two' }, source).problems, ['not ok 2 - two', 'it ended with 1', '1 of 2 tests passed'])
  assert.deepEqual(skippedOrFailed({ status: null, signal: 'SIGKILL', stdout: '' }, source).problems, ['it ended with SIGKILL', '0 of 2 tests passed'])
  assert.deepEqual(skippedOrFailed({ status: 0, signal: null, stdout: '' }, '').problems, ['the file holds 0 tests, and this check expects 1'])
  assert.deepEqual(skippedOrFailed({ status: 0, signal: null, stdout: 'ok 1 - one\nok 2 - two' }, source, 3).problems, ['the file holds 2 tests, and this check expects 3'])
})

test('the server of the install check answers a broken address with 400 and still serves the next file', { timeout: 10_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-install-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'one 1.txt'), 'One')
  const server = await serveFiles()
  t.after(() => server.close())
  server.use(dir)
  for (const path of ['/%', '/%E0%A4', '/%00']) assert.equal((await fetch(server.url + path, { signal: AbortSignal.timeout(5_000) })).status, 400, path)
  assert.equal(await (await fetch(server.url + '/one%201.txt')).text(), 'One')
})
