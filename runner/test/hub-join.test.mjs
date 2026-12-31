import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { hashOf } from '../hub-callers.mjs'
import { hubCommand } from '../hub-command.mjs'
import { createHubJoin, hubUse } from '../hub-join.mjs'
import { createHub } from '../hub-listen.mjs'
import { bornAt } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { secretFiles } from '../reach.mjs'
import { splitAddress } from '../tailscale.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { eventually, setup as runnerSetup, sleep } from './harness.mjs'
import { bytesOf, standInProvider } from './hub-provider.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const WINDOWS = { skip: process.platform !== 'win32' && 'only on Windows' }
const LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address' }
const LAPTOP_AT = '127.0.0.1'
const DESK_AT = '127.0.0.2'
const ELSE_AT = '127.0.0.3'
const PROVIDER_KEY = 'sk-planted-provider-key-0123456789'
const device = (id, address, more = {}) => ({ id, user: '7', tagged: false, routes: [], addresses: [address], ...more })

function tailnet() {
  const devices = { [LAPTOP_AT]: device('nLAPTOP', LAPTOP_AT), [DESK_AT]: device('nDESK', DESK_AT), [ELSE_AT]: device('nELSE', ELSE_AT) }
  const down = new Set()
  const as = own => ({
    allowed: address => address.startsWith('127.') || address.startsWith('100.'),
    held: address => address === own,
    address: async () => down.has(own) ? null : own,
    whois: async address => {
      if (down.has(own)) throw new Error('Tailscale did not answer.')
      return devices[address] ?? null
    },
    devices: async () => Object.entries(devices).map(([address, one]) => ({ ...one, name: one.id, addresses: [address], self: address === own })),
  })
  return { devices, down, as }
}

async function world(t, { answer, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-join-'))
  const backend = await fakeBackend({ holdMs: 100 })
  const provider = await standInProvider(t, answer)
  const net = tailnet()
  const lines = []
  const open = []
  async function computer(name, own) {
    const home = legan(join(dir, name))
    const { token, machineId } = await createApi({ server: backend.url }).pair({ code: backend.pairingCode(), name, os: 'Linux' })
    home.writeConfig({ server: backend.url, machineId, name, token })
    const machine = backend.machines.get(machineId)
    const api = createApi({ server: backend.url, token })
    const store = hubStore(home)
    const one = {
      name, own, home, machine, api, store, network: net.as(own), joins: null, polls: 0,
      use: () => hubUse(home).read(),
      start(more = {}) {
        one.joins?.close()
        const joins = createHubJoin({ home, api, network: one.network, version: '0.2.40', log: line => lines.push(line), lookMs: 20, retryMs: [20, 40], silentMs: 200, onChange: () => { one.changes = (one.changes ?? 0) + 1 }, onRevoked: () => { one.revoked = true; joins.removed() }, ...options, ...more })
        one.joins = joins
        const gone = () => one.joins !== joins || one.stopped || one.revoked
        void (async () => {
          await joins.start()
          while (!gone()) {
            const answer = await api.poll({ agents: [], running: [], hub: joins.facts() }).catch(error => ({ error }))
            one.polls++
            if (gone()) return
            if (answer.error) await sleep(20)
            else joins.heard(answer.hub)
          }
        })()
        return one
      },
      stop() { one.stopped = true; one.joins?.close() },
      command: args => hubCommand(home, args, line => (one.said ??= []).push(line), { network: one.network, api }),
    }
    open.push(one)
    return one
  }
  const laptop = await computer('Laptop', LAPTOP_AT)
  const desk = await computer('Desktop', DESK_AT)
  desk.store.saveSettings({ on: true, port: 24_000 + Math.floor(Math.random() * 8000) })
  desk.store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address: provider.address, key: PROVIDER_KEY, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }])
  const door = createHub({ home: desk.home, network: desk.network, log: line => lines.push(line), lookMs: 30, seenMs: 20, fresh: { askMs: 0, keepMs: 1 } })
  const opened = await door.start()
  t.after(async () => {
    for (const one of open) one.stop()
    await door.close({ waitMs: 0 })
    await backend.close()
    await sleep(30)
    rmSync(dir, { recursive: true, force: true })
  })
  const press = (caller = laptop, hub = desk) => backend.hub.press(caller.machine, hub.machine)
  const state = (row, wanted, reason) => eventually(() => row.state === wanted && (!reason || row.refusal?.reason === reason), `the join to be ${wanted}, it is ${row.state} ${JSON.stringify(row.refusal)}`)
  const steps = step => backend.hub.asked.filter(one => one.step === step)
  const both = async () => {
    laptop.start()
    desk.start()
    await eventually(() => desk.machine.hub?.state, 'the hub to be reported')
  }
  const joined = async () => {
    await both()
    const row = press()
    await state(row, 'joined')
    return row
  }
  return { dir, backend, provider, net, lines, laptop, desk, computer, door, address: opened.address, press, state, steps, both, joined }
}

const begin = (w, key) => new Promise((ok, no) => {
  const [host, port] = w.address.split(':')
  request({ host, port, method: 'POST', path: '/v1/messages', localAddress: LAPTOP_AT, agent: false, headers: { 'x-api-key': key ?? '' } }, ok).once('error', no).end('{"model":"m"}')
})
async function calling(w, key = w.laptop.use()?.key) {
  const res = await begin(w, key)
  return { status: res.statusCode, body: String(await bytesOf(res)) }
}

test('one press, and Laptop can use the hub; stopping ends its key and an open answer is finished', LINUX, async t => {
  const held = []
  const w = await world(t, { answer: (_, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: 1\n\n'); held.push(res) } })
  const row = await w.joined()
  const use = w.laptop.use()
  assert.deepEqual({ ...use, key: null }, { join: row.id, name: 'Desktop', address: w.address, device: { id: 'nDESK', user: '7' }, key: null })
  assert.equal(statSync(join(w.laptop.home.home, 'hub-use.json')).mode & 0o777, 0o600)
  assert.partialDeepStrictEqual(w.desk.store.joined(), [{ id: row.id, name: 'Laptop', hash: hashOf(use.key), device: { id: 'nLAPTOP', user: '7' } }])
  assert.deepEqual(w.steps('offer').map(({ join, hash, address }) => ({ join, hash, address })), [{ join: row.id, hash: hashOf(use.key), address: LAPTOP_AT }])

  const res = await begin(w, use.key)
  assert.equal(res.statusCode, 200)
  w.backend.hub.stop(row)
  await eventually(() => !w.laptop.use() && !w.desk.store.joined().length, 'both ends to forget')
  assert.equal((await calling(w, use.key)).status, 401)
  held[0].end('data: 2\n\n')
  assert.match(String(await bytesOf(res)), /data: 2/)
})

test('a computer may be the hub and use it', LINUX, async t => {
  const w = await world(t)
  w.desk.start()
  await eventually(() => w.desk.machine.hub?.state, 'the hub to be reported')
  const row = w.press(w.desk, w.desk)
  await w.state(row, 'joined')
  assert.equal(w.desk.use().device.id, 'nDESK')
  assert.equal(w.desk.store.joined()[0].device.id, 'nDESK')
})

const CALLER_SEES = [
  ['a hub of another Tailscale user', 'other_user', { user: '8' }],
  ['a tagged hub', 'tagged', { tagged: true }],
  ['a hub that passes on another network', 'subnet_router', { routes: ['192.168.7.0/24'] }],
  ['a device whose own address is another', 'subnet_router', { addresses: ['127.0.0.9'] }],
]
for (const [what, reason, change] of CALLER_SEES) {
  test(`the calling computer refuses ${what}, and makes no key`, LINUX, async t => {
    const w = await world(t)
    Object.assign(w.net.devices[DESK_AT], change)
    w.laptop.start()
    w.desk.start()
    await eventually(() => w.desk.machine.hub?.state, 'the hub to be reported')
    const row = w.press()
    await w.state(row, 'refused', reason)
    assert.equal(row.refusal.by, 'caller')
    await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
    assert.equal(w.steps('offer').length, 0)
  })

  test(`the hub refuses a caller like ${what}`, LINUX, async t => {
    const w = await world(t)
    const seen = { ...w.net.as(DESK_AT), whois: async address => (address === LAPTOP_AT ? { ...w.net.devices[LAPTOP_AT], ...change } : w.net.devices[address]) }
    w.laptop.start()
    w.desk.start({ network: seen })
    await eventually(() => w.desk.machine.hub?.state, 'the hub to be reported')
    const row = w.press()
    await w.state(row, 'refused', reason)
    assert.equal(row.refusal.by, 'hub')
    await eventually(() => !w.desk.store.joined().length, 'the hub to forget')
    await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
  })
}

test('a computer that breaks a rule itself joins nothing, on either end', LINUX, async t => {
  const w = await world(t)
  const sees = (own, address, change) => ({ ...w.net.as(own), whois: async at => ({ ...w.net.devices[at], ...(at === address && change) }) })
  w.desk.start()
  w.laptop.start({ network: sees(LAPTOP_AT, LAPTOP_AT, { tagged: true }) })
  await eventually(() => w.desk.machine.hub?.state, 'the hub to be reported')
  const first = w.press()
  await w.state(first, 'refused', 'tagged')
  assert.equal(first.refusal.by, 'caller')
  assert.equal(w.steps('offer').length, 0)

  w.laptop.start()
  w.desk.start({ network: sees(DESK_AT, DESK_AT, { routes: ['192.168.7.0/24'] }) })
  const second = w.press()
  await w.state(second, 'refused', 'subnet_router')
  assert.equal(second.refusal.by, 'hub')
})

test('a server that names the wrong address of the hub gets nothing, before a join and after it', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.backend.hub.move('8.8.8.8:80')
  await w.state(w.press(), 'refused', 'not_found')
  w.backend.hub.move('127.0.0.77:80')
  await w.state(w.press(), 'refused', 'not_found')
  w.backend.hub.move('desk.example:80')
  await w.state(w.press(), 'refused', 'not_found')
  assert.equal(w.steps('offer').length, 0)

  w.backend.hub.move(null)
  const row = w.press()
  await w.state(row, 'joined')
  w.backend.hub.move(`${DESK_AT}:50000`)
  await eventually(() => w.laptop.use()?.address === `${DESK_AT}:50000`, 'the new port to be saved')
  assert.equal(row.state, 'joined')
  w.backend.hub.move(`${ELSE_AT}:50000`)
  await w.state(row, 'refused', 'other_device')
  await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
  await eventually(() => !w.desk.store.joined().length, 'the hub to forget')
})

test('an address that says more than an address and a port is refused, and never saved', LINUX, async t => {
  const w = await world(t)
  await w.both()
  for (const lie of [`${DESK_AT}%@evil.example:80`, `${DESK_AT}%2eevil.example:80`, `[${DESK_AT}%x]:80`, `[${DESK_AT}]:80`, `${DESK_AT}:80@evil.example:80`, `${DESK_AT}:80/x`, ` ${DESK_AT}:80`]) {
    w.backend.hub.move(lie)
    await w.state(w.press(), 'refused', 'not_found')
    await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
  }
  assert.equal(w.steps('offer').length, 0)
  w.backend.hub.move(null)
  const row = w.press()
  await w.state(row, 'joined')
  w.backend.hub.move(`${DESK_AT}%@evil.example:80`)
  await w.state(row, 'refused', 'not_found')
  await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
})

test('an address is read only when it is written plainly', () => {
  assert.deepEqual(splitAddress('100.64.0.2:9000'), { host: '100.64.0.2', port: 9000 })
  assert.deepEqual(splitAddress('[FD7A:115C:A1E0::2]:9000'), { host: 'fd7a:115c:a1e0::2', port: 9000 })
  for (const other of ['[fd7a:115c:a1e0::2%eth0]:1', '::ffff:100.64.0.2:1', '[::ffff:100.64.0.2]:1', '100.64.0.2', '100.64.0.2:0', '100.64.0.2:65536', '100.64.0.999:1', '100.64.0.2:1\n', null]) assert.equal(splitAddress(other), null, String(other))
})

test('a refusal that did not arrive never lets another device in on the next try', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  w.laptop.stop()
  w.backend.hub.faults = { answer: ['before', 429, 503] }
  Object.assign(row, { state: 'offered', hash: 'c'.repeat(64), address: ELSE_AT })
  await w.state(row, 'refused', 'other_device')
  assert.equal(w.backend.hub.faults.answer.length, 0)
  w.laptop.stopped = false
  w.laptop.start()
  await eventually(() => !w.desk.store.joined().length && !w.laptop.use(), 'both ends to forget')

  const next = w.press()
  await w.state(next, 'joined')
  w.backend.hub.faults = { answer: ['before', 429, 503] }
  w.backend.hub.move(`${ELSE_AT}:80`)
  await w.state(next, 'refused', 'other_device')
  await eventually(() => !w.laptop.use(), 'Laptop to delete its key')
})

test('an answer from something in between is not the server’s last word', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.backend.hub.faults = { offer: [429, 408, 403], answer: [429, 408, 403] }
  const row = w.press()
  await w.state(row, 'joined')
  assert.equal((await calling(w)).status, 200)
  assert.equal(new Set(w.steps('offer').map(one => one.hash)).size, 1)
})

test('a late second delivery of an old offer heals, and a hub that starts again repeats no answer', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  const [old] = w.steps('offer')
  w.laptop.stop()
  hubUse(w.laptop.home).clear()
  w.laptop.stopped = false
  w.laptop.start()
  await eventually(() => w.laptop.use() && row.hash === hashOf(w.laptop.use().key) && row.state === 'joined', 'the new key to be let in')
  w.backend.hub.offer(w.laptop.machine, old)
  await eventually(() => row.state === 'joined' && row.hash === hashOf(w.laptop.use().key) && w.desk.store.joined()[0]?.hash === row.hash, 'the new key to be back')
  assert.equal((await calling(w)).status, 200)

  await sleep(100)
  const answers = w.steps('answer').length
  w.desk.start()
  const polls = w.desk.polls
  await eventually(() => w.desk.polls >= polls + 4, 'four more polls')
  assert.equal(w.steps('answer').length, answers)
})

test('another device that offers a new key for a join is refused', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  w.laptop.stop()
  Object.assign(row, { state: 'offered', hash: 'c'.repeat(64), address: ELSE_AT })
  await w.state(row, 'refused', 'other_device')
  await eventually(() => !w.desk.store.joined().length, 'the hub to forget')
})

test('a lost request, a lost answer and a server that fails each heal, and nothing is made twice', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.backend.hub.faults = { wanted: [503, 'before', { say: { rev: 'x' } }, { say: { rev: 'x', callers: 'none', join: null } }], offer: ['before', 'after'], answer: ['before', 'after'] }
  const row = w.press()
  await w.state(row, 'joined')
  assert.equal(new Set(w.steps('offer').map(one => one.hash)).size, 1)
  assert.ok(w.steps('offer').length >= 2)
  assert.ok(w.steps('answer').length >= 2)
  assert.equal(w.desk.store.joined().length, 1)
})

test('a computer that ended after any write finishes the join when it starts again', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.laptop.stop()
  const row = w.press()
  hubUse(w.laptop.home).save({ join: row.id, name: 'Desktop', address: w.address, device: { id: 'nDESK', user: '7' }, key: `lgh_${'k'.repeat(43)}` })
  writeFileSync(join(w.laptop.home.home, 'hub-use.json.1.tmp'), 'half')
  const others = ['hub-use.json.a1.tmp', 'hub-use.json.old']
  for (const name of others) writeFileSync(join(w.laptop.home.home, name), 'mine')
  w.desk.stop()
  Object.assign(w.laptop, { stopped: false })
  w.laptop.start()
  await w.state(row, 'offered')
  assert.deepEqual(readdirSync(w.laptop.home.home).filter(name => name.startsWith('hub-use')).sort(), ['hub-use.json', ...others])
  assert.equal(row.hash, hashOf(`lgh_${'k'.repeat(43)}`))
  w.desk.store.saveJoined([{ id: row.id, name: 'Laptop', hash: row.hash, device: { id: 'nLAPTOP', user: '7' }, addedAt: '2026-12-24T00:00:00.000Z' }])
  w.desk.stopped = false
  w.desk.start()
  await w.state(row, 'joined')

  hubUse(w.laptop.home).clear()
  assert.deepEqual(readdirSync(w.laptop.home.home).filter(name => name.startsWith('hub-use')).sort(), others)
  w.laptop.start()
  await eventually(() => w.laptop.use() && row.state === 'joined' && row.hash === hashOf(w.laptop.use().key), 'a new key to be let in')
  assert.equal((await calling(w)).status, 200)
})

test('silence of the server changes nothing, and a stop made while the hub was off counts when it is back', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  const key = w.laptop.use().key
  w.backend.hub.faults = { wanted: Array(6).fill(503) }
  w.desk.start()
  await eventually(() => !w.backend.hub.faults.wanted.length, 'six failures')
  assert.equal(w.desk.store.joined().length, 1)
  assert.equal((await calling(w)).status, 200)

  w.desk.stop()
  w.backend.hub.stop(row)
  await eventually(() => !w.laptop.use(), 'Laptop to forget')
  assert.equal(w.desk.store.joined().length, 1)
  w.desk.stopped = false
  w.desk.start()
  await eventually(() => !w.desk.store.joined().length, 'the hub to forget')
  assert.equal((await calling(w, key)).status, 401)
})

test('Tailscale may be silent for a while before a join is refused, and a join that is there waits longer', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.net.down.add(LAPTOP_AT)
  const first = w.press()
  await sleep(100)
  assert.equal(first.state, 'asked')
  w.net.down.clear()
  await w.state(first, 'joined')

  w.net.down.add(LAPTOP_AT)
  w.backend.hub.move(`${DESK_AT}:50001`)
  await sleep(400)
  assert.equal(first.state, 'joined')
  assert.equal(w.laptop.use().address, w.address)
  w.net.down.clear()
  await eventually(() => w.laptop.use()?.address === `${DESK_AT}:50001`, 'the new address to be checked')

  w.net.down.add(LAPTOP_AT)
  await w.state(w.press(), 'refused', 'tailscale_off')
  w.net.down.clear()
  w.net.down.add(DESK_AT)
  const last = w.press()
  await w.state(last, 'refused', 'tailscale_off')
  assert.equal(last.refusal.by, 'hub')
})

test('a computer that slept is not one whose Tailscale is silent', LINUX, async t => {
  const w = await world(t)
  let slept = 0
  w.net.down.add(LAPTOP_AT)
  w.desk.start()
  w.laptop.start({ silentMs: 1000, now: () => Date.now() + slept })
  await eventually(() => w.desk.machine.hub?.state, 'the hub to be reported')
  const row = w.press()
  await eventually(() => w.lines.some(line => line.includes('Tailscale doesn’t answer')), 'the first try')
  slept = 60 * 60_000
  await sleep(200)
  assert.equal(row.state, 'asked')
  w.net.down.clear()
  await w.state(row, 'joined')
})

test('Legan learns the name of each device that a command let in, and nothing else about it, until it is forgotten', LINUX, async t => {
  const w = await world(t)
  await w.both()
  assert.deepEqual(w.desk.joins.facts().state.allowed, [])
  const entry = (id, name) => ({ id, name, hash: 'b'.repeat(64), device: { id: `n${id}`, user: '7' }, addedAt: '2026-12-24T00:00:00.000Z' })
  w.desk.store.saveCallers([entry('c1', 'studio'), entry('c2', `mini\u0007${'x'.repeat(200)}`)])
  await eventually(() => w.desk.machine.hub.state.allowed.length === 2, 'the names to be reported')
  assert.deepEqual(w.desk.machine.hub.state.allowed, [{ id: 'c1', name: 'studio' }, { id: 'c2', name: `mini ${'x'.repeat(75)}` }])
  assert.equal(await w.desk.command(['forget', 'studio']), 0)
  await eventually(() => w.desk.machine.hub.state.allowed.length === 1, 'the forgotten one to go')
  assert.deepEqual(w.desk.machine.hub.state.allowed.map(({ id }) => id), ['c2'])
})

test('an unchanged state sends no second request, and use within 15 minutes changes no fact', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  await eventually(() => w.laptop.joins.facts().rev === w.backend.hub.wanted(w.laptop.machine).rev && w.desk.joins.facts().rev === w.backend.hub.wanted(w.desk.machine).rev, 'both ends to have the last state')
  assert.equal((await calling(w)).status, 200)
  await eventually(() => w.desk.joins.facts().state?.callers[0]?.lastUsedAt, 'the use to be reported')
  await sleep(100)
  const [asked, changes, polls] = [w.backend.hub.asked.length, w.desk.changes, w.desk.polls]
  assert.equal((await calling(w)).status, 200)
  await eventually(() => w.desk.polls >= polls + 3, 'three more polls')
  assert.equal(w.backend.hub.asked.length, asked)
  assert.equal(w.desk.changes, changes)
  const { state } = w.desk.joins.facts()
  assert.equal(Date.parse(state.callers[0].lastUsedAt) % (15 * 60_000), 0)
  assert.deepEqual(state, { address: w.address, version: '0.2.40', accounts: [{ id: 'a1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: row.id, lastUsedAt: state.callers[0].lastUsedAt, refused: null }], allowed: [], guests: [] })
})

test('forgetting a joined computer on the hub ends its key at once, and Legan hears it when it can', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  const key = w.laptop.use().key
  assert.equal(await w.desk.command(['list']), 0)
  assert.match(w.desk.said.join('\n'), /Laptop {2}\(has not used it yet\)/)
  w.desk.stop()
  assert.equal(await w.desk.command(['forget', 'laptop']), 0)
  assert.equal((await calling(w, key)).status, 401)
  assert.equal(row.state, 'joined')
  w.desk.said = []
  await w.desk.command(['list'])
  assert.match(w.desk.said.join('\n'), /No computer can use this hub yet/)

  w.backend.hub.faults = { answer: ['before', 'after'] }
  w.desk.stopped = false
  w.desk.start()
  await w.state(row, 'refused', 'removed_on_hub')
  await eventually(() => !w.desk.store.joined().length && !w.laptop.use(), 'both files to be empty')
  const again = w.press()
  await w.state(again, 'joined')
  assert.equal((await calling(w)).status, 200)
  assert.equal(await w.desk.command(['forget', 'Laptop']), 0)
  await w.state(again, 'refused', 'removed_on_hub')
  assert.deepEqual(w.desk.store.forgotten(), [row.id, again.id])
})

test('a computer that was forgotten on the hub stays out when another one is forgotten too', LINUX, async t => {
  const w = await world(t)
  const row = await w.joined()
  const [entry] = w.desk.store.joined()
  w.desk.stop()
  assert.equal(await w.desk.command(['forget', 'Laptop']), 0)
  w.desk.store.saveJoined([{ ...entry, id: 'join_other', name: 'Other' }])
  assert.equal(await w.desk.command(['forget', 'Other']), 0)
  assert.deepEqual(w.desk.store.forgotten(), [row.id, 'join_other'])
  w.desk.stopped = false
  w.desk.start()
  await w.state(row, 'refused', 'removed_on_hub')
  await eventually(() => !w.desk.store.joined().length, 'the hub to forget')
})

test('a name from Legan is saved without the characters that a terminal obeys', LINUX, async t => {
  const w = await world(t)
  await w.both()
  w.laptop.machine.name = `Lap\u001B]0;owned\u0007top\u202E${'x'.repeat(200)}`
  w.desk.machine.name = '\u001B\u009B'
  await w.state(w.press(), 'joined')
  const [{ name }] = w.desk.store.joined()
  assert.match(name, /^Lap \]0;owned top x+$/)
  assert.equal(name.length, 100)
  assert.equal(w.laptop.use().name, 'A computer without a name')
  await w.desk.command(['list'])
  assert.equal(await w.desk.command(['forget', name]), 0)
  assert.ok(w.desk.said.some(line => line.includes(name)))
  assert.doesNotMatch(w.desk.said.join(''), /[\p{Cc}\p{Cf}]/u)
})

test('a computer that was removed from Legan drops its joins, and keeps its accounts and the computers allowed by hand', LINUX, async t => {
  const w = await world(t)
  await w.both()
  const byHand = { id: 'c1', name: 'Mini', hash: 'd'.repeat(64), device: { id: 'nELSE', user: '7' }, addedAt: '2026-12-24T00:00:00.000Z' }
  w.desk.store.saveCallers([byHand])
  await w.state(w.press(), 'joined')
  await w.state(w.press(w.desk, w.desk), 'joined')
  assert.equal(w.desk.joins.facts().state.callers.some(one => one.join === 'c1'), false)
  w.desk.machine.revoked = true
  w.desk.joins.heard('changed')
  await eventually(() => w.desk.revoked, 'the hub to hear that it was removed')
  assert.deepEqual([w.desk.store.joined(), w.desk.use()], [[], null])
  assert.deepEqual([w.desk.store.callers(), w.desk.store.accounts().length], [[byHand], 1])
})

test('the key is in one file of the calling computer and nowhere else', LINUX, async t => {
  const w = await world(t)
  await w.joined()
  const { key } = w.laptop.use()
  assert.equal((await calling(w)).status, 200)
  await sleep(60)
  const files = readdirSync(w.dir, { recursive: true, withFileTypes: true }).filter(one => one.isFile()).map(one => join(one.parentPath, one.name))
  assert.deepEqual(files.filter(file => readFileSync(file, 'utf8').includes(key)), [join(w.laptop.home.home, 'hub-use.json')])
  const heard = JSON.stringify([w.backend.hub.asked, w.lines, [...w.backend.machines.values()], w.laptop.joins.facts(), w.desk.joins.facts(), process.env, process.argv])
  assert.ok(!heard.includes(key))
  assert.ok(!heard.includes(PROVIDER_KEY))
  assert.ok(secretFiles().some(file => file.endsWith('hub-use.json')))
})

test('a Windows computer protects its key, also after it ended before that, and never lets one in', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-join-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  const guarded = []
  const use = { join: 'j', name: 'Desktop', address: `${DESK_AT}:1`, device: { id: 'd', user: '7' }, key: 'k' }
  hubUse(home, { platform: 'win32', protect: file => guarded.push(file) }).save(use)
  assert.equal(guarded.length, 1)
  assert.throws(() => hubUse(home, { platform: 'win32', protect: () => { throw new Error('icacls') } }).save(use), /icacls/)
  assert.equal(existsSync(join(dir, 'hub-use.json')), false)
  hubUse(home).save(use)
  const sent = []
  const api = { hub: { wanted: async () => ({ rev: 'r', callers: [{ join: 'c', name: 'Laptop', hash: 'a'.repeat(64), address: LAPTOP_AT, state: 'offered' }], join: null }), answer: async body => void sent.push(body) } }
  const joins = createHubJoin({ home, api, network: tailnet().as(DESK_AT), log: () => {}, platform: 'win32', protect: file => guarded.push(file) })
  t.after(() => joins.close())
  await joins.start()
  assert.equal(guarded.length, 2)
  joins.heard('r')
  await eventually(() => sent.length, 'the refusal')
  assert.deepEqual(sent, [{ join: 'c', refused: 'windows_hub' }])
  assert.equal(joins.facts().state, null)
})

test('a process number that another program has now is not a hub that listens, nor is one without an address', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-join-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  const store = hubStore(home)
  const joins = createHubJoin({ home, api: {}, network: tailnet().as(DESK_AT), log: () => {}, lookMs: 10_000 })
  t.after(() => joins.close())
  const started = await bornAt(process.pid)
  store.setLive({ pid: process.pid, started: started - 1000, address: `${DESK_AT}:1` })
  await joins.start()
  assert.equal(joins.facts().state, null)

  const starting = createHubJoin({ home, api: {}, network: tailnet().as(DESK_AT), log: () => {}, lookMs: 10 })
  t.after(() => starting.close())
  store.setLive({ pid: process.pid, started, address: null })
  await starting.start()
  assert.equal(starting.facts().state, null)
  store.setLive({ pid: process.pid, started, address: `${DESK_AT}:1` })
  await eventually(() => starting.facts().state?.address === `${DESK_AT}:1`, 'the hub to be reported once it listens')
})

test('a computer says whether its hub is set to be on, also while no hub runs, and says it again when that changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-join-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  const store = hubStore(home)
  let changes = 0
  const joins = createHubJoin({ home, api: {}, network: tailnet().as(DESK_AT), log: () => {}, lookMs: 10, onChange: () => changes++ })
  t.after(() => joins.close())
  assert.deepEqual(joins.facts(), { rev: null, on: null, turn: null, state: null })
  await joins.start()
  assert.deepEqual(joins.facts(), { rev: null, on: false, turn: 0, state: null })
  store.saveSettings({ on: true, port: 4100 })
  const before = changes
  await eventually(() => joins.facts().on === true, 'the hub to be set to on')
  await sleep(50)
  assert.deepEqual([joins.facts(), changes], [{ rev: null, on: true, turn: 0, state: null }, before + 1])
  store.saveSettings({ on: false, port: 4100 })
  await eventually(() => joins.facts().on === false, 'the hub to be set to off')
  writeFileSync(join(store.folder, 'hub.json'), '{')
  await eventually(() => joins.facts().on === null, 'a setting that cannot be read')
})

test('the runner sends the field with every poll, asks once for what is new, and an old server hears nothing else', async t => {
  const { backend, start } = await runnerSetup(t)
  const { ended } = start()
  const [machine] = backend.machines.values()
  await eventually(() => machine.hub?.rev && machine.polls >= 4, 'the state to be applied', 10_000)
  assert.deepEqual([machine.hub.state, machine.hub.on], [null, false])
  assert.equal(backend.hub.asked.length, 1)
  backend.revoke()
  assert.equal(await ended, 'revoked')

  const old = await runnerSetup(t, { backend: { joins: false } })
  old.start()
  const [before] = old.backend.machines.values()
  await eventually(() => before.polls >= 4, 'four polls', 10_000)
  assert.deepEqual(before.hub, { rev: null, on: false, turn: 0, state: null, uses: null })
  assert.equal(old.backend.log.filter(({ route }) => route.includes('/hub')).length, 0)
})

async function runnerWithTeammates(t) {
  const one = await runnerSetup(t)
  const store = hubStore(one.home)
  store.mark([])
  const file = join(store.folder, 'forgotten.json')
  const saved = () => JSON.parse(readFileSync(file, 'utf8'))
  return { ...one, store, saved, forget: () => writeFileSync(file, JSON.stringify({ joins: saved().joins })) }
}

async function heardOften({ backend, start }) {
  start()
  const [machine] = backend.machines.values()
  await eventually(() => machine.hub?.rev && machine.polls >= 4, 'the state to be applied', 10_000)
  return async () => {
    const { polls } = machine
    await eventually(() => machine.polls >= polls + 3, 'later answers that bring nothing new', 10_000)
  }
}

test('the runner saves the time when Legan was heard, also with later answers that bring nothing new', POSIX, async t => {
  const one = await runnerWithTeammates(t)
  const more = await heardOften(one)
  await eventually(() => one.store.heard(), 'the time when Legan was heard')
  const from = Date.now()
  await more()
  one.forget()
  await eventually(() => one.saved().heard?.wall >= from, 'the time of a later answer')
  assert.equal(one.backend.hub.asked.length, 1)
})

test('on Windows, where no hub runs, the runner saves no time when Legan was heard', WINDOWS, async t => {
  const one = await runnerWithTeammates(t)
  const more = await heardOften(one)
  await more()
  assert.deepEqual([one.store.heard(), one.saved().heard, one.backend.hub.asked.length], [false, undefined, 1])
})

test('Legan’s refusal of a removed computer does not count as heard', POSIX, async t => {
  const { backend, config, start, store, saved, forget } = await runnerWithTeammates(t)
  const api = createApi(config)
  const asked = []
  let removed = false
  const poll = async (...given) => {
    asked.push(Date.now())
    if (removed) {
      forget()
      backend.revoke()
    }
    await sleep(5)
    return api.poll(...given)
  }
  const { ended } = start({ api: { ...api, poll } })
  await eventually(() => store.heard(), 'the time when Legan was heard')
  removed = true
  assert.equal(await ended, 'revoked')
  const { heard } = saved()
  assert.ok(!heard || heard.wall <= asked.at(-2), 'the time is that of an earlier answer')
})

test('the names two computers keep of each other are hidden', LINUX, async t => {
  const w = await world(t)
  const stored = 'QZ'.repeat(12)
  for (const one of [w.laptop, w.desk]) one.home.writeSources({ own: { address: 'https://models.example', key: stored } })
  await w.both()
  for (let at = 0; at <= stored.length; at++) {
    const name = `${at} ${'x'.repeat(99 - at - `${at} `.length)} ${stored} and more`
    w.laptop.machine.name = w.desk.machine.name = name
    await w.state(w.press(), 'joined')
    const kept = [w.laptop.use().name, w.desk.store.joined()[0].name]
    for (const one of kept) {
      assert.ok(one.startsWith(`${at} xxx`), one)
      assert.doesNotMatch(one, /[QZ]/)
    }
  }
})
