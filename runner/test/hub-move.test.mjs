import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as run } from 'node:test'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { hashOf } from '../hub-callers.mjs'
import { createHubJoin, hubUse, useSecrets } from '../hub-join.mjs'
import { createHub } from '../hub-listen.mjs'
import { openNear } from '../hub-near.mjs'
import { createHubRequests } from '../hub-requests.mjs'
import { hubStore } from '../hub-store.mjs'
import { splitAddress } from '../tailscale.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { eventually, sleep } from './harness.mjs'
import { bytesOf, standInProvider } from './hub-provider.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address', timeout: 30_000 }
const test = (name, body) => run(name, LINUX, body)
const [LAPTOP_AT, DESK_AT, STUDIO_AT] = ['127.0.0.1', '127.0.0.2', '127.0.0.3']
const device = (id, address) => ({ id, user: '7', tagged: false, routes: [], addresses: [address] })
const DEVICES = { [LAPTOP_AT]: device('nLAPTOP', LAPTOP_AT), [DESK_AT]: device('nDESK', DESK_AT), [STUDIO_AT]: device('nSTUDIO', STUDIO_AT) }
const networkOf = own => ({
  allowed: address => address.startsWith('127.'), held: address => address === own, address: async () => own, whois: async address => DEVICES[address] ?? null,
  devices: async () => Object.entries(DEVICES).map(([address, one]) => ({ ...one, name: one.id, self: address === own })),
})

const ask = (address, key) => new Promise((ok, no) => {
  const { host, port } = splitAddress(address)
  request({ host, port, method: 'POST', path: '/v1/messages', localAddress: LAPTOP_AT, agent: false, headers: { 'x-api-key': key } }, res => ok(bytesOf(res).then(() => res.statusCode))).once('error', no).end('{"model":"m"}')
})

async function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-move-'))
  const backend = await fakeBackend({ holdMs: 100 })
  const provider = await standInProvider(t)
  const lines = []
  const closes = []
  async function computer(name, own) {
    const home = legan(join(dir, name))
    const { token, machineId } = await createApi({ server: backend.url }).pair({ code: backend.pairingCode(), name, os: 'Linux' })
    home.writeConfig({ server: backend.url, machineId, name, token })
    const one = { name, own, home, machine: backend.machines.get(machineId), api: createApi({ server: backend.url, token }), store: hubStore(home), network: networkOf(own), joins: null, uses: () => hubUse(home).all() }
    one.start = (more = {}) => {
      one.joins?.close()
      const joins = createHubJoin({ home, api: one.api, network: one.network, version: '0.2.218', log: line => lines.push(line), lookMs: 20, retryMs: [20, 40], silentMs: 200, lifeMs: 500, ...more })
      one.joins = joins
      void (async () => {
        await joins.start()
        while (one.joins === joins) {
          const answer = await one.api.poll({ agents: [], running: [], hub: joins.facts() }).catch(error => ({ error }))
          if (one.joins !== joins) return
          if (answer.error) await sleep(20)
          else joins.heard(answer.hub)
        }
      })()
      return one
    }
    one.stop = () => { one.joins?.close(); one.joins = null }
    closes.push(async () => one.stop())
    return one
  }
  async function hub(name, own) {
    const one = await computer(name, own)
    one.store.saveSettings({ ...one.store.settings(), on: true, port: 24_000 + Math.floor(Math.random() * 8000) })
    one.store.saveAccounts([{ id: 'a1', kind: 'key', label: `Key of ${name}`, form: 'anthropic', address: provider.address, key: `sk-planted-${name}-0123456789`, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }])
    one.open = async () => {
      one.door = createHub({ home: one.home, network: one.network, log: line => lines.push(line), lookMs: 30, seenMs: 20, fresh: { askMs: 0, keepMs: 1 } })
      one.address = (await one.door.start()).address
    }
    await one.open()
    closes.push(() => one.door.close({ waitMs: 0 }))
    return one
  }
  const [laptop, desk, studio] = [await computer('Laptop', LAPTOP_AT), await hub('Desktop', DESK_AT), await hub('Studio', STUDIO_AT)]
  t.after(async () => {
    for (const close of closes) await close()
    await backend.close()
    await sleep(30)
    rmSync(dir, { recursive: true, force: true })
  })
  for (const one of [desk, studio]) one.start()
  await eventually(() => desk.machine.hub?.state && studio.machine.hub?.state, 'both hubs to be reported')
  laptop.start()
  const old = backend.hub.press(laptop.machine, desk.machine)
  await eventually(() => old.state === 'joined', 'the first join')
  const call = (hub, use) => ask(hub.address, use.key)
  const works = async () => {
    const { now } = laptop.uses()
    return !!now && await call(now.name === 'Desktop' ? desk : studio, now) === 200
  }
  const prepared = async () => {
    const next = backend.hub.prepare(laptop.machine, studio.machine)
    await eventually(() => next.state === 'joined' && laptop.uses().next, 'the second place to be ready')
    return next
  }
  const changes = next => backend.hub.change(next, { go: true })
  const moved = () => eventually(() => laptop.uses().now?.name === 'Studio' && backend.hub.rows.get(old.id)?.place !== 'current', 'the change-over')
  return { dir, backend, lines, laptop, desk, studio, old, call, works, prepared, changes, moved }
}

test('a computer prepares the second hub, stays with the first until it is told, then changes in one step and leaves the first when Legan says so', async t => {
  const w = await world(t)
  const next = await w.prepared()
  const before = w.laptop.uses()
  assert.deepEqual([before.now.join, before.next.join, before.left], [w.old.id, next.id, null])
  assert.notEqual(before.now.key, before.next.key)
  assert.equal(await w.works(), true)
  w.changes(next)
  await w.moved()
  const after = w.laptop.uses()
  assert.deepEqual([after.now, after.next, after.left], [before.next, null, before.now])
  assert.deepEqual([await w.call(w.studio, after.now), await w.call(w.desk, after.left)], [200, 200])
  w.backend.hub.stop(w.old)
  await eventually(() => !w.laptop.uses().left, 'the old key to go')
  await eventually(async () => await w.call(w.desk, after.left) === 401, 'the old hub to refuse the old key')
  assert.equal(await w.works(), true)
})

test('a new hub that doesn’t answer changes nothing, and the computer changes over once it does', async t => {
  const w = await world(t)
  const next = await w.prepared()
  w.studio.stop()
  await w.studio.door.close({ waitMs: 0 })
  w.changes(next)
  await eventually(() => w.lines.some(line => line.includes('doesn’t answer this computer yet')), 'the reason in the log')
  assert.deepEqual([w.laptop.uses().now.join, await w.works(), w.old.place], [w.old.id, true, 'current'])
  await w.studio.open()
  w.studio.start()
  await w.moved()
  assert.equal(await w.works(), true)
})

test('a computer that ended after any step goes on with the move, and always has a hub that lets it in', async t => {
  const steps = ['before the offer', 'after the offer', 'before the last look at the hub', 'after the files changed', 'after Legan was told']
  for (const step of steps) {
    const w = await world(t)
    const { api } = w.laptop
    const { offer, moved } = api.hub
    let stopped = false
    const ending = (before, after, run) => async body => {
      if (stopped || (step !== before && step !== after)) return run(body)
      stopped = true
      if (step === after) await run(body)
      w.laptop.stop()
      throw new Error('This computer ended here.')
    }
    api.hub.offer = ending('before the offer', 'after the offer', offer)
    api.hub.moved = ending('after the files changed', 'after Legan was told', moved)
    const next = w.backend.hub.prepare(w.laptop.machine, w.studio.machine)
    const settle = async done => eventually(async () => {
      assert.equal(await w.works(), true, step)
      if (!w.laptop.joins) w.laptop.start()
      return done()
    }, step)
    await settle(() => next.state === 'joined' && w.laptop.uses().next)
    if (step === 'before the last look at the hub') w.laptop.stop()
    w.changes(next)
    await settle(() => next.place === 'current' && w.laptop.uses().now.join === next.id)
    assert.equal(stopped, step !== 'before the last look at the hub')
    assert.deepEqual([step, w.old.place, w.laptop.uses().left?.join, await w.works()], [step, 'leaving', w.old.id, true])
  }
})

test('the change-over that Legan never heard of is told again, and nothing is changed twice', async t => {
  const w = await world(t)
  const { api } = w.laptop
  const { moved } = api.hub
  let lost = 3
  api.hub.moved = body => {
    if (lost-- > 0) throw new Error('The network is gone.')
    return moved(body)
  }
  w.changes(await w.prepared())
  await w.moved()
  const { now, left } = w.laptop.uses()
  assert.deepEqual([now.name, left.name, w.lines.filter(line => line === 'hub: this computer uses the hub on Studio now.').length], ['Studio', 'Desktop', 1])
})

test('going back before the change-over drops the second key only, and after it the first hub is used again with its old key', async t => {
  const w = await world(t)
  const first = await w.prepared()
  const { now: old } = w.laptop.uses()
  w.backend.hub.stop(first)
  await eventually(() => !w.laptop.uses().next, 'the second key to go')
  assert.deepEqual([w.laptop.uses().now, await w.works()], [old, true])
  const next = await w.prepared()
  w.changes(next)
  await w.moved()
  w.backend.hub.rows.delete(next.id)
  w.backend.hub.change(w.old, { place: 'current' })
  await eventually(() => w.laptop.uses().now?.name === 'Desktop' && !w.laptop.uses().left, 'the way back')
  assert.deepEqual([w.laptop.uses().now, await w.works()], [old, true])
})

test('a job that began on the old hub ends there, and one that begins after the change-over uses the new one', async t => {
  const w = await world(t)
  const door = join => openNear({ home: w.laptop.home, join, kind: 'chat', network: w.laptop.network, limits: {}, log: line => w.lines.push(line) })
  const running = await door(w.old.id)
  t.after(() => running.close())
  const next = await w.prepared()
  w.changes(next)
  await w.moved()
  const fresh = await door(next.id)
  t.after(() => fresh.close())
  assert.deepEqual([await running.answers(), await fresh.answers()], [true, true])
  let ended = null
  running.ended.then(fact => { ended = fact; return fact }, () => {})
  assert.equal(ended, null)
  w.backend.hub.stop(w.old)
  await eventually(async () => !hubUse(w.laptop.home).of(w.old.id), 'the old key to go')
  await assert.rejects(async () => {
    const late = await door(w.old.id)
    try { if (!await late.answers()) throw new Error('It has no hub.') } finally { await late.close() }
  })
  assert.equal(await fresh.answers(), true)
})

test('both keys are hidden in what a computer says, and are in its one private file only', async t => {
  const w = await world(t)
  const next = await w.prepared()
  const { next: use, now: old } = w.laptop.uses()
  assert.deepEqual(useSecrets(w.laptop.home).toSorted(), [old.key, use.key].toSorted())
  w.changes(next)
  await w.moved()
  assert.deepEqual(useSecrets(w.laptop.home).toSorted(), [old.key, use.key].toSorted())
  assert.ok([use.key, old.key].every(key => w.laptop.home.secrets().includes(key)))
  const secrets = [use.key, old.key, ...['Desktop', 'Studio'].map(name => `sk-planted-${name}-0123456789`)]
  const said = JSON.stringify([w.backend.hub.asked, [...w.backend.hub.rows.values()].map(({ hash, address, state, place }) => [hash, address, state, place]), w.lines])
  for (const secret of secrets) assert.ok(!said.includes(secret))
  assert.ok(said.includes(hashOf(use.key)))
  for (const file of readdirSync(w.laptop.home.home, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const text = readFileSync(join(file.parentPath, file.name), 'latin1')
    for (const secret of [use.key, old.key]) assert.ok(file.name === 'hub-use.json' || !text.includes(secret), file.name)
  }
})

test('a hub that is back and has to turn off is not told that it may answer; one that was turned on by hand since is', async t => {
  for (const byHand of [false, true]) {
    const w = await world(t)
    const { desk } = w
    desk.stop()
    w.backend.hub.off.set(desk.machine, { request: 'hrq_1', turn: 0 })
    if (byHand) desk.store.saveSettings({ ...desk.store.settings(), turn: 1 })
    desk.store.saveWait('a new wait')
    desk.start()
    if (byHand) await eventually(() => desk.store.confirmed() === 'a new wait', 'the hub to hear that it may answer')
    else {
      await sleep(400)
      assert.notEqual(desk.store.confirmed(), 'a new wait')
    }
  }
})

test('a kept "turn off" is carried out unless somebody turned the hub on by hand since, and says so then', async () => {
  for (const [turn, since, done] of [[0, 0, true], [3, 3, true], [2, 5, true], [4, 3, false], [1, 0, false]]) {
    const said = []
    let offs = 0
    const api = { hub: { requests: { start: async () => ({ action: 'hub_off', turn: since }), answer: async body => { said.push(body) } } } }
    const requests = createHubRequests({ home: null, network: null, api, log: () => {}, platform: 'linux', actions: () => ({ off: async () => { offs++; return { ok: true, state: 'off', reason: null, lines: [] } } }), unfinished: () => null, turn: () => turn, retryMs: [1], answerForMs: 100 })
    await requests.take({ request: 'hrq_1' })
    assert.deepEqual([offs, said], done ? [1, [{ request: 'hrq_1', done: true }]] : [0, [{ request: 'hrq_1', failed: 'turned_on_since' }]])
  }
})

test('a teammate’s hub that a computer uses by a code is not replaced by a move', async t => {
  const w = await world(t)
  w.backend.hub.stop(w.old)
  await eventually(() => !w.laptop.uses().now, 'the first key to go')
  const guest = { join: 'guest_1', by: 'code', name: 'Mira', address: w.desk.address, device: { id: 'nDESK', user: '7' }, key: 'made-up-key-of-a-guest' }
  const next = await w.prepared()
  hubUse(w.laptop.home).save(guest)
  w.changes(next)
  await sleep(300)
  assert.deepEqual([w.laptop.uses().now, next.place], [guest, 'next'])
})

test('a computer changes over only when Legan knows its newest key for the new hub', async t => {
  const w = await world(t)
  const next = await w.prepared()
  const { key } = w.laptop.uses().next
  const { offer } = w.laptop.api.hub
  const offered = []
  w.laptop.api.hub.offer = async body => { offered.push(body.hash) }
  w.changes(Object.assign(next, { hash: 'f'.repeat(64) }))
  await eventually(() => offered.length > 0)
  await sleep(300)
  assert.deepEqual([w.laptop.uses().next?.key, w.laptop.uses().left], [key, null])
  offered.length = 0
  w.laptop.api.hub.offer = body => { offered.push(body.hash); return offer(body) }
  w.changes(Object.assign(next, { hash: 'e'.repeat(64) }))
  await w.moved()
  assert.deepEqual([offered.slice(0, 1), w.lines.filter(line => line.includes('doesn’t answer this computer yet'))], [[hashOf(key)], []])
})
