import assert from 'node:assert/strict'
import test from 'node:test'
import { pickAccountRunner } from './runners.mjs'

const site = 'https://example.test'
const runner = (id, extra = {}) => ({ id, live: true, install: false, site, machineId: `m-${id}`, ...extra })

test('a drive that paired no computer finds the one throwaway runner paired to its account', () => {
  const runners = [runner('a'), runner('b'), runner('c', { site: 'https://other.test', machineId: 'm-x' })]
  assert.equal(pickAccountRunner(runners, site, ['m-b', 'm-x']).id, 'b')
})

test('it refuses when no runner or more than one runner matches the account', () => {
  const runners = [runner('a'), runner('b'), runner('d', { install: true }), runner('e', { live: false })]
  assert.throws(() => pickAccountRunner(runners, site, ['m-d', 'm-e']), /0 throwaway runners/)
  assert.throws(() => pickAccountRunner(runners, site, ['m-a', 'm-b']), /2 throwaway runners/)
})
