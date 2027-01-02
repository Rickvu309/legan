import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { watchNetwork } from '../network.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { devices, funnel, ping, tailnetOf, tailscaleAddress, tailscaleState, whois } from '../tailscale.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup, sleep } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const KEY = 'a1'.repeat(32)
const PRIVATE = ['tOWNNETWORK', 'owner@example.com', 'kestrel-net.ts.net', 'phone-of-tuan', 'nPHONE', '203.0.113.9', 'studio-mac', '100.64.1.2']
const RUNNING = {
  BackendState: 'Running', MagicDNSSuffix: 'kestrel-net.ts.net',
  Self: { ID: 'nSTUDIO', HostName: 'studio-mac', DNSName: 'studio-mac.kestrel-net.ts.net.', TailscaleIPs: ['100.64.1.2'], CurAddr: '203.0.113.9:41641', KeyExpiry: '2027-03-01T10:00:00Z' },
  CurrentTailnet: { Name: 'owner@example.com', StableID: 'tOWNNETWORK', MagicDNSSuffix: 'kestrel-net.ts.net' },
  Peer: { one: { ID: 'nPHONE', HostName: 'phone-of-tuan' } },
}

function standIn(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-network-'))
  t.after(() => rmSync(dir, REMOVE))
  const command = fakeAgent(dir, 'tailscale', `const { appendFileSync, readFileSync } = require('node:fs')
const args = process.argv.slice(2).join(' ')
appendFileSync(${JSON.stringify(join(dir, 'calls'))}, args + '\\n')
const { status, shields, error, hang } = JSON.parse(readFileSync(${JSON.stringify(join(dir, 'says.json'))}, 'utf8'))
if (hang) setInterval(() => {}, 1000)
else if (error) { console.error(error); process.exitCode = 1 }
else if (args.startsWith('status')) console.log(typeof status === 'string' ? status : JSON.stringify(status))
else if (args === 'get shields-up' && shields !== undefined) console.log(shields)
else { console.error('unknown subcommand'); process.exitCode = 1 }
`)
  const says = value => writeFileSync(join(dir, 'says.json'), JSON.stringify(value))
  return { dir, command, says }
}

test('each reason why Tailscale can’t be used has its own word', async t => {
  const { dir, command, says } = standIn(t)
  const look = async value => {
    says(value)
    return (await tailscaleState({ command })).tailscale
  }
  assert.equal((await tailscaleState({ command: join(dir, 'nowhere') })).tailscale, 'missing')
  assert.equal(await look({ status: { BackendState: 'Stopped' } }), 'stopped')
  assert.equal(await look({ error: 'failed to connect to local tailscaled; it doesn’t appear to be running' }), 'stopped')
  assert.equal(await look({ status: { BackendState: 'NeedsLogin' } }), 'signed_out')
  assert.equal(await look({ status: { BackendState: 'NeedsMachineAuth' } }), 'needs_approval')
  for (const unreadable of [{ status: { BackendState: 'SomethingNew' } }, { status: 'not json' }, { status: null }, { error: 'Access denied' }]) assert.equal(await look(unreadable), 'unreadable')
  assert.equal(await look({ status: RUNNING, shields: 'false' }), 'running')
})

test('the end of the key and blocked connections are read, and what can’t be read is not known', async t => {
  const { command, says } = standIn(t)
  const look = async value => {
    says(value)
    const { keyExpiresAt, blocksIncoming } = await tailscaleState({ command })
    return [keyExpiresAt, blocksIncoming]
  }
  assert.deepEqual(await look({ status: RUNNING, shields: 'true' }), ['2027-03-01T10:00:00.000Z', true])
  assert.deepEqual(await look({ status: RUNNING, shields: 'false' }), ['2027-03-01T10:00:00.000Z', false])
  assert.deepEqual(await look({ status: RUNNING }), ['2027-03-01T10:00:00.000Z', null])
  assert.deepEqual(await look({ status: { ...RUNNING, Self: { KeyExpiry: '0001-01-01T00:00:00Z' } }, shields: 'false' }), [null, false])
  assert.deepEqual(await look({ status: { ...RUNNING, BackendState: 'NeedsLogin' } }), ['2027-03-01T10:00:00.000Z', null])
})

test('on a Mac Tailscale’s program is always asked as a command, and nothing else of its environment changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-network-'))
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  const shell = process.env.TAILSCALE_BE_CLI
  delete process.env.TAILSCALE_BE_CLI
  t.after(() => {
    Object.defineProperty(process, 'platform', platform)
    if (shell !== undefined) process.env.TAILSCALE_BE_CLI = shell
    rmSync(dir, REMOVE)
  })
  const calls = join(dir, 'calls')
  const command = fakeAgent(dir, 'tailscale', `require('node:fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify([process.argv.slice(2).join(' '), process.env]) + '\\n')
if (process.argv[2] === 'status') console.log(${JSON.stringify(JSON.stringify(RUNNING))})
else console.log('{}')
`)
  const asked = async name => {
    Object.defineProperty(process, 'platform', { ...platform, value: name })
    rmSync(calls, { force: true })
    for (const ask of [tailscaleAddress, tailscaleState, devices, funnel, options => whois('100.64.1.2', options), options => ping('100.64.1.2', options)]) await ask({ command }).catch(() => {})
    Object.defineProperty(process, 'platform', platform)
    assert.ok(existsSync(calls))
    return readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  }
  const [elsewhere, mac] = [await asked('linux'), await asked('darwin')]
  assert.deepEqual(mac.map(([args]) => args), ['status --json --peers=false', 'status --json --peers=false', 'get shields-up', 'status --json', 'funnel status --json', 'whois --json 100.64.1.2', 'ping --c=1 --until-direct=false --timeout=3s 100.64.1.2'])
  assert.equal(elsewhere.length, mac.length)
  for (const [at, [, env]] of mac.entries()) {
    assert.equal('TAILSCALE_BE_CLI' in elsewhere[at][1], false)
    assert.deepEqual(env, { ...elsewhere[at][1], TAILSCALE_BE_CLI: '1' })
  }
})

function watched(t, { key = KEY } = {}) {
  const tool = standIn(t)
  const home = legan(join(tool.dir, 'home'))
  mkdirSync(home.home, { recursive: true })
  home.writeConfig({ server: 'https://legan.example', machineId: 'mach_1', name: 'Studio', token: 'x' })
  if (key) writeFileSync(join(home.home, 'accounts.shared-key'), JSON.stringify({ machineId: 'mach_1', key }))
  const at = { now: 0 }
  const watch = watchNetwork({ home, network: tailnetOf('https://legan.example', tool.command), now: () => at.now })
  const look = async value => {
    tool.says(value)
    at.now += 60_000
    watch.report()
    await watch.looking()
    return watch.report().network
  }
  return { ...tool, home, watch, look }
}

test('the network is reported as a mark made for that purpose with the workspace’s key, and nothing else about it leaves the computer', async t => {
  const own = watched(t)
  const facts = await own.look({ status: RUNNING, shields: 'false' })
  assert.deepEqual(Object.keys(facts).sort(), ['blocksIncoming', 'keyExpiresAt', 'mark', 'sharing', 'tailscale'])
  assert.match(facts.mark, /^[0-9a-f]{64}$/)
  for (const secret of PRIVATE) assert.equal(JSON.stringify(facts).split(secret).length, 1, secret)
  const { createHmac } = await import('node:crypto')
  assert.notEqual(facts.mark, createHmac('sha256', KEY).update('tOWNNETWORK').digest('hex'))
  assert.equal((await watched(t).look({ status: RUNNING })).mark, facts.mark)
  assert.notEqual((await watched(t, { key: 'b2'.repeat(32) }).look({ status: RUNNING })).mark, facts.mark)
  assert.notEqual((await own.look({ status: { ...RUNNING, CurrentTailnet: { ...RUNNING.CurrentTailnet, StableID: 'tANOTHER' } } })).mark, facts.mark)
  assert.equal((await own.look({ status: { ...RUNNING, CurrentTailnet: { Name: 'owner@example.com' } } })).mark, null)
  assert.equal((await watched(t, { key: null }).look({ status: RUNNING })).mark, null)
})

test('sharing is on or off as this computer chose, whatever Tailscale says', async t => {
  const { home, look } = watched(t)
  assert.equal((await look({ status: { BackendState: 'Stopped' } })).sharing, false)
  proxySwitch(home).turn(true)
  assert.equal((await look({ status: { BackendState: 'Stopped' } })).sharing, true)
})

test('Legan only reads Tailscale, and asks for nothing that holds the public address', async t => {
  const { dir, look } = watched(t)
  await look({ status: RUNNING, shields: 'false' })
  const { readFileSync } = await import('node:fs')
  assert.deepEqual([...new Set(readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'))].sort(), ['get shields-up', 'status --json --peers=false'])
})

test('Tailscale is asked once a minute, however often the computer polls', async t => {
  const state = t.mock.fn(async () => ({ tailscale: 'stopped', keyExpiresAt: null, blocksIncoming: null, network: null }))
  const at = { now: 0 }
  const watch = watchNetwork({ home: legan(standIn(t).dir), network: { state }, now: () => at.now })
  for (; at.now < 180_000; at.now += 5000) {
    watch.report()
    await watch.looking()
  }
  assert.equal(state.mock.callCount(), 3)
})

test('a Tailscale that hangs is given up, and never holds a poll', async t => {
  const { command, says } = standIn(t)
  says({ hang: true })
  assert.equal((await tailscaleState({ command, patienceMs: 300 })).tailscale, 'unreadable')
  const never = new Promise(() => {})
  const ctx = await setup(t, { network: { ...tailnetOf('https://legan.example', command), address: async () => null, state: () => never } })
  ctx.start()
  const machine = () => [...ctx.backend.machines.values()][0]
  await eventually(() => machine().polls >= 3, 'three polls')
  assert.equal(machine().network, undefined)
})

test('a new fact goes out with the next poll and cuts none, and no word of it is in the log', async t => {
  const tool = standIn(t)
  tool.says({ status: RUNNING, shields: 'false' })
  const ctx = await setup(t, { backend: { holdMs: 1500, me: { accountsKey: KEY } }, networkMs: 0, network: { ...tailnetOf('https://legan.example', tool.command), address: async () => null } })
  const { lines } = ctx.start()
  const machine = () => [...ctx.backend.machines.values()][0]
  await eventually(() => machine().network?.blocksIncoming === false && machine().network.mark, 'the first facts')
  await sleep(200)
  const { polls } = machine()
  tool.says({ status: RUNNING, shields: 'true' })
  await sleep(700)
  assert.ok(machine().polls <= polls + 1)
  await eventually(() => machine().network.blocksIncoming === true, 'the new fact')
  for (const secret of PRIVATE) assert.equal(lines.join('\n').split(secret).length, 1, secret)
})
