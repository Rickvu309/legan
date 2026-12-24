import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const RUNNER = 'runner/agents.mjs'
const SERVER = 'server/src/modules/machines/availability.ts'
const oldest = path => /^const OLDEST_BUILDER = '(\d+\.\d+\.\d+)'$/m.exec(readFileSync(join(import.meta.dirname, '..', path), 'utf8'))?.[1]

test('the oldest Claude Code that may build is the same for the server and the runner', () => {
  assert.ok(oldest(RUNNER), `${RUNNER} says it in one line`)
  assert.equal(oldest(SERVER), oldest(RUNNER), `${SERVER} and ${RUNNER} must name the same version`)
})
