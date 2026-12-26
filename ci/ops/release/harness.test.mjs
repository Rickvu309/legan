import assert from 'node:assert/strict'
import test from 'node:test'
import { startPlatform } from './harness.mjs'
import { answerWithin } from './platform.mjs'

test('the local release server keeps idle connections for the test request budget', async t => {
  const platform = await startPlatform({})
  t.after(platform.close)
  const response = await fetch(platform.site + '/login')
  await response.text()
  assert.equal(response.status, 200)
  const seconds = Number(response.headers.get('keep-alive')?.match(/timeout=(\d+)/)?.[1])
  assert.ok(seconds * 1000 >= answerWithin.ms, `server advertises ${seconds}s for a ${answerWithin.ms}ms test budget`)
})
