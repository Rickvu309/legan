import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { Hub, HubUse } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold } from '../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { runs, type RunsHandle, type RunView } from './index.ts'

const RUNNER = new URL('../../../../runner/cli.mjs', import.meta.url)
const CLI = RUNNER.pathname
const PROVIDER_KEY = 'made-up-provider-key'
const TOKENS = 12
const LOOK_EVERY_MS = 50
const STEPS = new URL('../../../../remote-out/', import.meta.url).pathname
function tell(line: string) {
  mkdirSync(STEPS, { recursive: true })
  appendFileSync(join(STEPS, 'steps.txt'), `${line}\n`)
}
const MINUTE_S = 60
const PEOPLE = { '127.0.0.1': 8, '127.0.0.2': 7 }

const CLAUDE = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log('{"loggedIn":false}'); process.exit(1) }
const given = process.argv[process.argv.indexOf('--settings') + 1]
const own = JSON.parse(given.startsWith('{') ? given : fs.readFileSync(given, 'utf8'))
const key = own.apiKeyHelper && require('node:child_process').execSync(own.apiKeyHelper, { encoding: 'utf8' }).trim()
const out = message => console.log(JSON.stringify(message))
process.stdin.resume().on('end', async () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'made-up', apiKeySource: key ? 'apiKeyHelper' : 'none' })
  const answer = await fetch(own.env.ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: '{"model":"made-up"}' })
  const text = await answer.text()
  out({ type: 'result', subtype: 'success', is_error: !answer.ok, result: answer.ok ? 'Done.' : 'API Error: ' + answer.status + ' ' + text })
  process.exitCode = answer.ok ? 0 : 1
})`

const at = (one: { address(): AddressInfo | string | null }) => `http://127.0.0.1:${(one.address() as AddressInfo).port}`

const clockOf = (file: string) => `--import=data:text/javascript,${encodeURIComponent(`import { readFileSync } from 'node:fs'
const { now } = Date
Date.now = () => { try { return now() + (Number(readFileSync(${JSON.stringify(file)}, 'utf8')) || 0) * 1000 } catch { return now() } }`)}`

const JOIN = `import { PassThrough, Readable } from 'node:stream'
import { legan } from ${JSON.stringify(new URL('home.mjs', RUNNER).href)}
import { hubCommand } from ${JSON.stringify(new URL('hub-command.mjs', RUNNER).href)}
const people = ${JSON.stringify(PEOPLE)}
const network = {
  allowed: address => address.startsWith('127.'), held: address => address === '127.0.0.1', address: async () => '127.0.0.1',
  whois: async address => ({ id: 'device-' + address, user: String(people[address]), tagged: false, routes: [], addresses: [address] }),
}
const input = Readable.from(['yes\\n', process.env.CODE + '\\n'])
process.exitCode = await hubCommand(legan(), ['join'], line => console.log(line), { network, input, output: new PassThrough().resume() })`

async function joinWith(home: string, code: string) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', JOIN], { env: { PATH: process.env['PATH'] ?? '', HOME: home, LEGAN_HOME: home, CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += String(chunk) })
  assert.equal((await once(child, 'close'))[0], 0, said)
}

test('a hub that hears nothing from Legan for 60 minutes lets a teammate’s work wait, and it goes on by itself with Legan’s next answer', { skip: process.platform !== 'linux' && 'only Linux has all of 127.0.0.0/8', timeout: 240_000 }, async t => {
  let opened: { runs: RunsHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      opened = { runs: use(runs), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe], { loopbackProxies: true, hub: { mode: 'on' }, start: new Date() })
  setPollHold(platform, 1000)
  let silentFor: string | null = null
  let turnedAway = 0
  const server = serve({
    fetch: async (request: Request) => {
      if (!silentFor || request.headers.get('authorization') !== silentFor) return app.fetch(request)
      turnedAway++
      return new Response(null, { status: 503 })
    },
    port: 0, hostname: '127.0.0.1',
  })
  const provider = createServer((req, res) => {
    asked.push(req.headers)
    req.resume().on('end', () => res.end(JSON.stringify({ type: 'message', model: 'made-up', stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: TOKENS - 5 } })))
  }).listen(0, '127.0.0.1')
  const asked: object[] = []
  await Promise.all([once(server, 'listening'), once(provider, 'listening')])
  const dir = mkdtempSync(join(tmpdir(), 'legan-guest-'))
  const children = new Set<ReturnType<typeof spawn>>()
  const stop = async (child: ReturnType<typeof spawn>) => {
    if (!children.has(child)) return
    const closed = once(child, 'close')
    child.kill('SIGTERM')
    await closed
  }
  t.after(async () => {
    await Promise.all([...children].map(stop))
    if ('closeAllConnections' in server) server.closeAllConnections()
    provider.closeAllConnections()
    await Promise.all([server, provider].map(one => new Promise(resolve => one.close(resolve))))
    await platform.close()
    rmSync(dir, { recursive: true, force: true })
  })
  if (!opened) throw new Error('runs did not start')
  const { runs: handle, records } = opened

  let output = ''
  const began = performance.now()
  async function until<T>(read: () => Promise<T | null | undefined | false>, label: string): Promise<T> {
    const from = performance.now()
    for (const end = performance.now() + 60_000; performance.now() < end; await new Promise(ok => setTimeout(ok, LOOK_EVERY_MS))) {
      platform.clock.advance(LOOK_EVERY_MS)
      const found = await read()
      if (found) { tell(`STEP ${label} took ${Math.round(performance.now() - from)} ms, ended at ${Math.round(performance.now() - began)} ms`); return found }
    }
    throw new Error(`Timed out waiting for ${label}. The runners said:\n${output}`)
  }

  async function computer(name: string, address: keyof typeof PEOPLE) {
    const browser = await testSignIn(app, platform)
    const own = join(dir, name)
    mkdirSync(own)
    const program = (file: string, script: string) => {
      writeFileSync(join(own, file), `#!${process.execPath}\n${script}`)
      chmodSync(join(own, file), 0o755)
      return join(own, file)
    }
    const status = { BackendState: 'Running', Self: { HostName: name, TailscaleIPs: [address] }, CurrentTailnet: { StableID: `network-${PEOPLE[address]}` }, Peer: {} }
    const tailscale = program('tailscale', `const [action, , ip] = process.argv.slice(2)
const people = ${JSON.stringify(PEOPLE)}
if (action === 'whois') console.log(JSON.stringify({ Node: { StableID: 'device-' + ip, ComputedName: 'computer-' + people[ip], User: people[ip], Addresses: [ip + '/32'], AllowedIPs: [ip + '/32'] } }))
else console.log(action === 'get' ? 'false' : ${JSON.stringify(JSON.stringify(status))})`)
    const env = { PATH: process.env['PATH'] ?? '', HOME: own, LEGAN_HOME: join(own, 'home'), LEGAN_CLAUDE: program('claude', CLAUDE), LEGAN_CODEX: join(own, 'none'), LEGAN_TAILSCALE: tailscale, NODE_OPTIONS: clockOf(join(own, 'clock')) }
    const legan = (args: string[]) => {
      const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += String(chunk); output += String(chunk) })
      children.add(child)
      child.on('close', () => children.delete(child))
      return { child, said: async () => { assert.equal((await once(child, 'close'))[0], 0, output); return said } }
    }
    const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
    await legan(['pair', code, '--server', at(server), '--name', name]).said()
    const home = join(own, 'home')
    const { machineId, token } = JSON.parse(readFileSync(join(home, 'runner.json'), 'utf8')) as { machineId: string; token: string }
    legan(['start'])
    const shown = async <Shown extends object>(collection: string) => (await records.list(browser.accountId, collection)).flatMap(({ data }) => (data ? [data as Shown] : []))
    const later = (minutes: number) => writeFileSync(join(own, 'clock'), String(minutes * MINUTE_S))
    return { browser, home, machineId, token, legan, shown, later }
  }
  const [desktop, laptop] = [await computer('Desktop', '127.0.0.2'), await computer('Laptop', '127.0.0.1')]

  const folder = join(desktop.home, 'hub')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'hub.json'), JSON.stringify({ on: true, port: 24_000 + Math.floor(Math.random() * 8000), owner: 'Tuấn' }))
  writeFileSync(join(folder, 'accounts.json'), JSON.stringify({ accounts: [{ id: 'one', kind: 'key', label: 'Work key', form: 'anthropic', address: at(provider), key: PROVIDER_KEY, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }] }))
  desktop.legan(['hub', 'service'])
  const hub = async () => (await desktop.shown<Hub>('hubs'))[0]
  const guest = async () => (await hub())?.guests?.[0]
  const use = async () => (await laptop.shown<HubUse>('hubUses'))[0]
  await until(async () => (await hub())?.on, 'the hub')

  const [code] = /lgi_[\w-]+/.exec(await desktop.legan(['hub', 'invite', 'Lan']).said()) ?? []
  assert.ok(code, output)
  await joinWith(laptop.home, code)
  const { join: mark } = JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { join: string }
  await until(async () => (await use())?.state === 'answers', 'the teammate’s own account to know the hub')
  await until(guest, 'the owner to see the teammate')

  let sent = 0
  const start = async () => {
    const res = await app.request('/api/runs', { method: 'POST', headers: laptop.browser.headers, body: JSON.stringify({ requestId: `job-${++sent}`, sessionId: `ses-${sent}`, agent: 'claude', message: 'Write a note.', pick: { source: `claude/hub/${mark}` } }) })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { run: RunView }).run.id
  }
  const now = (id: RunView['id']) => handle.get(laptop.browser.accountId, id)
  const ended = (id: RunView['id']) => until(async () => { const run = await now(id); return run && ['done', 'failed'].includes(run.state) && run }, `the end of ${id}`)
  const served = async (id: RunView['id'], count: number) => {
    const run = await ended(id)
    assert.deepEqual([run.state, asked.length], ['done', count], run.error ?? output)
  }

  await served(await start(), 1)

  silentFor = `Bearer ${desktop.token}`
  await until(async () => turnedAway > 0, 'the hub’s computer to get no answer')
  desktop.later(50)
  await served(await start(), 2)

  desktop.later(61)
  const cut = await ended(await start())
  assert.deepEqual([cut.state, cut.reason, asked.length], ['failed', 'hub_off', 2], cut.error ?? '')
  const waiting = await start()
  const held = await until(async () => { const run = await now(waiting); return run?.queuedCause && run }, 'the reason to wait')
  assert.deepEqual([held.state, held.queuedCause, held.queuedReason], ['queued', 'hub_off', 'Tuấn’s hub doesn’t answer. Ask its owner to check that its computer is awake and the hub is on, and the work begins.'])
  assert.match(readFileSync(join(desktop.home, 'hub.log'), 'utf8'), /has not heard from Legan for 60 minutes/)
  assert.equal(asked.length, 2)

  silentFor = null
  const from = performance.now()
  let answers = 0
  const look = async () => {
    const one = await use()
    if (one?.state === 'answers' && !answers) answers = performance.now() - from
  }
  const seen = setInterval(() => void look(), 100)
  await served(waiting, 3).finally(() => { clearInterval(seen); tell(`LAST STEP ${Math.round(performance.now() - from)} ms, the laptop reported the hub after ${Math.round(answers)} ms`) })
})
