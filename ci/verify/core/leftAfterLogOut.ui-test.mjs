import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

test('what stays in the browser after Log out', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'src/lib/remote/leftAfterLogOut.test.ts'], { cwd: 'app', encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined }, timeout: 300_000 })
  for (const line of (stdout + stderr).split('\n').filter(Boolean)) process.stderr.write(`PROOF ${line}\n`)
  assert.fail(`printed above, the proof ended with ${status}`)
})
