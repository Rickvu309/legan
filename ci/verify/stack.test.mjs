import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from './stack.mjs'

const upWith = async (...flags) => {
  const asked = []
  const code = await run(['up', ...flags], { out: () => {}, err: line => asked.push(line) }, { up: async options => {
    asked.push(options)
    return { run: 'v-fake01', site: 'http://127.0.0.1:1', seconds: 1, agent: 'stand-in', evidence: '/e' }
  } })
  assert.equal(code, 0, String(asked[0]))
  return asked[0]
}

test('stack up opens invitations only with --invitations', async () => {
  assert.equal((await upWith('--invitations')).invitations, true)
  assert.equal((await upWith()).invitations, false)
  const both = await upWith('--two-addresses', '--invitations', '--no-build')
  assert.deepEqual([both.twoAddresses, both.invitations, both.build], [true, true, false])
})
