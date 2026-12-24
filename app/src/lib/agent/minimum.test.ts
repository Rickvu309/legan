import assert from 'node:assert/strict'
import test from 'node:test'
import { AGENTS } from './computer.ts'
import { olderThan } from './minimum.ts'

test('an agent older than its minimum needs an update, down to the last number of the version', () => {
  for (const version of ['1.0.88', '2.0.0', '2.0.9', '2.0.30', '2.1.0', '2.1.318']) assert.equal(olderThan(version, AGENTS.claude.min), true, version)
  for (const version of ['2.1.319', '2.1.340', '2.1.347', '3.0.0']) assert.equal(olderThan(version, AGENTS.claude.min), false, version)
  for (const version of ['0.9.0', '0.79.0', '0.138.0']) assert.equal(olderThan(version, AGENTS.codex.min), true, version)
  for (const version of ['0.139.0', '0.177.3', '1.0.0']) assert.equal(olderThan(version, AGENTS.codex.min), false, version)
})
