import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { faultOf } from '../install/check.mjs'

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
  assert.deepEqual(asked.map(([, file]) => file), ['build-check.mjs', 'build-check.mjs', 'build-check.mjs', 'escape-check.mjs'])
  for (const [, file, closing] of asked) assert.ok(readFileSync(join(import.meta.dirname, '../install', file), 'utf8').includes(closing), file)
})
