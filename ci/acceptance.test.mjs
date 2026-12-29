import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { freePort } from './acceptance/local.mjs'
import { parseCli, readCookie, refuseOnlineComputers, removeLeftovers, sortComputers } from './acceptance.mjs'

test('live mode needs an https origin and a cookie file', () => {
  assert.deepEqual(parseCli(['--site', 'https://legan.app', '--cookie-file', 'c.txt']), {
    mode: 'live', site: 'https://legan.app', cookieFile: 'c.txt', secondCookieFile: null, out: null, model: 'haiku', standIn: false, quick: false, claude: null,
  })
  assert.equal(parseCli(['--site', 'https://legan.app/', '--cookie-file', 'c', '--second-cookie-file', 'd']).secondCookieFile, 'd')
  assert.match(parseCli(['--site', 'https://legan.app']).error, /--cookie-file/)
  assert.match(parseCli(['--site', 'http://legan.app', '--cookie-file', 'c']).error, /https/)
  assert.match(parseCli(['--site', 'https://legan.app/app', '--cookie-file', 'c']).error, /origin only/)
  assert.match(parseCli(['--site', 'not a url', '--cookie-file', 'c']).error, /not a URL/)
  assert.match(parseCli(['--site', 'https://legan.app', '--cookie-file', 'c', '--quick']).error, /local mode/)
  assert.equal(parseCli(['--site', 'http://localhost:8788', '--cookie-file', 'c']).site, 'http://localhost:8788')
})

test('mistakes are named, not ignored', () => {
  assert.match(parseCli(['--cookie-file', 'c']).error, /go with --site/)
  assert.match(parseCli(['--sight', 'https://legan.app']).error, /sight/)
  assert.match(parseCli(['--model', 'haiku; rm -rf']).error, /not a model name/)
  assert.match(parseCli(['extra']).error, /extra/)
  assert.deepEqual(parseCli(['--help']), { help: true })
})

test('the cookie file may hold the cookie pair, a Cookie header or the bare token', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acceptance-cookie-'))
  const file = (name, text) => {
    writeFileSync(join(dir, name), text)
    return join(dir, name)
  }
  assert.equal(readCookie(file('a', '__Host-legan_session=abc123\n')), '__Host-legan_session=abc123')
  assert.equal(readCookie(file('b', 'Cookie: theme=dark; __Host-legan_session=abc123; other=1')), '__Host-legan_session=abc123')
  assert.equal(readCookie(file('c', '# signed in by the lead\nabc123')), '__Host-legan_session=abc123')
  assert.throws(() => readCookie(file('d', '  \n')), /empty/)
})

test('live mode refuses to start while the account already has a computer online', () => {
  assert.equal(refuseOnlineComputers([]), null)
  assert.equal(refuseOnlineComputers([{ id: 'mach_1', status: 'offline' }]), null)
  const refusal = refuseOnlineComputers([{ id: 'mach_1', status: 'online' }, { id: 'mach_2', status: 'offline' }])
  assert.match(refusal, /^This account already has 1 computer online\./)
  assert.match(refusal, /steps c1, g4 and g5 fail/)
  assert.match(refuseOnlineComputers([{ status: 'online' }, { status: 'online' }]), /already has 2 computers online/)
})

const computer = (id, name, status) => ({ id, name, status, lastSeenAt: '2026-12-18T09:00:00.000Z' })
const fakeApi = computers => {
  const removed = []
  return { removed, api: { machines: { list: async () => computers, remove: async id => void removed.push(id) } } }
}

test('offline leftovers of an earlier run are removed and other offline computers are only named', async () => {
  const { api, removed } = fakeApi([computer('mach_old', 'Acceptance computer', 'offline'), computer('mach_laptop', 'Laptop', 'offline')])
  const said = []
  const result = await removeLeftovers(api, await api.machines.list(), line => said.push(line))
  assert.deepEqual(result, { removed: ['mach_old'], others: ['mach_laptop'] })
  assert.deepEqual(removed, ['mach_old'])
  assert.match(said[0], /Removed 1 offline “Acceptance computer” left by an earlier run: mach_old/)
  assert.match(said[1], /Left alone, offline: “Laptop” \(mach_laptop/)
})

test('an online computer named like the script’s own is still someone else’s', () => {
  const computers = [computer('mach_x', 'Acceptance computer', 'online')]
  assert.match(refuseOnlineComputers(computers), /1 computer online/)
  assert.deepEqual(sortComputers(computers), { leftovers: [], others: [] })
})

test('a port is given out once, only while it is free, and never from the numbers the system hands out by itself', async () => {
  const ports = await Promise.all(Array.from({ length: 40 }, () => freePort()))
  assert.equal(new Set(ports).size, 40)
  assert.ok(ports.every(port => port >= 20_000 && port < 32_768))
  const taken = createServer().listen(0, '127.0.0.1')
  await once(taken, 'listening')
  const [first, second] = ports
  const free = await freePort()
  const next = [first, second, taken.address().port, free, free + 1]
  try {
    const got = await freePort(() => next.shift() ?? 20_000 + Math.floor(Math.random() * 12_768))
    assert.ok(![...ports, taken.address().port, free].includes(got))
  } finally {
    taken.close()
  }
})
