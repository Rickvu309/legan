import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { decks } from './index.ts'
import { Helper } from './sandbox.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const ACCOUNT = { agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }
const TOO_LARGE = 'That change was too large for the slide tools, so it was not made. The deck is as it was before it. Make the change in smaller steps, with fewer slides or screenshots at a time.'

async function working() {
  let computers: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      computers = use(machines)
      use(decks).targets(async () => ({ deck: null, title: 'Deck' }))
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, probe])
  after(() => platform.close())
  if (!computers) throw new Error('the modules did not start')
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const { code } = await computers.createPairingCode(person.accountId)
  const json = { 'content-type': 'application/json' }
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: json, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
  const runner = { ...json, authorization: `Bearer ${((await paired.json()) as { token: string }).token}` }
  const asked = await app.request('/api/runs', { method: 'POST', headers: person.headers, body: JSON.stringify({ requestId: 'ask-1', sessionId: 'ses-deck', message: 'Make slides about the first quarter', agent: 'claude' }) })
  assert.equal(asked.status, 200, await asked.clone().text())
  const polled = await app.request('/api/runner/poll', { method: 'POST', headers: runner, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, accounts: [ACCOUNT] }) })
  const [spec] = ((await polled.json()) as { commands: RunnerCommand[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.ok(spec?.tools, 'the run was given no deck tools')
  const headers = { ...json, authorization: `Bearer ${spec.tools.token}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
  const look = () => app.request('/api/decks/tools', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'airdesign_get_app_state', arguments: {} } }) })
  const lines = () => platform.logs.filter(log => log['runId'] === spec.id && ['decks.process_ended', 'decks.call_failed'].includes(String(log['event'])))
  return { look, lines }
}

test('an agent whose change passes a limit reads that it was too large and what to do, and its next change goes on', { timeout: 60_000 }, async t => {
  const { look, lines } = await working()
  for (const limit of ['message', 'text', 'waiting', 'from_painter']) {
    const sending = t.mock.method(Helper.prototype, 'send', function (this: Helper) { this.emit('error', new Error(`over_${limit}_24000013`)) })
    const res = await look()
    sending.mock.restore()
    assert.deepEqual([res.status, await res.json()], [200, { jsonrpc: '2.0', id: 1, result: { resultType: 'complete', content: [{ type: 'text', text: TOO_LARGE }], isError: true } }])
    assert.deepEqual(lines().slice(-2).map(log => [log['event'], log['reason'], log['size']]), [['decks.process_ended', `over_${limit}`, 24_000_013], ['decks.call_failed', `over_${limit}`, 24_000_013]])
    const next = await look()
    assert.deepEqual([next.status, (await next.text()).includes('"isError":true')], [200, false])
  }
})
