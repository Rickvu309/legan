import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { AGENTS as RUNNERS, oldestOf, worksOn } from '../runner/agents.mjs'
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

test('the server and the runner agree on which systems each agent gets the tools of Legan, from a runner version that is out or this one', () => {
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../runner/package.json'), 'utf8'))
  const given = { allow: ['mcp__legan__find_chats'], url: 'https://legan.example/api/runs/tools', key: 'made-up' }
  const lines = [...readFileSync(join(import.meta.dirname, '..', SERVER), 'utf8').matchAll(/^ {2}(\w+): \{$|^ {4}toolsFrom: (?:null|\{ agent: '[\d.]+', legan: '([\d.]+)', systems: \[(.*)\] \}),$/gm)]
  assert.deepEqual(lines.filter(([, id]) => id).map(([, id]) => id), Object.keys(RUNNERS))
  assert.equal(lines.length, 2 * Object.keys(RUNNERS).length, `${SERVER} says toolsFrom in one line for each agent`)
  for (const [at, id] of Object.keys(RUNNERS).entries()) {
    const [, , legan, systems = ''] = lines[2 * at + 1]
    const gets = Object.entries({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' }).filter(([system]) => worksOn(id, system) && !RUNNERS[id].tools(given, { servers: [], system, env: {} }).off).map(([, name]) => `'${name}'`)
    assert.equal(gets.join(', '), systems, id)
    assert.ok(!legan || !newer(legan, version), `${id} needs ${legan}, and the runner is ${version}`)
  }
})

test('the server gives the tools of Legan to no agent that is older than the runner starts, on Linux and on macOS', () => {
  const text = readFileSync(join(import.meta.dirname, '..', SERVER), 'utf8')
  const lines = [...text.matchAll(/^ {2}(\w+): \{$|^ {4}(oldest|oldestOnMac): '([\d.]+)',$|^ {4}(toolsFrom): (?:null|\{ agent: '([\d.]+)'.*)$/gm)]
  const known = {}
  let agent
  for (const [, id, name, version, tools, from] of lines) id ? known[agent = id] = {} : known[agent][name ?? tools] = version ?? from
  assert.deepEqual(Object.keys(known), Object.keys(RUNNERS))
  for (const [id, { oldest, oldestOnMac, toolsFrom }] of Object.entries(known)) {
    assert.deepEqual([oldest, oldestOnMac], [oldestOf(id, 'linux'), oldestOf(id, 'darwin')], id)
    assert.ok(!toolsFrom || !newer(oldest, toolsFrom), id)
  }
})

test('Codex on macOS starts from a newer version than on Linux', () => {
  assert.deepEqual([oldestOf('codex', 'linux'), oldestOf('codex', 'darwin')], ['0.139.0', '0.156.0'])
})
