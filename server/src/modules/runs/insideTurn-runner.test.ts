import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { ENDS_WITH_TEST, NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { runs, type RunView } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const ONE_WAY_MS = 50
const MESSAGES = ['One', 'Two', 'Three', 'Four', 'Five']
const SOON_MS = 2_000

const agentScript = (heard: string) => `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
const say = text => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
let rest = ''
let count = 0
process.stdin.on('data', data => {
  const lines = (rest + data).split('\\n')
  rest = lines.pop()
  for (const line of lines) {
    const { type, uuid, message } = JSON.parse(line)
    if (type !== 'user') continue
    fs.appendFileSync(${JSON.stringify(heard)}, JSON.stringify({ at: Date.now(), text: message.content[0].text }) + '\\n')
    if (!count) out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' })
    out({ type: 'user', isReplay: true, uuid, message })
    say('I read message ' + count + '.')
    if (count++ === ${MESSAGES.length}) out({ type: 'result', subtype: 'success', is_error: false, result: 'All read.', total_cost_usd: 0.001, duration_ms: 900 })
  }
}).on('end', () => process.exit(0))
`

async function until<T>(look: () => Promise<T | null | false | undefined> | T | null | false | undefined, label: () => string, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const found = await look()
    if (found) return found
  }
  throw new Error(`Timed out waiting for ${label()}`)
}

test('the real runner gives an agent each message while it works, soon after the person wrote it, and the turn ends once with all of them read', async t => {
  let h: { machines: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { h = { machines: use(machines), records: use(workspace) }; return {} } }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe], { messagesNow: true })
  const server = serve({ port: 0, hostname: '127.0.0.1', async fetch(...args: Parameters<typeof app.fetch>) {
    await sleep(ONE_WAY_MS)
    const answer = await app.fetch(...args)
    await sleep(ONE_WAY_MS)
    return answer
  } })
  await once(server, 'listening')
  const dir = mkdtempSync(join(tmpdir(), 'legan-messages-real-'))
  const children: Array<ReturnType<typeof spawn>> = []
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL')
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const [claude, heard] = [join(dir, 'claude'), join(dir, 'heard')]
  writeFileSync(claude, agentScript(heard))
  chmodSync(claude, 0o755)
  const env = { ...ENDS_WITH_TEST, PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(dir, 'no-codex'), LEGAN_GROK: join(dir, 'no-grok') }
  let output = ''
  const cli = (...args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
    return once(child, 'close')
  }
  const said = (what: string) => () => `${what}. The runner said last:\n${output.split('\n').slice(-15).join('\n')}`
  const { accountId: me, headers } = await testSignIn(app, platform)
  const post = async <T>(path: string, body?: object): Promise<T> => {
    const res = await app.request(path, { method: 'POST', headers, ...(body && { body: JSON.stringify(body) }) })
    assert.equal(res.status, 200, await res.clone().text())
    return await res.json() as T
  }
  const { code } = await post<{ code: string }>('/api/machines/pairing')
  const [exit] = await cli('pair', code, '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--name', 'CI computer')
  assert.equal(exit, 0, output)
  setPollHold(platform, 1000)
  void cli('start')
  await until(async () => (await h!.machines.list(me))[0]?.lookedAt, said('the runner to look at the computer'))
  setPollHold(platform, 25_000)

  const arrived = () => (existsSync(heard) ? readFileSync(heard, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { at: number; text: string }) : [])
  const sends = (message: string, n: number) => post<{ run?: RunView; waiting?: WaitingAnswer }>('/api/runs', { sessionId: 'ses-now', requestId: `now-${n}`, message, waits: true, now: true })
  const { run } = await sends('Go', 0)
  await until(() => arrived().length === 1, said('the agent to begin'))
  await until(async () => (await h!.records.get(me, 'agentRuns', run!.id))?.data?.['takesMessages'], said('the turn to take messages'))
  const waits: number[] = []
  for (const [i, message] of MESSAGES.entries()) {
    const from = Date.now()
    const { waiting } = await sends(message, i + 1)
    assert.equal(waiting?.state, 'handed', JSON.stringify(waiting))
    const { at, text } = await until(() => arrived()[i + 1], said(`the agent to hear “${message}”`))
    assert.ok(text.endsWith(message), text)
    waits.push(at - from)
  }
  const chat = async () => (await h!.records.get(me, 'agentSessions', 'ses-now'))?.data as unknown as AgentSession
  const session = await until(async () => {
    const now = await chat()
    return now.activities.some(({ type }) => type === 'response') && now
  }, said('the turn to end'))
  assert.deepEqual([session.line, session.activities.filter(({ type }) => type === 'prompt').map(({ body, inside }) => [body, !!inside])], [[], [['Go', false], ...MESSAGES.map(message => [message, true])]])
  await platform.outbox.drain()
  assert.equal((await chat()).activities.filter(({ type }) => type === 'response').length, 1)
  const median = waits.toSorted((a, b) => a - b)[Math.floor(waits.length / 2)]!
  t.diagnostic(`From the person to the agent with ${ONE_WAY_MS * 2} ms of network: ${waits.join(', ')} ms, median ${median} ms.`)
  assert.ok(median < SOON_MS, `${median} ms`)
})
