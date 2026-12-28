import test from 'node:test'
import assert from 'node:assert/strict'
import { ready } from './storybook-ready.mjs'

test('the wait ends when the storybook job succeeds', async () => {
  const seen = []
  await ready({
    jobs: async () => {
      seen.push(seen.length)
      return seen.length < 2 ? [{ name: 'storybook', status: 'in_progress', conclusion: null }] : [{ name: 'storybook', status: 'completed', conclusion: 'success' }]
    },
    wait: async () => {},
  })
  assert.equal(seen.length, 2)
})

test('a failed or missing storybook job stops the wait', async () => {
  await assert.rejects(ready({
    jobs: async () => [{ name: 'storybook', status: 'completed', conclusion: 'failure' }],
    wait: async () => {},
  }), /storybook failure/)
  await assert.rejects(ready({
    jobs: async () => [],
    wait: async () => {},
    now: (() => { let at = 0; return () => (at += 10) })(),
    limitMs: 5,
  }), /did not finish/)
})
