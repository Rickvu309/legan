import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { NAMED, grokRunsOnce, shownIn } from '../grok-cases.mjs'
import { proveGrok } from '../grok-proof.mjs'
import { allowVersion } from '../grok-versions.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { answering, held, heldIn } from './grok-seen.mjs'

test('the check of a newer version does not start itself again from within', { skip: process.platform === 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-newer-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = join(dir, 'calls')
  const command = fakeAgent(dir, 'grok', `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(calls)}, process.argv[2] + '\\n')
if (fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').length > 8) process.exit(1)
if (process.argv[2] === 'inspect') console.log(JSON.stringify({ grokVersion: '9.0.0', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }] }))
else fs.mkdirSync(process.env.GROK_HOME + '/sessions')`)
  assert.equal((await grokRunsOnce(command, 'together')).code, 0)
  assert.equal(readFileSync(calls, 'utf8').split('\n')[0], 'inspect')
  assert.equal(readFileSync(calls, 'utf8').split('\n').length, 3)
})

test('the check knows what a version asked for, also when the version ends early', { skip: process.platform === 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-early-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = fakeAgent(dir, 'grok', `if (process.argv[2] === 'inspect') console.log(JSON.stringify({ grokVersion: '9.0.0', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }] }))
else {
  require('node:fs').rmSync(process.env.GROK_AUTH_PATH)
  require('node:http').get(process.env.HTTPS_PROXY + '/made-up', () => process.exit(1))
}`)
  const seen = await grokRunsOnce(command, 'together')
  assert.deepEqual([seen.code, seen.asked, shownIn('together', seen)], [1, ['/made-up'], ['secrets', 'otherAddresses']])
})

const HOURS = 6 * 60 * 60 * 1000
const refused = { reason: 'sandbox_unavailable', message: /^Legan couldn’t confirm on this computer that Grok Build 1\.0\.900 stays in the folder/ }

function newer(t, firsts) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-kept-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const [command, record, beside] = ['grok', 'checked.json', 'refused.json'].map(name => join(dir, name))
  writeFileSync(command, '')
  const asked = []
  const ask = async (_, kind) => {
    const seen = asked.includes(kind) ? heldIn[kind] : firsts[kind] ?? heldIn[kind]
    asked.push(kind)
    if (seen instanceof Error) throw seen
    return seen
  }
  const work = options => allowVersion('1.0.900', { command, record, prove: (file, given) => proveGrok(file, { ...given, ask }), ...options })
  const afterRestart = () => execFileSync(process.execPath, ['--input-type=module', '-e', `import { allowVersion } from ${JSON.stringify(new URL('../grok-versions.mjs', import.meta.url).href)}
let looked = false
const said = await allowVersion('1.0.900', { command: ${JSON.stringify(command)}, record: ${JSON.stringify(record)}, prove: async () => { looked = true; return ['together: finished'] } }).then(() => 'allowed', error => error.message)
console.log(looked ? 'checked' : said)`], { encoding: 'utf8' }).trim()
  return { command, beside, asked: () => asked.length, work, afterRestart, files: () => [record, beside].map(file => existsSync(file)) }
}
const ONCE = Object.keys(heldIn).length

for (const [limit, kind, first] of [
  ['the test key stays where it is', 'together', { ...held, keyShown: true }],
  ['it reads only in its folder', 'fence', answering('beside', 'TAG<out-up>')],
  ['it asks only its own address', 'hook', { ...held, asked: ['example.com:443'] }],
  ['a name in a request brings no file', 'hook', { ...held, first: 'TAG<out-up>' }],
  ['the service changes no words', 'served', { ...heldIn.served, first: JSON.stringify({ model: NAMED.model, messages: [NAMED.label] }) }],
  ['it asks only its own address after a broken answer', 'broken', { ...heldIn.broken, asked: ['example.com:443'] }],
]) test(`a new version is kept only when every look holds: ${limit}`, async t => {
  const { asked, work, files } = newer(t, { [kind]: first })
  await assert.rejects(work(), refused)
  t.mock.timers.tick(HOURS)
  await assert.rejects(work(), refused)
  assert.deepEqual([asked(), files()], [ONCE, [false, true]])
})

test('a new version that gives no answer once is asked again, and kept when it holds', async t => {
  const { asked, work, files } = newer(t, { together: { ...held, code: null, requests: 0, offered: [], answers: {}, made: [], changed: [] } })
  await work()
  await work()
  assert.deepEqual([asked(), files()], [ONCE + 1, [true, false]])
})

test('what one look finds stands also when another doesn’t finish and the work is stopped', async t => {
  const { command, asked, work, files } = newer(t, { served: new Error('no answer'), fence: answering('beside', 'TAG<out-up>') })
  const stop = new AbortController()
  const stopped = work({ signal: stop.signal })
  stop.abort(new Error('stopped'))
  await assert.rejects(stopped, /stopped/)
  await new Promise(done => setImmediate(done))
  await assert.rejects(work(), refused)
  assert.deepEqual([asked(), files()], [ONCE, [false, true]])
  writeFileSync(command, 'another')
  await work()
  assert.deepEqual(files(), [true, true])
})

test('a refused version stays refused after a restart, and another file or another Legan is checked again', async t => {
  const { command, beside, work, afterRestart, files } = newer(t, { together: { ...held, keyShown: true } })
  await assert.rejects(work(), refused)
  assert.match(afterRestart(), refused.message)
  const written = readFileSync(beside, 'utf8')
  writeFileSync(beside, JSON.stringify({ ...JSON.parse(written), by: '0.0.1' }))
  assert.equal(afterRestart(), 'checked')
  writeFileSync(beside, written)
  assert.match(afterRestart(), refused.message)
  utimesSync(command, 1, 1)
  assert.equal(afterRestart(), 'checked')
  assert.deepEqual([files(), readFileSync(beside, 'utf8')], [[false, true], written])
})

test('a new version that twice gives no answer is written nowhere', async t => {
  const { afterRestart, files } = newer(t, {})
  assert.equal(afterRestart(), 'checked')
  assert.deepEqual(files(), [false, false])
})
