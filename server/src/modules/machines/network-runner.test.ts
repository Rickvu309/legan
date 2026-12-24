import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { AddressStates, OtherComputer, OtherComputers, OtherReason } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const SECRET = 'made-up-key-for-a-test'
const PRIVATE = ['tOWNNETWORK', 'owner@example.com', 'kestrel-net', 'phone-of-tuan', '203.0.113.9', SECRET]

test('two real runners and the real server give the right reason for sharing off, Tailscale stopped, two networks and Legan stopped, and check an address after a press', async t => {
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
  const { app, platform } = await testApp([identity, workspace, machines, probe], { loopbackProxies: true, ownSources: true })
  setPollHold(platform, 300)
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-network-'))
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
    await new Promise(resolve => server.close(resolve))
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
    const tailscale = program('tailscale', `console.log(process.argv[2] === 'get' ? 'false' : require('node:fs').readFileSync(${JSON.stringify(status)}, 'utf8'))`)
    const says = (BackendState: string, network = 'tOWNNETWORK') => writeFileSync(status, JSON.stringify({
      BackendState, MagicDNSSuffix: 'kestrel-net.ts.net', Self: { HostName: name, TailscaleIPs: [address], CurAddr: '203.0.113.9:41641', KeyExpiry: '2099-01-01T00:00:00Z' },
      CurrentTailnet: { Name: 'owner@example.com', StableID: network }, Peer: { one: { HostName: 'phone-of-tuan' } },
    }))
    says('Running')
    const legan = (...args: string[]) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env['PATH'] ?? '', LEGAN_HOME: join(own, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(own, 'none'), LEGAN_TAILSCALE: tailscale }, stdio: ['ignore', 'pipe', 'pipe'] })
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (output += String(chunk)))
      children.add(child)
      child.on('close', () => children.delete(child))
      return child
    }
    const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
    assert.equal((await once(legan('pair', code, '--server', url, '--name', name), 'close'))[0], 0, output)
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
  const line = async (): Promise<OtherComputer | undefined> => {
    const res = await app.request(`/api/machines/${laptop.machineId}/others`, { headers: browser.headers })
    return ((await res.json()) as OtherComputers).others[0]
  }
  const reaches = async (reason: OtherReason | null, on: OtherComputer['on']) => {
    let last: OtherComputer | undefined
    for (const end = Date.now() + 40_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) {
      last = await line()
      if (last?.reason !== reason || last.on !== on) continue
      return t.diagnostic(`${last.reason ?? 'none'}: ${last.text}`)
    }
    throw new Error(`Expected ${reason}, the page says ${last?.reason}: ${last?.text}. The runners said: ${output}`)
  }

  async function checks() {
    const heard: string[] = []
    const model = createServer((req, res) => {
      heard.push(JSON.stringify([req.method, req.url, req.headers]))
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
    assert.equal((await app.request(`/api/machines/${laptop.machineId}/sources/${source}/check`, { method: 'POST', headers: browser.headers })).status, 202)
    const { check } = await until('answers')
    assert.equal(check?.text, `A server answers Laptop at ${host}. Legan sent it no key, so it doesn’t know if yours works.`)
    assert.deepEqual(heard, [JSON.stringify(['GET', '/v1', { host, connection: 'close' }])])
    t.diagnostic(`checked: ${check?.state}`)
  }

  await reaches('sharing_off', 'other')
  assert.equal((await once(desktop.legan('proxy', 'on'), 'close'))[0], 0, output)
  await reaches(null, null)
  await checks()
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

  const stored = JSON.stringify([(await platform.db.query('select * from machines_networks')).rows, (await platform.db.query('select * from machines_sources')).rows, (await platform.db.query('select * from machines_address_checks')).rows, await line()])
  assert.match(stored, /"mark":"[0-9a-f]{64}"/)
  for (const secret of PRIVATE) for (const text of [stored, output]) assert.equal(text.split(secret).length, 1, secret)
})
