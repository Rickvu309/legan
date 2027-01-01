import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import type { AccountId, MachineId, Module } from '../../../platform/index.ts'
import { ENDS_WITH_TEST, NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { files } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { runs } from '../index.ts'

const CLI = new URL('../../../../../runner/cli.mjs', import.meta.url).pathname
const ONE_WAY_MS = 50
export const NETWORK_MS: number = ONE_WAY_MS * 2

type Options = { script: string; more?: readonly Module[]; options?: TestPlatformOptions }

export type RealRunner<Line> = {
  app: Awaited<ReturnType<typeof testApp>>['app']
  platform: Awaited<ReturnType<typeof testApp>>['platform']
  me: AccountId
  headers: Record<string, string>
  post<T>(path: string, body?: object): Promise<T>
  restarts(): Promise<void>
  lines(): ({ at: number } & Line)[]
  said(what: string): () => string
  records: WorkspaceHandle
  machine: MachineId
}

const agentProgram = (log: string, body: string): string => `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
const out = m => console.log(JSON.stringify(m))
const note = line => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ at: Date.now(), ...line }) + '\\n')
const say = text => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
const begin = id => out({ type: 'system', subtype: 'init', session_id: id, model: 'claude-haiku-5-5' })
const end = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 900 })
const hears = work => {
  let rest = ''
  let last = Promise.resolve()
  process.stdin.on('data', data => {
    const lines = (rest + data).split('\\n')
    rest = lines.pop()
    for (const line of lines) {
      const { type, uuid, message } = JSON.parse(line)
      if (type !== 'user') continue
      last = last.then(() => work(message.content[0].text, () => out({ type: 'user', isReplay: true, uuid, message }), uuid))
    }
  }).on('end', () => last.then(() => process.exit(0)))
}
${body}
`

export async function until<T>(look: () => Promise<T | null | false | undefined> | T | null | false | undefined, label: () => string, ms = 30_000): Promise<T> {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(20)) {
    const found = await look()
    if (found) return found
  }
  throw new Error(`Timed out waiting for ${label()}`)
}

export async function realRunner<Line extends object>(t: TestContext, { script, more = [], options = {} }: Options): Promise<RealRunner<Line>> {
  let h: { machines: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { h = { machines: use(machines), records: use(workspace) }; return {} } }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, ...more, probe], { messagesNow: true, ...options })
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
  const [claude, log] = [join(dir, 'claude'), join(dir, 'log')]
  writeFileSync(claude, agentProgram(log, script))
  chmodSync(claude, 0o755)
  const env = { ...ENDS_WITH_TEST, PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(dir, 'no-codex'), LEGAN_GROK: join(dir, 'no-grok') }
  let output = ''
  const cli = (...args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
    return once(child, 'close')
  }
  const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { at: number } & Line) : [])
  const said = (what: string) => () => `${what}. The agents noted:\n${lines().map(line => JSON.stringify(line).slice(0, 600)).join('\n')}\nThe runner said last:\n${output.split('\n').slice(-15).join('\n')}`
  const { accountId: me, headers } = await testSignIn(app, platform)
  const post = async <T>(path: string, body?: object): Promise<T> => {
    const res = await app.request(path, { method: 'POST', headers, ...(body && { body: JSON.stringify(body) }) })
    assert.equal(res.status, 200, await res.clone().text())
    return await res.json() as T
  }
  const { code } = await post<{ code: string }>('/api/machines/pairing')
  const [exit] = await cli('pair', code, '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--name', 'CI computer')
  assert.equal(exit, 0, output)
  platform.outbox.start()
  setPollHold(platform, 1000)
  let running = cli('start')
  await until(async () => (await h!.machines.list(me))[0]?.lookedAt, said('the runner to look at the computer'))
  setPollHold(platform, 25_000)
  const restarts = async () => {
    children.at(-1)!.kill('SIGKILL')
    await running
    running = cli('start')
  }
  return { app, platform, me, headers, post, restarts, lines, said, records: h!.records, machine: (await h!.machines.list(me))[0]!.id }
}
