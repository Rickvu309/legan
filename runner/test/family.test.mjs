import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import child from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { setImmediate as turn } from 'node:timers/promises'
import test from 'node:test'

const UNIX = { skip: process.platform === 'win32' && 'Windows ends the whole tree by itself' }
const FAMILY = new URL('../family.mjs', import.meta.url).href
const MARK = 'made-up-mark'
const BOOT = 'made-up-boot'
const [ROOT, FIRST, SECOND, THIRD, STRANGER, HELPER] = [1, 2, 3, 4, 5, 6].map(number => 2 ** 30 + number)
const BEFORE = -3600
const LATER = 120
const USER = 501
let loaded = 0

function macDate(seconds) {
  const [day, date, month, year, time] = new Date(seconds * 1000).toUTCString().replace(',', '').split(' ')
  return `${day} ${month} ${date} ${time} ${year}`
}

async function madeUpComputer(t, platform) {
  const there = new Map()
  const sent = []
  const lists = []
  const waiting = []
  const on = { signal() {} }
  const state = { holds: false, refuses: () => false, silent: () => false, fails: () => false, listMs: 10, user: USER }
  const began = Math.floor(Date.now() / 1000)
  let clock = 1000
  const begins = (pid, { parent = 1, group = pid, session = group, at = 60, marked = false, user = USER, dead = false } = {}) => there.set(pid, { parent, group, session, at, marked, user, dead })
  const said = marks => [...there].map(([pid, one]) => `${pid} ${one.parent} ${one.group} ${one.user} ${one.dead ? 'Z' : 'S'} ${macDate(began + one.at)}${marks ? ` program${one.marked ? ` LEGAN_KEPT=${MARK}` : ''}` : ''}\n`).join('')

  t.mock.method(performance, 'now', () => clock)
  t.mock.method(process, 'kill', (pid, name) => {
    if (!there.has(pid)) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    if (state.refuses(pid)) {
      clock += name === 0 ? 100 : 0
      throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
    }
    if (name === 0) {
      if (pid !== 1) clock += 100
      return true
    }
    sent.push(`${name} ${pid}`)
    if (name === 'SIGKILL') there.delete(pid)
    on.signal(name, pid)
    return true
  })

  const real = { execFile: child.execFile, readFileSync: fs.readFileSync, readdirSync: fs.readdirSync }
  child.execFile = (file, args, options, done) => {
    assert.equal(file, '/bin/ps')
    const marks = args.includes('-Eww')
    const list = said(marks)
    lists.push(list)
    const late = lists.length < 40 && (state.silent(marks) || state.listMs > options.timeout)
    clock += late ? options.timeout : state.listMs
    if (late || state.fails(marks)) setImmediate(() => done(new Error('No answer in time')))
    else if (state.holds) waiting.push(() => done(null, list, ''))
    else setImmediate(() => done(null, list, ''))
    return { pid: 0 }
  }
  const owners = { getuid: process.getuid, geteuid: process.geteuid }
  Object.assign(process, { getuid: () => state.user, geteuid: () => state.user })
  t.after(() => { Object.assign(process, owners) })
  const files = path => {
    if (path === '/proc/sys/kernel/random/boot_id') return `${BOOT}\n`
    const [, pid, name] = /^\/proc\/(\d+)\/(stat|environ)$/.exec(path) ?? []
    const one = there.get(Number(pid))
    if (!one) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    if (name === 'environ') return one.marked ? `LEGAN_KEPT=${MARK}\0` : ''
    return `${pid} (program) S ${[one.parent, one.group, one.session, ...Array(13).fill(0), 1, 0, 100_000 + one.at].join(' ')}`
  }
  const inProc = path => typeof path === 'string' && /^\/proc(?:\/|$)/.test(path)
  if (platform === 'linux') {
    fs.readFileSync = (path, ...more) => inProc(path) ? files(path) : real.readFileSync(path, ...more)
    fs.readdirSync = (path, ...more) => {
      if (!inProc(path)) return real.readdirSync(path, ...more)
      if (path === '/proc') clock += state.listMs
      return [...there.keys()].map(String)
    }
  }
  syncBuiltinESMExports()
  t.after(() => {
    child.execFile = real.execFile
    Object.assign(fs, { readFileSync: real.readFileSync, readdirSync: real.readdirSync })
    syncBuiltinESMExports()
  })

  const here = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...here, value: platform })
  let code
  try {
    code = await import(`${FAMILY}?made-up=${++loaded}`)
  } finally {
    Object.defineProperty(process, 'platform', here)
  }
  begins(1, { parent: 0, at: BEFORE, user: 0 })
  begins(ROOT, { at: 0 })
  return { ...code, begins, goes: pid => there.delete(pid), left: () => [...there.keys()].filter(pid => pid !== 1 && pid !== ROOT), sent, lists, on, state, answer: () => { for (const done of waiting.splice(0)) done() } }
}

test('a run ends what its first process left in its group', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  const run = mac.family(ROOT, MARK)
  await run.look()
  mac.goes(FIRST)
  mac.begins(SECOND, { group: FIRST, at: LATER })
  mac.begins(STRANGER, { at: LATER })
  assert.equal(await run.end(), 0)
  assert.deepEqual(mac.left(), [STRANGER])
  assert.deepEqual(mac.sent, [`SIGSTOP ${SECOND}`, `SIGKILL ${SECOND}`])
})

test('a run ends what its first process left running', UNIX, async t => {
  const linux = await madeUpComputer(t, 'linux')
  linux.begins(FIRST, { parent: ROOT })
  const run = linux.family(ROOT, MARK)
  await run.look()
  linux.goes(FIRST)
  linux.begins(SECOND, { session: FIRST, at: LATER })
  linux.begins(STRANGER, { at: LATER })
  assert.equal(await run.end(), 0)
  assert.deepEqual(linux.left(), [STRANGER])
})

test('a process that began before the run is never part of it', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  const run = mac.family(ROOT, MARK)
  await run.look()
  mac.begins(SECOND, { group: FIRST, at: BEFORE })
  mac.begins(THIRD, { at: BEFORE, marked: true })
  assert.equal(await run.end(), 0)
  assert.deepEqual(mac.left(), [SECOND, THIRD])
})

test('a number that another process has taken no longer counts for the run, nor does its group', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  const run = mac.family(ROOT, MARK)
  await run.look()
  mac.goes(FIRST)
  mac.begins(FIRST, { at: LATER })
  mac.begins(SECOND, { parent: FIRST, group: FIRST, at: LATER })
  assert.equal(await run.end(), 0)
  assert.deepEqual([mac.left(), mac.sent], [[FIRST, SECOND], []])
})

test('after the computer started again only the mark of an earlier run counts, not its numbers', UNIX, async t => {
  const linux = await madeUpComputer(t, 'linux')
  linux.begins(FIRST, { at: LATER })
  linux.begins(SECOND, { marked: true })
  const started = `earlier-boot ${100_000 + LATER}`
  assert.equal(await linux.endLeft({ pid: ROOT, started, mark: MARK, child: { pid: FIRST, started } }, 200), 0)
  assert.deepEqual(linux.left(), [FIRST])
})

test('every process of a run is held before the first is ended, also one that began meanwhile', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.on.signal = (name, pid) => { if (name === 'SIGSTOP' && pid === FIRST) mac.begins(SECOND, { parent: FIRST, at: LATER }) }
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.deepEqual(mac.sent, [`SIGSTOP ${FIRST}`, `SIGSTOP ${SECOND}`, `SIGKILL ${FIRST}`, `SIGKILL ${SECOND}`])
  assert.deepEqual(mac.left(), [])
})

test('a run is over only when a new list of processes shows nothing of it', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.on.signal = (name, pid) => { if (name === 'SIGKILL' && pid === FIRST) mac.begins(SECOND, { at: LATER, marked: true }) }
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.deepEqual(mac.left(), [])
})

test('the end of a run waits for a look that has begun, and uses what it saw', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  const run = mac.family(ROOT, MARK)
  mac.state.holds = true
  void run.look()
  mac.state.holds = false
  mac.goes(FIRST)
  mac.begins(SECOND, { group: FIRST, at: LATER })
  const ended = run.end()
  for (let turns = 0; turns < 5; turns++) await turn()
  assert.equal(mac.lists.length, 1)
  mac.answer()
  assert.equal(await ended, 0)
  assert.deepEqual(mac.left(), [])
})

test('a list of processes that never comes is given up in time, and the end says that something may be left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.state.silent = () => true
  assert.equal(await mac.family(ROOT, MARK).end(), 1)
})

test('a process that ends by itself just before its turn does no harm', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.begins(SECOND, { parent: FIRST })
  mac.on.signal = (name, pid) => { if (name === 'SIGKILL' && pid === FIRST) mac.goes(SECOND) }
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.deepEqual(mac.left(), [])
})

test('what the last list shows is ended and counted', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.state.listMs = 2600
  mac.on.signal = (name, pid) => { if (name === 'SIGKILL' && pid === FIRST) mac.begins(SECOND, { group: FIRST, at: LATER }) }
  assert.equal(await mac.family(ROOT, MARK).end(), 1)
  assert.deepEqual(mac.left(), [])
  assert.equal(mac.lists.length, 3)
})

test('the end of a run says that something may be left when it could not look again', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.state.listMs = 2600
  mac.state.fails = () => mac.lists.length > 2
  mac.on.signal = (name, pid) => { if (name === 'SIGSTOP' && pid === FIRST) mac.begins(SECOND, { group: FIRST, at: LATER }) }
  assert.equal(await mac.family(ROOT, MARK).end(), 1)
})

for (const platform of ['darwin', 'linux']) test(`the end of a run counts a process that takes no signal and is still there on ${platform}`, UNIX, async t => {
  const computer = await madeUpComputer(t, platform)
  computer.begins(FIRST, { parent: ROOT })
  computer.begins(SECOND, { parent: ROOT, user: 0 })
  computer.state.listMs = 500
  computer.state.refuses = pid => pid === SECOND
  assert.equal(await computer.family(ROOT, MARK).end(), 1)
  assert.deepEqual(computer.left(), [SECOND])
})

test('a computer that is only slow with its list ends a run in full', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.state.listMs = 4900
  mac.begins(FIRST, { parent: ROOT })
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.deepEqual(mac.left(), [])
})

test('the end of a run ends what it knows, never a stranger, and says when something may be left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.begins(SECOND, { group: SECOND })
  mac.begins(THIRD, { parent: FIRST, group: THIRD })
  const run = mac.family(ROOT, MARK)
  await run.look()
  mac.goes(THIRD)
  mac.begins(THIRD, { at: LATER })
  mac.state.silent = marks => marks
  assert.equal(await run.end(), 1)
  assert.deepEqual(mac.left(), [SECOND, THIRD])
})

test('a number that was ended is not signalled again when no more lists come', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.on.signal = (name, pid) => {
    if (name !== 'SIGKILL') return
    mac.begins(pid, { at: LATER })
    mac.state.silent = () => true
  }
  assert.equal(await mac.family(ROOT, MARK).end(), 1)
  assert.deepEqual(mac.sent, [`SIGSTOP ${FIRST}`, `SIGKILL ${FIRST}`])
  assert.deepEqual(mac.left(), [FIRST])
})

test('when the full list comes again, the end of a run says what it shows', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.state.fails = marks => marks && mac.left().length > 0
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.deepEqual(mac.left(), [])
})

for (const [what, lists, starts] of [['nothing left', 1, () => {}], ['one process left', 3, mac => mac.begins(FIRST, { parent: ROOT })]]) test(`the end of an ordinary run with ${what} asks for ${lists === 1 ? 'one list' : `${lists} lists`}`, async t => {
  const mac = await madeUpComputer(t, 'darwin')
  starts(mac)
  assert.equal(await mac.family(ROOT, MARK).end(), 0)
  assert.equal(mac.lists.length, lists)
})

function helperWith(reached, { sure = true, gone = true, oneUser = true } = {}) {
  const signals = []
  return {
    pid: HELPER, sure, oneUser, signals,
    ready: async () => {},
    reaches: async numbers => new Set(sure ? numbers.filter(pid => reached().includes(pid)) : []),
    signal: async (numbers, name) => { for (const pid of numbers) signals.push(`${name} ${pid}`) },
    over: async () => gone,
  }
}

test('a number that is gone when the helper is asked is settled by the lists after it', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(STRANGER, { at: LATER })
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => { mac.goes(STRANGER); return [] }))
  assert.equal(await run.end(), 0)
  assert.equal(mac.lists.length, 4)
})

test('with a helper only three clean lists in a row say that nothing is left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.state.fails = marks => marks && mac.lists.length === 3
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => []))
  assert.equal(await run.end(), 0)
  assert.equal(mac.lists.length, 7)
})

for (const [listMs, left] of [[4300, 0], [4400, 1]]) test(`with a helper and lists that take ${listMs / 1000} s the end says ${left ? 'that something may be left' : 'that nothing is left'}`, async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.state.listMs = listMs
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => []))
  const from = performance.now()
  assert.equal(await run.end(), left)
  assert.ok(performance.now() - from <= 13_000)
})

test('with a helper three clean lists follow also what is ended last', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.state.listMs = 2100
  mac.state.fails = () => { if (mac.lists.length === 2) mac.begins(FIRST, { parent: ROOT }); return false }
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => []))
  assert.equal(await run.end(), 0)
  assert.deepEqual([mac.left(), mac.sent, mac.lists.length], [[], [`SIGKILL ${FIRST}`], 6])
})

test('when each list names a number that is gone at once, the end says that something may be left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.state.listMs = 400
  let next = STRANGER + 10
  mac.begins(next, { at: LATER })
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => { mac.goes(next); mac.begins(++next, { at: LATER }); return [] }))
  assert.equal(await run.end(), 1)
  assert.deepEqual(mac.sent, [])
})

test('a helper that reaches no other program leaves each one alone, and the end says that nothing is left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(FIRST, { parent: ROOT })
  mac.begins(HELPER, { marked: true })
  mac.begins(STRANGER, { at: LATER })
  const helper = helperWith(() => [])
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helper)
  assert.equal(await run.end(), 0)
  assert.deepEqual([mac.left(), helper.signals], [[HELPER, STRANGER], []])
  assert.deepEqual(mac.sent, [`SIGSTOP ${FIRST}`, `SIGKILL ${FIRST}`])
})

for (const [what, state, sent] of [
  ['is not sure', { sure: false }, []],
  ['does not end', { gone: false }, [`SIGKILL ${HELPER}`]],
]) test(`the end of a run says that something may be left when its helper ${what}`, async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(HELPER, { marked: true })
  mac.begins(STRANGER, { at: LATER })
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => [], state))
  assert.equal(await run.end(), 1)
  assert.deepEqual(mac.sent, sent)
})

for (const [what, begins, lists] of [
  ['another user', mac => mac.begins(STRANGER, { at: LATER, user: 0 }), 3],
  ['a parent that is still there', mac => { mac.begins(THIRD); mac.begins(STRANGER, { at: LATER, parent: THIRD }) }, 3],
  ['a parent that has another user', mac => { mac.begins(THIRD, { user: 0 }); mac.begins(STRANGER, { at: LATER, parent: THIRD }) }, 3],
]) test(`a program with ${what} may end while the lists are read`, async t => {
  const mac = await madeUpComputer(t, 'darwin')
  begins(mac)
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => { mac.goes(STRANGER); return [] }))
  assert.equal(await run.end(), 0)
  assert.equal(mac.lists.length, lists)
})

test('a program that two lists saw outside the sandbox may end while a later one is read', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  mac.begins(STRANGER, { at: LATER })
  const run = mac.family(ROOT, MARK)
  run.helpedBy(helperWith(() => { if (mac.lists.length === 3) mac.goes(STRANGER); return [] }))
  assert.equal(await run.end(), 0)
  assert.equal(mac.lists.length, 3)
})

test('a list that names no program does not say that nothing is left', async t => {
  const mac = await madeUpComputer(t, 'darwin')
  for (const pid of [1, ROOT]) mac.goes(pid)
  mac.state.listMs = 2100
  assert.equal(await mac.family(ROOT, MARK).end(), 1)
})
