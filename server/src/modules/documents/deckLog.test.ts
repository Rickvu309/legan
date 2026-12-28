import assert from 'node:assert/strict'
import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process'
import { test, type TestContext } from 'node:test'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { documents } from './index.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const ACCOUNT = { agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }
const SIGN = 'zqxv'
const PHRASES = ['zqxv7f3a', 'zqxv8b2c owes 40', 'zqxv9d1e "said"\nzqxv5c4b']
const ALL = PHRASES.join(' ')

async function withRuns(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => ((handle = use(machines)), {}) }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  t.after(() => platform.close())
  assert.ok(handle)
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const { code } = await handle.createPairingCode(browser.accountId)
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
  const runner = { authorization: `Bearer ${((await paired.json()) as { token: string }).token}`, 'content-type': 'application/json' }
  const claimed = async (sessionId: string) => {
    await app.request('/api/runs', { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: `ask-${sessionId}`, sessionId, message: 'Make slides', agent: 'claude' }) })
    const polled = await app.request('/api/runner/poll', { method: 'POST', headers: runner, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, accounts: [ACCOUNT] }) })
    const run = ((await polled.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : []))[0]
    assert.ok(run?.tools)
    return { id: run.id, leaseToken: run.leaseToken, token: run.tools.token }
  }
  return { app, platform, browser, runner, claimed }
}

test('words of a person that a deck tool is given stay out of the log', { timeout: 60_000 }, async t => {
  const { app, platform, claimed } = await withRuns(t)
  const { token } = await claimed('ses-deck')
  const say = async (body: string) => {
    const response = await app.request('/api/decks/tools', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body })
    return response.text()
  }
  const call = (name: string, args: object = {}) => say(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))
  const logged = () => platform.logs.filter(line => JSON.stringify(line).includes(SIGN)).map(line => line['event'])

  const deck = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state'))?.[1]
  const execute = (script: string) => call('airdesign_execute', { deck, script })

  await t.test('in a call that is not well formed', async () => {
    platform.logs.length = 0
    for (const phrase of PHRASES) {
      await say(phrase)
      await say(`{"text": ${phrase}}`)
      await say(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"airdesign_execute","arguments":{"script":"${phrase}`)
    }
    assert.deepEqual(logged(), [])
  })
  await t.test('in the text of a slide', async () => {
    platform.logs.length = 0
    for (const phrase of PHRASES) await execute(`update({ target: "s:4", text: ${JSON.stringify(`No screenshot of the bill: ${phrase}`)} })`)
    await execute('update({ target: "s:3", name: "Bill" })')
    await call('airdesign_get_app_state')
    assert.deepEqual(logged(), [])
  })
  await t.test('in the name of a tool or of a method', async () => {
    platform.logs.length = 0
    for (const phrase of PHRASES) {
      await call(phrase)
      await say(JSON.stringify({ jsonrpc: '2.0', id: 1, method: phrase }))
    }
    assert.deepEqual(logged(), [])
  })
  await t.test('in the words of a script that fails', async () => {
    platform.logs.length = 0
    for (const phrase of PHRASES) assert.match(await execute(`throw new Error(${JSON.stringify(`No screenshot of the bill: ${phrase}`)})`), new RegExp(phrase.slice(0, 8)), 'the agent gets the text')
    await execute(PHRASES[0] ?? '')
    assert.ok(platform.logs.some(line => line['event'] === 'decks.no_picture'))
    assert.deepEqual(logged(), [])
  })
})

const FAILS = `
const said = ${JSON.stringify(ALL)}
const fails = n => ({ n, reply: { op: 'failed', reason: 'Unexpected token in ' + said } })
const { writeSync } = require('node:fs')
let held = Buffer.alloc(0)
process.stdin.on('data', chunk => {
  held = Buffer.concat([held, chunk])
  while (held.length >= 9 && held.length >= 9 + held.readUInt32LE(0)) {
    const { n } = JSON.parse(held.toString('utf8', 9, 9 + held.readUInt32LE(4)))
    held = held.subarray(9 + held.readUInt32LE(0))
    const text = Buffer.from(JSON.stringify(fails(n)))
    const head = Buffer.alloc(9, 255)
    head.writeUInt32LE(text.length, 0)
    head.writeUInt32LE(text.length, 4)
    if (n) writeSync(3, Buffer.concat([head, text]))
  }
})
process.stdin.on('close', () => process.exit(0))
`

test('words in the error of a deck process stay out of the log and out of every stored row', { timeout: 60_000 }, async t => {
  const { spawn } = childProcess
  const started: ChildProcess[] = []
  let isFailing = false
  const kept = (child: ChildProcess) => (started.push(child), child)
  t.mock.method(childProcess, 'spawn', (command: string, args: readonly string[], options: SpawnOptions) => {
    if (!args.some(word => word.endsWith('engine-worker.ts'))) return spawn(command, args, options)
    return kept(isFailing ? spawn(process.execPath, ['-e', FAILS], options) : spawn(command, args, options))
  })
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
  const { app, platform, browser, runner, claimed } = await withRuns(t)
  const post = (path: string, headers: Record<string, string>, body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })
  const call = (token: string, name: string, args: object = {}) =>
    post('/api/decks/tools', { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const drawn = async (sessionId: string) => {
    const run = await claimed(sessionId)
    const deck = /deck\\":\s*\\"([\w-]+)/.exec(await (await call(run.token, 'airdesign_get_app_state')).text())?.[1]
    const change = () => call(run.token, 'airdesign_execute', { deck, script: 'update({ target: "s:4", text: "Q1" })' })
    assert.equal((await change()).status, 200)
    const finish = async () => {
      await post(`/api/runner/runs/${run.id}/events`, runner, { leaseToken: run.leaseToken, events: [{ seq: 1, type: 'done', text: 'Done.', files: [] }] })
      await platform.outbox.drain()
    }
    return { run, change, finish }
  }
  const first = await drawn('ses-first')
  await first.finish()
  const second = await drawn('ses-second')
  const file = () => app.request(`/api/documents/deck-${first.run.id}/export?format=pdf`, { headers: browser.headers })
  assert.equal((await file()).status, 200)

  isFailing = true
  for (const child of started.splice(0)) child.kill('SIGKILL')
  await new Promise(resolve => setTimeout(resolve, 300))
  platform.logs.length = 0
  assert.match(await (await second.change()).text(), /That change could not be made/)
  assert.equal((await file()).status, 503)
  assert.equal((await app.request(`/api/documents/deck-${first.run.id}/slides`, { headers: browser.headers })).status >= 500, true)
  await second.finish()

  assert.ok(platform.logs.some(line => line['event'] === 'decks.call_failed') && platform.logs.some(line => line['event'] === 'documents.file_not_made'))
  const { rows: tables } = await platform.db.query<{ name: string }>(`select format('%I.%I', table_schema, table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`)
  const holding = []
  let errors = 0
  for (const { name } of tables) {
    const { rows } = await platform.db.query<{ found: boolean; errors: number }>(`select coalesce(bool_or(each::text like $1), false) as found, (count(*) filter (where each::text like $2))::int as errors from ${name} each`, [`%${SIGN}%`, '%The deck engine failed%'])
    if (rows[0]?.found) holding.push(name)
    errors += rows[0]?.errors ?? 0
  }
  assert.ok(errors > 0, 'the end of the run leaves a stored error')
  assert.deepEqual({ log: [...new Set(platform.logs.filter(line => JSON.stringify(line).includes(SIGN)).map(line => line['event']))], holding }, { log: [], holding: [] })
})
