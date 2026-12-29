import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { newer } from '../runner/update.mjs'

const RUNNER = 'runner/agents.mjs'
const SERVER = 'server/src/platform/agents/agentList.ts'
const found = (path, line) => [...readFileSync(join(import.meta.dirname, '..', path), 'utf8').matchAll(line)].map(([, version]) => version)

test('the oldest Claude Code that may build is the same for the server and the runner', () => {
  const [runner] = found(RUNNER, /^const OLDEST_BUILDER = '(\d+\.\d+\.\d+)'$/gm)
  const server = found(SERVER, /^\s*oldestBuilder: '(\d+\.\d+\.\d+)',$/gm)
  assert.ok(runner, `${RUNNER} says it in one line`)
  assert.equal(server.length, 1, `${SERVER} must name one oldest version for builds, in one line`)
  assert.equal(server[0], runner, `${SERVER} and ${RUNNER} must name the same version`)
})

test('the first runner version with Grok Build is one that is out, and this runner has it', () => {
  const [first, ...more] = found(SERVER, /^const GROK_FROM = '(\d+\.\d+\.\d+)'$/gm)
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../runner/package.json'), 'utf8'))
  assert.ok(first && !more.length, `${SERVER} says it in one line`)
  assert.ok(!newer(first, version), `${SERVER} names ${first}, and the runner is ${version}`)
  assert.equal(found(RUNNER, /^ {2}(grok): \{/gm).length, 1, `${RUNNER} has no Grok Build`)
})
