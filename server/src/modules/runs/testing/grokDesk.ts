import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { AgentAccount } from '../../../../../shared/index.ts'
import type { Module } from '../../../platform/index.ts'
import { ENDS_WITH_TEST, NO_MIGRATIONS, testApp, waitFor } from '../../../platform/testing/index.ts'
import { files } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { runs, type RunsHandle, type RunView } from '../index.ts'

const CLI = new URL('../../../../../runner/cli.mjs', import.meta.url).pathname
const PAGE = { 'x-legan-agents': 'claude,codex,grok' }
const LOG = 'CmkSZxJlYg5ncm9rX2NvZGUuYXV0aDIZCgd1c2VyLmlkEg4KDG1hZGUtdXAtdXNlcjIZCgd0ZWFtLmlkEg4KDG1hZGUtdXAtdGVhbTIdCgthdXRoX21ldGhvZBIOCgxjYWNoZWRfdG9rZW4='
export const MINUTE = 60_000
const WIDE = { timeoutMs: 90_000, intervalMs: 50 }

const aheadBy = (file: string) => `--import=data:text/javascript,${encodeURIComponent(`import { existsSync, readFileSync } from 'node:fs'; const real = performance.now.bind(performance); performance.now = () => real() + (existsSync(${JSON.stringify(file)}) ? Number(readFileSync(${JSON.stringify(file)}, 'utf8')) : 0)`)}`

const grokScript = (quiet: string, asked: string) => `#!${process.execPath}
const { appendFileSync, existsSync, writeFileSync } = require('node:fs')
function run() {
  const at = process.argv.indexOf('-s')
  const out = event => console.log(JSON.stringify(event))
  out({ type: 'available_commands', tools: ['read_file', 'write'], commands: ['compact'] })
  out({ type: 'text', data: 'Hello.' })
  out({ type: 'end', stopReason: 'end_turn', sessionId: process.argv[at + 1], requestId: 'r', cwd: process.cwd(), usage: { input_tokens: 6, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, num_turns: 1 })
}
const say = (id, more) => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...more }))
if (process.argv.includes('--version')) console.log('grok 1.0.121 (0000000)')
else if (process.argv[2] === 'models') console.log('You are logged in with grok.com.')
else if (process.argv[2] === 'inspect') console.log(JSON.stringify({ grokVersion: '1.0.121', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }], permissions: { enforced: [] } }))
else if (process.argv[2] !== 'agent') {
  let prompt = ''
  process.stdin.on('data', chunk => { prompt += chunk }).on('end', () => {
    if (!prompt.includes('Write the report.')) return run()
    writeFileSync('report.md', '# Report\\n')
    setTimeout(run, 3000)
  })
}
else if (appendFileSync(${JSON.stringify(asked)}, '.') === undefined) require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (existsSync(${JSON.stringify(quiet)})) return say(id, { error: { code: -1, message: 'no' } })
  if (method === 'initialize') return say(id, { result: { protocolVersion: 1, authMethods: [{ id: 'cached_token' }, { id: 'grok.com' }] } })
  if (method !== 'authenticate') return
  say(id, { result: { _meta: { team_id: 'made-up-team', is_team_principal: false, is_organization_principal: false } } })
  const [name, value] = process.env.OTEL_EXPORTER_OTLP_HEADERS.split('=')
  fetch(process.env.OTEL_EXPORTER_OTLP_ENDPOINT + '/v1/logs', { method: 'POST', headers: { [name]: value }, body: Buffer.from('${LOG}', 'base64') }).catch(() => {})
})
`

export async function grokDesk(t: TestContext) {
  let handles: { machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { machines: use(machines), records: use(workspace), runs: use(runs) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe], { grokBuild: 'open' })
  setPollHold(platform, 200)
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-unchecked-'))
  const children: ReturnType<typeof spawn>[] = []
  let output = ''
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL')
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const [quiet, asked, ahead, grok, signIn] = [join(dir, 'quiet'), join(dir, 'asked'), join(dir, 'ahead'), join(dir, 'grok'), join(dir, 'sign-in', 'auth.json')]
  writeFileSync(grok, grokScript(quiet, asked))
  chmodSync(grok, 0o755)
  mkdirSync(join(dir, 'sign-in'))
  const renew = (turn: number) => {
    writeFileSync(`${signIn}.new`, JSON.stringify({ turn }))
    renameSync(`${signIn}.new`, signIn)
  }
  renew(0)
  const env = { ...ENDS_WITH_TEST, NODE_OPTIONS: `${ENDS_WITH_TEST.NODE_OPTIONS} ${aheadBy(ahead)}`, PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: join(dir, 'no-claude'), LEGAN_CODEX: join(dir, 'no-codex'), LEGAN_GROK: grok, GROK_AUTH_PATH: signIn }
  const cli = (args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (output += String(chunk)))
    return child
  }
  const person = await testSignIn(app, platform)
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: person.headers })).json()) as { code: string }
  const [paired] = (await once(cli(['pair', code, '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--name', 'Desk']), 'close')) as [number]
  assert.equal(paired, 0, output)
  cli(['start'])

  const program = async () => (await handles?.machines.list(person.accountId))?.[0]?.agents.find(({ id }) => id === 'grok')
  const account = async () => {
    const accounts = (await handles?.records.snapshot(person.accountId))?.records.flatMap(r => (r.collection === 'agentAccounts' ? [r.data as Omit<AgentAccount, 'id'>] : []))
    const own = accounts?.find(({ agent }) => agent === 'grok')
    return own && [own.state, own.method, own.source, own.label]
  }
  const send = async (message = 'Say hello.') => {
    const res = await app.request('/api/runs', { method: 'POST', headers: { ...person.headers, ...PAGE }, body: JSON.stringify({ requestId: 'unanswered-1', sessionId: 'ses-unanswered', message, pick: { agent: 'grok', chosen: true } }) })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { run: RunView }).run
  }
  const looks = () => readFileSync(asked, 'utf8').length
  const moves = (ms: number) => {
    writeFileSync(`${ahead}.new`, String(ms))
    renameSync(`${ahead}.new`, ahead)
    return { ms, at: performance.now(), looks: looks() }
  }
  const seen = { ...WIDE, seen: () => output.slice(-1500) }

  await waitFor('Grok Build on the computer', async () => !!(await program()), seen)
  if ((await program())?.problem === 'sandbox') return void t.skip('this computer has no safety sandbox')
  await waitFor('the account', async () => (await account())?.[0] === 'ready' && !(await program())?.problem, seen)
  const run = async (id: RunView['id']) => (await handles?.runs.get(person.accountId, id)) ?? null
  const later = async (what: string, id: RunView['id'], check: () => boolean | Promise<boolean>) => {
    let last: RunView | null = null
    await waitFor(what, async () => {
      platform.clock.advance(WIDE.intervalMs)
      last = await run(id)
      return check()
    }, { ...WIDE, seen: () => `${seen.seen()}\nThe work: ${JSON.stringify([last?.state, last?.queuedReason, last?.claimedAt])}` })
  }
  const read = async (id: string) => (await app.request(`/api/files/${id}`, { headers: person.headers })).text()
  return { platform, program, account, send, run, later, read, written: () => readdirSync(join(dir, 'home', 'tasks'), { recursive: true }).some(name => String(name).endsWith('report.md')), sweep: async () => handles?.runs.sweep(), quiet, renew, looks, moves, seen, output: () => output }
}
