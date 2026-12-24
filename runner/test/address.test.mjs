import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { createServer as createPlain } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkAddress, placeAddresses } from '../address.mjs'
import { legan } from '../home.mjs'
import { watchNetwork } from '../network.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const KEY = 'made-up-key-for-a-test'
const device = (name, ip, more = {}) => ({ ID: `n-${name}`, UserID: 7, HostName: name, DNSName: `${name}.kestrel-net.ts.net.`, TailscaleIPs: [ip], ...more })
const STATUS = {
  BackendState: 'Running',
  Self: device('studio', '100.64.1.2'),
  Peer: { a: device('attic', '100.64.1.3'), b: device('visitor', '100.64.1.4', { UserID: 8 }), c: device('robot', '100.64.1.5', { Tags: ['tag:ci'] }) },
}

function computer(t, addresses, { status = STATUS, funnel = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-address-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = join(dir, 'calls')
  writeFileSync(calls, '')
  const command = fakeAgent(dir, 'tailscale', `const args = process.argv.slice(2).join(' ')
require('node:fs').appendFileSync(${JSON.stringify(calls)}, args + '\\n')
if (args.startsWith('funnel')) console.log(${JSON.stringify(JSON.stringify(funnel))})
else if (args.startsWith('status')) console.log(${JSON.stringify(JSON.stringify(status))})
else process.exitCode = 1
`)
  const home = legan(join(dir, 'home'))
  mkdirSync(home.home, { recursive: true })
  home.writeSources(Object.fromEntries(addresses.map((address, i) => [`src-${i}`, { agent: 'claude', name: `Model ${i}`, address, key: KEY, model: null, rev: 1 }])))
  const network = tailnetOf('https://legan.example', command)
  const place = async () => (await placeAddresses(home, network, { held: () => false })).map(({ on, open }) => [on, open])
  return { home, network, place, asked: () => [...new Set(readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean))].sort() }
}

test('an address is on this computer, on a device of the same person, on none, or somewhere on the own network', UNIX, async t => {
  const at = async (address, options) => (await computer(t, [address], options).place())[0]
  assert.deepEqual(await at('http://localhost:11434'), ['this', false])
  assert.deepEqual(await at('https://studio.kestrel-net.ts.net'), ['this', false])
  for (const mine of ['https://attic.kestrel-net.ts.net', 'http://attic:8000', 'http://100.64.1.3:8000']) assert.deepEqual(await at(mine), ['device', null], mine)
  for (const none of ['https://garage.kestrel-net.ts.net', 'https://attic.another-net.ts.net', 'http://100.64.1.9:8000', 'http://100.64.1.4:8000', 'https://robot.kestrel-net.ts.net']) assert.deepEqual(await at(none), ['none', null], none)
  for (const near of ['http://192.168.1.20:8000', 'http://nas.local:8000']) assert.deepEqual(await at(near), ['network', null], near)
  assert.deepEqual(await at('https://attic.kestrel-net.ts.net', { status: { BackendState: 'Stopped' } }), ['unknown', null])
})

test('an address on the internet is left out, and Tailscale is not asked about it', UNIX, async t => {
  const own = computer(t, ['https://ai.example.net/v1'])
  assert.deepEqual(await own.place(), [])
  assert.deepEqual(own.asked(), [])
})

test('an address on this computer is open to the internet only when Funnel is on for its port', UNIX, async t => {
  const web = (allowed, target) => ({ TCP: { 443: { HTTPS: true } }, Web: { 'studio.kestrel-net.ts.net:443': { Handlers: { '/': { Proxy: target } } } }, ...(allowed && { AllowFunnel: { 'studio.kestrel-net.ts.net:443': true } }) })
  const open = async (address, funnel) => (await computer(t, [address], { funnel }).place())[0][1]
  const [here, name, other] = ['http://localhost:11434', 'https://studio.kestrel-net.ts.net', 'https://attic.kestrel-net.ts.net']
  assert.equal(await open(here, web(true, 'http://127.0.0.1:11434')), true)
  assert.equal(await open(name, web(true, 'http://127.0.0.1:11434')), true)
  assert.equal(await open(here, { Foreground: { one: web(true, 'http://127.0.0.1:11434') } }), true)
  assert.equal(await open(here, { TCP: { 443: { TCPForward: '127.0.0.1:11434' } }, AllowFunnel: { 'studio.kestrel-net.ts.net:443': true } }), true)
  assert.equal(await open(here, web(false, 'http://127.0.0.1:11434')), false)
  assert.equal(await open(here, web(true, 'http://127.0.0.1:3000')), false)
  assert.equal(await open(other, web(true, 'http://127.0.0.1:11434')), null)
})

test('what the computer reports about an address holds no device name, no address and no key', UNIX, async t => {
  const own = computer(t, ['http://100.64.1.3:8000', 'http://localhost:11434'])
  own.network.state = async () => ({ tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, network: null })
  let open = false
  const watch = watchNetwork({ home: own.home, network: own.network, open: () => open })
  watch.report()
  await watch.looking()
  assert.deepEqual(watch.report(), { network: { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false } })
  open = true
  const { network } = watch.report()
  assert.deepEqual(network.addresses, [{ id: 'src-0', rev: 1, on: 'device', open: null }, { id: 'src-1', rev: 1, on: 'this', open: false }])
  for (const hidden of ['attic', 'studio', 'visitor', 'robot', 'kestrel', '100.64', KEY]) assert.equal(JSON.stringify(network).split(hidden).length, 1, hidden)
  assert.deepEqual(own.asked(), ['funnel status --json', 'status --json'])
})

async function listening(t, server) {
  await new Promise(ready => server.listen(0, '127.0.0.1', ready))
  t.after(() => { server.closeAllConnections?.(); server.close() })
  return server.address().port
}

function certificate(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-certificate-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [key, cert] = ['key', 'cert'].map(name => join(dir, name))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' })
  return { key: readFileSync(key), cert: readFileSync(cert) }
}

test('each step of the check that fails has its own word, and any HTTP answer counts', UNIX, async t => {
  const pair = certificate(t)
  let status = 200
  const answer = (_, res) => { res.statusCode = status; res.end() }
  const [plain, safe] = await Promise.all([listening(t, createServer(answer)), listening(t, createSecure(pair, answer))])
  const mute = await listening(t, createPlain(socket => socket.on('error', () => {}).resume()))
  const gone = createPlain()
  const closed = await new Promise(ok => gone.listen(0, '127.0.0.1', () => { const { port } = gone.address(); gone.close(() => ok(port)) }))
  const check = (address, more) => checkAddress(address, { stepMs: 1000, ...more })
  assert.equal(await check('http://no-such-name.invalid:8000'), 'name')
  assert.equal(await check(`http://127.0.0.1:${closed}`), 'connection')
  assert.equal(await check(`https://localhost:${safe}`), 'certificate')
  assert.equal(await check(`https://localhost:${plain}`), 'certificate')
  assert.equal(await check(`http://127.0.0.1:${mute}`), 'silent')
  assert.equal(await check(`https://localhost:${safe}`, { ca: pair.cert }), 'answers')
  for (status of [200, 302, 401, 404, 500]) assert.equal(await check(`http://127.0.0.1:${plain}/v1`), 'answers', String(status))
})

test('the request goes out only after the press, once, and holds no key', UNIX, async t => {
  const heard = []
  const port = await listening(t, createServer((req, res) => { heard.push({ method: req.method, url: req.url, headers: req.headers }); res.writeHead(302, { location: '/elsewhere' }).end() }))
  const me = { sources: false }
  const own = await setup(t, { networkMs: 20, backend: { me, holdMs: 100 } })
  own.home.writeSources({ 'src-one': { agent: 'claude', name: 'Mine', address: `http://127.0.0.1:${port}/v1`, key: KEY, model: null, rev: 3 }, 'src-far': { agent: 'claude', name: 'Far', address: 'https://ai.example.net', key: KEY, model: null, rev: 1 } })
  own.start({ network: tailnetOf('https://legan.example', join(own.dir, 'no-tailscale')) })
  const machine = () => own.backend.machines.get(own.config.machineId)
  await eventually(() => machine().network && machine().polls > 3)
  assert.deepEqual([machine().sourcesHeld, machine().network.addresses], [true, undefined])
  me.sources = true
  await eventually(() => machine().network?.addresses)
  assert.deepEqual(machine().network.addresses, [{ id: 'src-one', rev: 3, on: 'this', open: null }])
  assert.deepEqual(heard, [])
  own.backend.send({ type: 'check', check: 'chk-1', source: 'src-one' })
  await eventually(() => machine().checks?.length === 1)
  own.backend.send({ type: 'check', check: 'chk-2', source: 'src-gone' })
  own.backend.send({ type: 'check', check: 'chk-3', source: 'src-far' })
  await eventually(() => machine().checks?.length === 3)
  assert.deepEqual(machine().checks.toSorted((a, b) => a.check.localeCompare(b.check)), [{ check: 'chk-1', result: 'answers' }, { check: 'chk-2', result: 'missing' }, { check: 'chk-3', result: 'missing' }])
  assert.deepEqual(heard, [{ method: 'GET', url: '/v1', headers: { host: `127.0.0.1:${port}`, connection: 'close' } }])
  assert.equal(JSON.stringify(heard).split(KEY).length, 1)
})

test('a check that comes again while it runs is done once, and the poll names it until the result is told', UNIX, async t => {
  const waiting = []
  const port = await listening(t, createServer((_, res) => waiting.push(res)))
  const own = await setup(t, { networkMs: 20, backend: { me: { sources: true }, holdMs: 100 } })
  own.home.writeSources({ 'src-one': { agent: 'claude', name: 'Mine', address: `http://127.0.0.1:${port}`, key: KEY, model: null, rev: 1 } })
  own.start({ network: tailnetOf('https://legan.example', join(own.dir, 'no-tailscale')) })
  const machine = () => own.backend.machines.get(own.config.machineId)
  await eventually(() => machine().network?.addresses)
  for (let i = 0; i < 2; i++) own.backend.send({ type: 'check', check: 'chk-1', source: 'src-one' })
  await eventually(() => machine().checking?.length === 1 && waiting.length > 0)
  own.backend.send({ type: 'check', check: 'chk-1', source: 'src-one' })
  const polls = machine().polls
  await eventually(() => machine().polls > polls + 1)
  assert.deepEqual([machine().checking, waiting.length], [['chk-1'], 1])
  waiting[0].end()
  await eventually(() => machine().checks?.length === 1 && !machine().checking)
  assert.deepEqual([machine().checks, waiting.length], [[{ check: 'chk-1', result: 'answers' }], 1])
})
