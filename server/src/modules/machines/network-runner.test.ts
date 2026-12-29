import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { AddressStates, OtherComputer, OtherComputers, OtherReason } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const SECRET = 'made-up-key-for-a-test'
const PRIVATE = ['tOWNNETWORK', 'owner@example.com', 'kestrel-net', 'phone-of-tuan', '203.0.113.9', SECRET]

async function listenAt(t: TestContext, host: string, act: RequestListener) {
  const one = createServer(act)
  one.listen(0, host)
  await once(one, 'listening')
  t.after(() => one.close())
  return `${host}:${(one.address() as AddressInfo).port}`
}

test('two real runners and the real server give the right reason for sharing off, Tailscale stopped, two networks, a hub that is off and Legan stopped, and check an address and the connection after a press', async t => {
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const handle = use(machines)
      handle.workSwitch(async () => null)
      handle.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { loopbackProxies: true, hub: { mode: 'on' } })
  setPollHold(platform, 300)
  type Ask = { type: string; check?: string }
  const polls: { named: string[]; given: Ask[] }[] = []
  const asked = (type: string) => [...new Set(polls.flatMap(poll => poll.given.flatMap(ask => (ask.type === type ? ask.check ?? [] : []))))]
  const lastAsked = (type: string) => asked(type).at(-1) ?? 'none'
  const naming = (...ids: string[]) => polls.filter(poll => ids.every(id => poll.named.includes(id)))
  let instead: string | null = null
  const tickets: string[] = []
  const fetch = async (req: Request) => {
    const { pathname } = new URL(req.url)
    const polled = pathname === '/api/runner/poll' ? ((await req.clone().json()) as { checking?: string[] }) : null
    const res = await app.fetch(req)
    if (polled) {
      const { commands = [] } = (await res.clone().json()) as { commands?: Ask[] }
      polls.push({ named: polled.checking ?? [], given: commands })
      return res
    }
    if (pathname !== '/api/runner/connections/start' || !res.ok) return res
    const started = (await res.json()) as { address: string; ticket: string }
    tickets.push(started.ticket)
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return Response.json({ ...started, address: instead ?? started.address }, { headers })
  }
  const server = serve({ fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-network-'))
  const children = new Set<ReturnType<typeof spawn>>()
  const stop = async (child: ReturnType<typeof spawn>) => {
    if (!children.has(child)) return
    const closed = once(child, 'close')
    child.kill('SIGTERM')
    try {
      await waitFor('the network runner to stop after SIGTERM', closed, { seen: () => output })
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  }
  t.after(async () => {
    await Promise.all([...children].map(stop))
    if ('closeAllConnections' in server) server.closeAllConnections()
    await waitFor('the test server to close', new Promise<void>(resolve => server.close(() => resolve())), { seen: () => output })
    await platform.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const browser = await testSignIn(app, platform)
  let output = ''

  async function computer(name: string, address: string) {
    const own = join(dir, name)
    mkdirSync(own)
    const program = (file: string, script: string) => {
      writeFileSync(join(own, file), `#!${process.execPath}\n${script}`)
      chmodSync(join(own, file), 0o755)
      return join(own, file)
    }
    const status = join(own, 'status.json')
    const claude = program('claude', `if (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')
else if (process.argv[3] === 'status') console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', subscriptionType: 'max', loginExpiresAt: null }))`)
    const tailscale = program('tailscale', `const [action, , ip] = process.argv.slice(2)
if (action === 'whois') console.log(JSON.stringify({ Node: { StableID: 'device-' + ip, User: 7, Addresses: [ip + '/32'], AllowedIPs: [ip + '/32'] } }))
else console.log(action === 'get' ? 'false' : require('node:fs').readFileSync(${JSON.stringify(status)}, 'utf8'))`)
    const says = (BackendState: string, network = 'tOWNNETWORK') => writeFileSync(status, JSON.stringify({
      BackendState, MagicDNSSuffix: 'kestrel-net.ts.net', Self: { HostName: name, TailscaleIPs: [address], CurAddr: '203.0.113.9:41641', KeyExpiry: '2099-01-01T00:00:00Z' },
      CurrentTailnet: { Name: 'owner@example.com', StableID: network }, Peer: { one: { HostName: 'phone-of-tuan' } },
    }))
    says('Running')
    const legan = (...args: string[]) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env['PATH'] ?? '', HOME: own, LEGAN_HOME: join(own, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(own, 'none'), LEGAN_GROK: join(own, 'no-grok'), LEGAN_TAILSCALE: tailscale }, stdio: ['ignore', 'pipe', 'pipe'] })
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (output += String(chunk)))
      children.add(child)
      child.on('close', () => children.delete(child))
      return child
    }
    const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
    assert.equal((await waitFor('the pair command to close', once(legan('pair', code, '--server', url, '--name', name), 'close'), { seen: () => output }))[0], 0, output)
    const { machineId } = JSON.parse(readFileSync(join(own, 'home/runner.json'), 'utf8')) as { machineId: string }
    let running = legan('start')
    return {
      machineId, says, legan, home: join(own, 'home'),
      stop: () => stop(running),
      async again() {
        await stop(running)
        running = legan('start')
      },
    }
  }

  const [laptop, desktop] = [await computer('Laptop', '127.0.0.1'), await computer('Desktop', '127.0.0.2')]
  const page = async () => (await (await app.request(`/api/machines/${laptop.machineId}/others`, { headers: browser.headers })).json()) as OtherComputers
  const line = async (): Promise<OtherComputer | undefined> => (await page()).others[0]
  const hubLine = async () => (await page()).hub
  const reaches = async (reason: OtherReason | null, on: OtherComputer['on'], read: () => Promise<OtherComputer | null | undefined> = line) => {
    let last: OtherComputer | null | undefined
    for (const end = Date.now() + 90_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) {
      last = await read()
      if (last?.reason !== reason || last.on !== on) continue
      return t.diagnostic(`${last.reason ?? 'none'}: ${last.text}`)
    }
    throw new Error(`Expected ${reason}, the page says ${last?.reason}: ${last?.text}. The runners said: ${output}`)
  }

  const connects = async (state: string, words: RegExp, address: string | null = null) => {
    instead = address
    const began = Date.now()
    const res = await app.request(`/api/machines/${laptop.machineId}/connections/${desktop.machineId}/check`, { method: 'POST', headers: { ...browser.headers, 'content-type': 'application/json' }, body: JSON.stringify({ way: 'accounts' }) })
    assert.equal(res.status, 202, await res.text())
    for (; Date.now() - began < 20_000; await new Promise(ok => setTimeout(ok, 50))) {
      const check = (await line())?.connection?.check
      if (!check || check.state === 'checking') continue
      assert.equal(check.state, state, `${check.text} ${output}`)
      assert.match(check.text, words)
      return t.diagnostic(`${state} in ${Date.now() - began} ms: ${check.text}`)
    }
    throw new Error(`No answer in 20 seconds. The runners said: ${output}`)
  }

  async function checks() {
    const heard: string[] = []
    const bothNamed = async () => {
      for (const end = Date.now() + 4000; naming(lastAsked('check'), lastAsked('connect')).length < 2 && Date.now() < end;) await new Promise(ok => setTimeout(ok, 50))
    }
    const model = createServer(async (req, res) => {
      heard.push(JSON.stringify([req.method, req.url, req.headers]))
      await bothNamed()
      res.writeHead(401).end()
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    t.after(() => model.close())
    const host = `127.0.0.1:${(model.address() as AddressInfo).port}`
    mkdirSync(join(laptop.home, 'sources'), { recursive: true })
    writeFileSync(join(laptop.home, 'sources/list.json'), JSON.stringify({ 'src-one': { agent: 'claude', name: 'Small model', address: `http://${host}/v1`, key: SECRET, model: null, rev: 1 } }))
    await laptop.again()
    const until = async (state?: string) => {
      for (const end = Date.now() + 40_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) {
        const res = await app.request(`/api/machines/${laptop.machineId}/addresses`, { headers: browser.headers })
        const [found] = ((await res.json()) as AddressStates).addresses
        if (found && found.check?.state === state) return found
      }
      throw new Error(`The page never said ${state}. The runners said: ${output}`)
    }
    const { source } = await until()
    assert.deepEqual(heard, [])
    const slow = await listenAt(t, '127.0.0.3', async (_, res) => {
      await bothNamed()
      res.writeHead(404).end()
    })
    const connected = connects('fails', /^Something else answers at Desktop’s address\./, slow)
    assert.equal((await app.request(`/api/machines/${laptop.machineId}/sources/${source}/check`, { method: 'POST', headers: browser.headers })).status, 202)
    const { check } = await until('answers')
    assert.equal(check?.text, `A server answers Laptop at ${host}. Legan sent it no key, so it doesn’t know if yours works.`)
    assert.deepEqual(heard, [JSON.stringify(['GET', '/v1', { host, connection: 'close' }])])
    await connected
    const [address, connection] = [lastAsked('check'), lastAsked('connect')]
    assert.ok(naming(address).length >= 2, 'the polls of a computer name the check of an address it is doing')
    assert.ok(naming(connection).length >= 2, 'the polls of a computer name the check of a connection it is doing')
    assert.ok(naming(address, connection).length >= 2, 'one poll names both kinds of check')
    const kinds = [asked('check'), asked('connect')]
    assert.deepEqual(kinds.map(ids => ids.length), [1, 7])
    for (const { named, given } of polls) {
      assert.deepEqual(named.filter(id => kinds.filter(ids => ids.includes(id)).length !== 1), [], 'a poll names only what this computer was asked, each as one kind')
      assert.deepEqual(given.filter(ask => ask.check && named.includes(ask.check)), [], 'a check that a poll names is not given out again')
    }
    t.diagnostic(`checked: ${check?.state}`)
  }

  async function hub() {
    const folder = join(desktop.home, 'hub')
    const port = 24_000 + Math.floor(Math.random() * 8000)
    const settings = (on: boolean) => writeFileSync(join(folder, 'hub.json'), JSON.stringify({ on, port }))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'accounts.json'), JSON.stringify({ accounts: [{ id: 'one', kind: 'key', label: 'Work key', form: 'anthropic', address: 'https://api.example.com', key: SECRET, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }] }))
    const turnOn = () => {
      settings(true)
      return desktop.legan('hub', 'service')
    }
    const service = turnOn()
    let status = 0
    for (const end = Date.now() + 40_000; status !== 200 && Date.now() < end; await new Promise(ok => setTimeout(ok, 200))) {
      status = (await app.request(`/api/machines/${laptop.machineId}/hub`, { method: 'PUT', headers: { ...browser.headers, 'content-type': 'application/json' }, body: JSON.stringify({ hub: desktop.machineId }) })).status
    }
    assert.equal(status, 200, output)
    await reaches(null, null, hubLine)
    const closed = once(service, 'close')
    settings(false)
    assert.equal((await waitFor('the hub service to close after being switched off', closed, { seen: () => output }))[0], 0, output)
    await reaches('hub_off', 'other', hubLine)
    const again = turnOn()
    await reaches(null, null, hubLine)
    await stop(again)
    await reaches('hub_off', 'other', hubLine)
  }

  async function connections() {
    const { rows: [holder] } = await platform.db.query<{ address: string }>("select proxy->>'address' as address from machines_computers where id = $1", [desktop.machineId])
    assert.ok(holder)
    const words: string[] = []
    const relay = await listenAt(t, '127.0.0.3', (req, res) => {
      const [host, port] = holder.address.split(':')
      request({ host, port, path: req.url, headers: { authorization: req.headers.authorization }, localAddress: '127.0.0.3', agent: false }, async far => {
        let body = ''
        for await (const piece of far) body += String(piece)
        words.push(body)
        res.writeHead(far.statusCode ?? 500).end(body)
      }).end()
    })
    const wrong = await listenAt(t, '127.0.0.3', (_, res) => res.end(JSON.stringify({ word: 'x'.repeat(43) })))
    const other = await listenAt(t, '127.0.0.3', (_, res) => res.writeHead(404).end())
    await connects('reachable', /^Reachable\. Legan on Desktop answers Laptop\.$/)
    await connects('fails', /^Something else answers at Desktop’s address\./, relay)
    assert.match(words.join(), /^\{"word":"[\w-]{43}"\}$/)
    await connects('fails', /^Something else answers at Desktop’s address\./, wrong)
    await connects('fails', /^Something else answers at Desktop’s address\./, other)
    await connects('reachable', /^Reachable\./)
    await desktop.stop()
    await connects('fails', /^Legan isn’t running on Desktop, or it doesn’t share its accounts\./)
    await desktop.again()
    assert.equal(tickets.length, 6)
  }

  await reaches('sharing_off', 'other')
  assert.equal((await waitFor('the proxy command to close', once(desktop.legan('proxy', 'on'), 'close'), { seen: () => output }))[0], 0, output)
  await reaches(null, null)
  await connections()
  await reaches(null, null)
  await checks()
  await hub()
  desktop.says('Running', 'tOTHERNETWORK')
  await desktop.again()
  await reaches('two_networks', 'both')
  desktop.says('Stopped')
  await desktop.again()
  await reaches('tailscale_stopped', 'other')
  desktop.says('Running')
  await desktop.again()
  await reaches(null, null)
  await desktop.stop()
  platform.clock.advance(60_000)
  await reaches('offline', 'other')

  const stored = JSON.stringify([(await platform.db.query('select * from machines_networks')).rows, (await platform.db.query('select * from machines_sources')).rows, (await platform.db.query('select * from machines_address_checks')).rows, (await platform.db.query('select * from machines_connection_checks')).rows, await line()])
  assert.match(stored, /"mark":"[0-9a-f]{64}"/)
  for (const ticket of tickets) assert.ok(!output.includes(ticket))
  for (const secret of PRIVATE) for (const text of [stored, output]) assert.equal(text.split(secret).length, 1, secret)
})
