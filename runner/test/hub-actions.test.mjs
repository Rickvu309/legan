import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Refused, Revoked, Unreachable } from '../api.mjs'
import { legan } from '../home.mjs'
import { HUB_REASONS, createHubActions } from '../hub-actions.mjs'
import { newInvitation } from '../hub-invite.mjs'
import { hubServiceOf, recordOf } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { ciOnly } from './real-processes.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const HERE = '127.0.0.1'

async function door(t) {
  const server = createServer()
  await new Promise(ok => server.listen(0, HERE, ok))
  t.after(() => server.close())
  return server.address().port
}

function setup(t, { service, ...more } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-actions-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const store = hubStore(home)
  const calls = []
  const told = []
  const stub = {
    canTurnOn() {}, canTurnOff() {}, current: () => true, lasts: () => 'It stays.',
    start() { calls.push('start') }, remove() { calls.push('remove') }, ...service,
  }
  const actions = createHubActions({
    home, store, config: { token: 'made-up' }, network: { address: async () => HERE }, api: { me: async () => ({ hub: true }) },
    command: line => `legan hub ${line}`, tell: line => told.push(line), startMs: 200, finishMs: 0, againMs: 50, myRecord: async () => ({ pid: 1 }), ...more, service: stub,
  })
  return { dir, home, store, actions, calls, told }
}

const failing = error => async () => { throw error }

test('each thing that keeps a hub off has a word, and nothing is changed', POSIX, async t => {
  for (const [word, more] of Object.entries({
    not_connected: { config: {} },
    revoked: { api: { me: failing(new Revoked('gone')) } },
    legan_unreachable: { api: { me: failing(new Unreachable('down')) } },
    legan_refused: { api: { me: failing(new Refused(429, 'too_many', 'Too many requests.')) } },
    not_open: { api: { me: async () => ({}) } },
    no_tailscale: { network: { address: async () => null } },
    no_start_time: { myRecord: failing(new Error('no start')) },
    another_legan: { service: { canTurnOn: failing(Object.assign(new Error('Another Legan.'), { reason: 'another_legan' })) } },
    failed: { service: { canTurnOn: failing(Object.assign(new Error('Something else.'), { reason: 'toString' })) } },
  })) {
    const { store, actions, calls, told } = setup(t, more)
    const { ok, reason, state, lines } = await actions.on()
    assert.deepEqual([ok, reason, state, lines.length, told, calls], [false, word, null, 1, [], []])
    assert.equal(store.settings().on, false)
  }
})

test('a hub that is turned on and doesn’t answer yet says what it waits for', ciOnly(POSIX), async t => {
  const silent = setup(t)
  assert.equal((await silent.actions.on()).reason, 'not_listening')
  assert.deepEqual([silent.calls, silent.store.settings().on], [['start'], true])

  const taken = setup(t)
  taken.store.saveSettings({ on: true, port: await door(t) })
  assert.equal((await taken.actions.on()).reason, 'port_taken')

  let asked = 0
  const dropped = setup(t, { network: { address: async () => asked++ ? null : HERE } })
  assert.equal((await dropped.actions.on()).reason, 'waits_for_tailscale')

  const [me, parent] = [await recordOf(process.pid), await recordOf(process.ppid)]
  for (const [word, stuck] of [['stuck', true], ['earlier_ending', undefined]]) {
    const after = setup(t)
    after.store.saveSettings({ on: true, port: 20_000 })
    after.store.setLive({ ...me, address: null, before: [{ ...parent, stuck }] })
    const { ok, reason, lines } = await after.actions.on()
    assert.deepEqual([ok, reason], [false, word])
    assert.ok(lines[0].includes(`process ${process.ppid}`))
  }
})

test('on, status and off say what happened, and on says if this press began it', POSIX, async t => {
  const { store, actions, calls } = setup(t)
  assert.deepEqual(await actions.status(), { ok: true, state: 'off', reason: null, lines: ['The hub is off. Turn it on with: legan hub on'] })
  store.saveSettings({ on: true, port: 20_000 })
  assert.equal((await actions.status()).reason, 'not_running')
  const address = `${HERE}:${await door(t)}`
  store.setLive({ ...await recordOf(process.pid), address })
  const found = await actions.on()
  assert.deepEqual([found.ok, found.state, found.began, calls], [true, 'on', undefined, []])
  assert.equal((await actions.status()).state, 'on')

  const fresh = setup(t, { service: { async start() { fresh.store.setLive({ ...await recordOf(process.pid), address }) } } })
  const begun = await fresh.actions.on()
  assert.deepEqual([begun.ok, begun.state, begun.began, begun.lines], [true, 'on', true, [`The hub is on, at http://${address}. Only computers that you allow can use it, over Tailscale.`, 'It stays.']])

  const away = setup(t, { network: { address: async () => null } })
  away.store.saveSettings({ on: true, port: 20_000 })
  assert.equal((await away.actions.status()).reason, 'tailscale_off')
})

test('off ends the codes nobody used, and says so when it can’t or when the hub goes on', POSIX, async t => {
  const plain = setup(t)
  plain.store.saveSettings({ on: true, port: 20_000 })
  plain.store.addInvitation(newInvitation({ name: 'An', address: '100.64.0.1:20000' }).invitation)
  const ended = await plain.actions.off()
  assert.deepEqual([ended.ok, ended.state, ended.lines.length, plain.calls, plain.store.invitations(), plain.store.settings().on], [true, 'off', 2, ['remove'], [], false])

  const broken = setup(t)
  broken.store.saveInvitations([])
  writeFileSync(join(broken.store.folder, 'invites.json'), '{')
  const kept = await broken.actions.off()
  assert.deepEqual([kept.ok, kept.reason, kept.lines.length], [false, 'codes_kept', 2])

  const going = setup(t, { finishMs: -5000 })
  going.store.setLive({ ...await recordOf(process.pid), address: null })
  assert.equal((await going.actions.off()).reason, 'still_stopping')
})

test('what the service refuses has a word from the list, and nothing else gets one', POSIX, t => {
  const { home, store } = setup(t)
  assert.ok(hubServiceOf(home, store))
  const source = readFileSync(new URL('../hub-service.mjs', import.meta.url), 'utf8')
  const words = [...source.matchAll(/throw refused\('(\w+)'/g)].map(([, word]) => word)
  assert.deepEqual([...new Set(words)].toSorted(), ['another_legan', 'no_systemd', 'service_refused', 'stuck'])
  const own = [...readFileSync(new URL('../hub-actions.mjs', import.meta.url), 'utf8').matchAll(/(?:didNot\(|reason: |reason : )'(\w+)'/g)].map(([, word]) => word)
  assert.deepEqual([...new Set([...words, ...own])].toSorted(), HUB_REASONS.toSorted())
})
