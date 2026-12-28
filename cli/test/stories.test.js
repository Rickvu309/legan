import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { checkout, json } from './checkout.js'
import { ALL, SLUGS, prepare } from './stories-examples.js'

test('all 6 generated templates work together in the real shell and Storybook', t => {
  const { root, app, pages } = checkout(t)
  prepare(root, pages)
  const result = json(root, 'check', ...SLUGS)
  assert.deepEqual(result.stories.sort(), [...ALL].sort())
  assert.ok(result.checks.some(check => check.includes('light')))
  assert.ok(result.checks.some(check => check.includes('dark')))
  assert.equal(existsSync(join(app, 'storybook-static')), false)
})
