import assert from 'node:assert/strict'
import childProcess, { fork, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { once, type EventEmitter } from 'node:events'
import files, { readFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deserialize } from 'node:v8'
import { createEngine, DeckEngineError, missedPicture, type DeckFile, type Engine, type EngineLimits } from './engine.ts'
import { SETUP } from './painter.ts'
import { Helper, memoryMb, startConfined, type Allowed } from './sandbox.ts'
import { MOST_TEXT } from './wire.ts'

async function childrenNow(pid: number = process.pid): Promise<number[]> {
  const own = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '')).trim().split(' ').filter(Boolean).map(Number)
  return [...own, ...(await Promise.all(own.map(childrenNow))).flat()]
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

const MEMORY_MB = 700

function open(limits: Partial<EngineLimits> = {}) {
  const logs: Record<string, unknown>[] = []
  const write = (event: string, fields?: object) => void logs.push({ event, ...fields })
  const engine = createEngine({ working: 4, awake: 2, memoryMb: MEMORY_MB, togetherMb: 2_800, ...limits }, { info: write, warn: write })
  return { engine, logs }
}

type Sent = { account?: string; open?: () => Promise<boolean>; signal?: AbortSignal; deck?: DeckFile; bytes?: number }

const send = async (engine: Engine, runId: string, name: string, args: Record<string, unknown> = {}, { account = 'a', open: still = async () => true, signal, deck, bytes = 0 }: Sent = {}) => {
  const reply = await engine.request({
    account,
    runId,
    request: {
      url: 'https://legan.app/tools',
      method: 'POST',
      headers: [['content-type', 'application/json'], ['accept', 'application/json, text/event-stream'], ['mcp-protocol-version', '2025-06-18']],
      body: new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).padEnd(bytes)),
    },
    rev: 0,
    deck: async start => deck ?? start('Deck'),
    open: still,
    signal,
  })
  return { text: new TextDecoder().decode(reply.body), changed: reply.changed }
}
const deckId = (text: string) => /deck\\":\s*\\"([\w-]+)/.exec(text)?.[1]

test('one call returns ten slide pictures while another account gets its own picture', async t => {
  const { engine } = open()
  t.after(() => engine.end())
  const ready = async (account: string) => {
    const deck = deckId((await send(engine, account, 'airdesign_get_app_state', {}, { account })).text)
    return async (script: string) => {
      const { text } = await send(engine, account, 'airdesign_execute', { deck, script }, { account })
      return text.match(/"type":"image"/g)?.length ?? 0
    }
  }
  const [batch, single] = await Promise.all([ready('first'), ready('second')])
  assert.equal(await single('screenshot({ target: "s:3" })'), 1)
  const firstPicture = Promise.withResolvers<() => void>()
  let drawn = 0
  const original = Helper.prototype.send
  const watch = t.mock.method(Helper.prototype, 'send', function (this: Helper, message: unknown, sent: Parameters<typeof original>[1]) {
    if (message instanceof Uint8Array) {
      watch.mock.restore()
      this.on('message', reply => {
        if (reply instanceof Uint8Array && 'done' in deserialize(reply)) drawn++
      })
      return firstPicture.resolve(() => original.call(this, message, sent))
    }
    original.call(this, message, sent)
  })
  const ten = batch(`for (let i = 0; i < 10; i++) {
    const slide = insert({ kind: "slide" })
    insert({ parent: slide, kind: "icon", icon: "star", box: { x: 80, y: 240, w: 120, h: 120 } })
    insert({ parent: slide, kind: "block", block: "column", box: { x: 300, y: 240, w: 1400, h: 600 }, title: "", subtitle: "Orders", rows: [["May", 131 + i], ["June", 128]], focus: "June", source: "Sales book" })
    screenshot({ target: slide, limit: 10 })
  }`)
  const resume = await Promise.race([firstPicture.promise, ten])
  assert.ok(typeof resume === 'function')
  try {
    assert.equal(await single('update({ target: "s:4", text: "Orders" }); screenshot({ target: "s:3" })'), 1)
    assert.equal(drawn, 0)
  } finally {
    resume()
  }
  assert.equal(await ten, 10)
  assert.equal(drawn, 10)
})

test('a deck process that passes its memory cap is ended', async () => {
  const { engine, logs } = open({ memoryMb: 60 })
  engine.warm('a', 'greedy')
  for (let i = 0; i < 50 && !logs.some(log => log['reason'] === 'memory'); i++) await new Promise(resolve => setTimeout(resolve, 100))
  const ended = logs.find(log => log['reason'] === 'memory' && log['runId'] === 'greedy')
  assert.equal(ended?.['event'], 'decks.process_ended')
  assert.ok(Number(ended?.['peakMb']) > 60)
  engine.end()
})

for (const [many, reason] of [[1, 'memory'], [2, 'memory_shared']] as const) {
  test(`of ${many} files made at once in a process that passes its memory cap, each hears ${reason}`, async t => {
    const { engine } = open()
    const deck = (await send(engine, 'made', 'airdesign_execute', { deck: deckId((await send(engine, 'made', 'airdesign_get_app_state')).text), script: 'update({ target: "s:4", text: "Lease" })' })).changed!
    engine.end()
    readsMemory(t, () => 800)
    startsWith(t, stopped)
    const { engine: small } = open()
    t.after(() => small.end())
    const made = await Promise.allSettled(Array.from({ length: many }, () => small.file('a', 'pdf', deck)))
    assert.deepEqual(made.map(each => each.status === 'rejected' && (each.reason as DeckEngineError).reason), Array.from({ length: many }, () => reason))
  })
}

function readsMemory(t: TestContext, of: (pid: number) => number) {
  const promises = process.getBuiltinModule('node:fs/promises')
  const real = promises.readFile
  t.mock.method(promises, 'readFile', (async (path: string, ...rest: []) => {
    const pid = /^\/proc\/(\d+)\/status$/.exec(String(path))?.[1]
    return pid ? `RssAnon: ${of(Number(pid)) * 1024} kB` : real(path, ...rest)
  }) as typeof real)
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
}

async function usedEngine(t: TestContext, usedMb: number, freshMb: number) {
  let used: number | null = null
  readsMemory(t, pid => (used === null ? 100 : pid === used ? usedMb : freshMb))
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = (await send(engine, 'made', 'airdesign_execute', { deck: deckId((await send(engine, 'made', 'airdesign_get_app_state')).text), script: 'update({ target: "s:4", text: "Lease" })' })).changed!
  engine.close('made')
  await engine.file('a', 'pdf', deck)
  const known = new Set(await childrenNow())
  for (const pid of known) if ((await flagsOf(pid)).includes('--max-old-space-size=600')) used = pid
  assert.ok(used)
  process.kill(used, 'SIGSTOP')
  if (freshMb > MEMORY_MB) startsWith(t, stopped)
  const file = () => engine.file('a', 'pdf', deck).then(made => Buffer.from(made).subarray(0, 5).toString(), (error: DeckEngineError) => error.reason)
  const ended = () => logs.filter(log => log['event'] === 'decks.process_ended' && log['runId'] === 'shared').map(log => log['reason'])
  return { engine, deck, file, ended }
}

test('a deck made right after one that left the process over its memory cap gets its file, from a fresh process', async t => {
  const { file, ended } = await usedEngine(t, 800, 100)
  assert.equal(await file(), '%PDF-')
  assert.deepEqual(ended(), ['memory'])
})

test('a deck shown after one that left the process over its memory cap gets its pictures from a fresh process', async t => {
  const { engine, deck, ended } = await usedEngine(t, 800, 100)
  const { slides } = await engine.paint('a', deck)
  assert.equal(slides[0]?.title, 'Lease')
  assert.deepEqual(ended(), ['memory'])
})

test('a deck too large by itself for painting is tried only once', async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  readsMemory(t, () => 800)
  let started = 0
  startsWith(t, real => (...args) => {
    started++
    return stopped(real)(...args)
  })
  await assert.rejects(engine.paint('a', { format: 'airdesign-1', fold: null }), { reason: 'memory' })
  assert.equal(started, 1)
  assert.deepEqual(logs, [{ event: 'decks.process_ended', runId: 'shared', reason: 'memory', peakMb: 800, processes: 0 }])
})

test('a deck too large by itself hears memory after one more process, also where the first was used before', async t => {
  const { file, ended } = await usedEngine(t, 800, 800)
  assert.equal(await file(), 'memory')
  assert.deepEqual(ended(), ['memory', 'memory'])
})

test('a deck whose second try has another beside it hears memory_shared, and there is no third', async t => {
  const { file, ended } = await usedEngine(t, 800, 800)
  const first = file()
  await waitFor('the first shared deck process to end', () => ended().length > 0, { during: first, intervalMs: 5, seen: () => JSON.stringify(ended()) })
  assert.deepEqual(await Promise.all([first, file()]), ['memory_shared', 'memory_shared'])
  assert.deepEqual(ended(), ['memory', 'memory'])
})

test('a deck gets its outline from a fresh process after earlier work used too much memory', async t => {
  const { engine, deck, ended } = await usedEngine(t, 800, 100)
  assert.equal((await engine.outline('a', deck))[0]?.title, 'Lease')
  assert.deepEqual(ended(), ['memory'])
})

test('in a run’s own process, each call hears memory, also beside another and after others', async t => {
  let mb = 100
  readsMemory(t, () => mb)
  const { engine } = open()
  t.after(() => engine.end())
  await send(engine, 'own', 'airdesign_get_app_state')
  for (const pid of await childrenNow()) if ((await flagsOf(pid)).includes('--max-old-space-size=384')) process.kill(pid, 'SIGSTOP')
  mb = 800
  const calls = await Promise.allSettled([1, 2].map(() => send(engine, 'own', 'airdesign_get_app_state')))
  assert.deepEqual(calls.map(each => each.status === 'rejected' && (each.reason as DeckEngineError).reason), ['memory', 'memory'])
})

test('more decks than may work at once wait in line, all finish, and only the allowed idle ones stay awake', async () => {
  const { engine, logs } = open({ working: 2, awake: 1 })
  const runs = Array.from({ length: 6 }, (_, i) => `run${i}`)
  const titles = await Promise.all(runs.map(async run => {
    const deck = deckId((await send(engine, run, 'airdesign_get_app_state')).text)
    return (await send(engine, run, 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${run}" })` })).changed
  }))
  for (const [i, deck] of titles.entries()) assert.equal((await engine.outline('a', deck ?? { format: 'airdesign-1', fold: null }))[0]?.title, `run${i}`)
  const waits = logs.filter(log => log['event'] === 'decks.waiting')
  assert.ok(waits.length > 0 && waits.every(log => Number(log['waiting']) > 0))
  assert.ok(logs.filter(log => log['reason'] === 'asleep').length >= 4)
  engine.end()
})

test('a deck that fails does not reach another deck', async () => {
  const { engine } = open()
  const deck = deckId((await send(engine, 'good', 'airdesign_get_app_state')).text)
  const doomed = deckId((await send(engine, 'bad', 'airdesign_get_app_state')).text)
  const cut = send(engine, 'bad', 'airdesign_execute', { deck: doomed, script: 'for (let i = 0; i < 40; i++) insert({ kind: "slide" })' })
  await new Promise(resolve => setTimeout(resolve, 20))
  engine.close('bad')
  await assert.rejects(cut, DeckEngineError)
  assert.ok((await send(engine, 'good', 'airdesign_execute', { deck, script: 'update({ target: "s:4", text: "Still here" })' })).changed)
  engine.end()
})

const slow = 'for (let i = 0; i < 40; i++) insert({ kind: "slide" })'

async function held() {
  const { engine, logs } = open({ working: 1 })
  const deck = deckId((await send(engine, 'first', 'airdesign_get_app_state')).text)
  return { engine, logs, busy: send(engine, 'first', 'airdesign_execute', { deck, script: slow }).catch(() => null) }
}

test('a call still in line never starts once its run is over, its deck is closed, or its caller has left', async () => {
  const { engine, logs, busy } = await held()
  const leave = new AbortController()
  const over = assert.rejects(send(engine, 'over', 'airdesign_get_app_state', {}, { open: async () => false }), { reason: 'closed' })
  const closed = assert.rejects(send(engine, 'closed', 'airdesign_get_app_state'), { reason: 'closed' })
  const left = assert.rejects(send(engine, 'left', 'airdesign_get_app_state', {}, { signal: leave.signal }), { reason: 'left' })
  engine.close('closed')
  leave.abort()
  await Promise.all([closed, left])
  await busy
  await over
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended' && log['runId'] !== 'first'), [])
  engine.end()
})

test('at shutdown the line is closed first, so nothing starts after the processes are ended', async () => {
  const { engine, busy } = await held()
  const waiting = assert.rejects(send(engine, 'late', 'airdesign_get_app_state'), { reason: 'stopped' })
  engine.end()
  await waiting
  await busy
  await assert.rejects(send(engine, 'later', 'airdesign_get_app_state'), { reason: 'stopped' })
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.deepEqual(await childrenNow(), [])
})

const flagsOf = async (pid: number) => (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0')
const isPainter = async (pid: number) => (await flagsOf(pid)).some(flag => flag.endsWith('picture-child.js'))

async function painting(run: string) {
  const { engine, logs } = open()
  const deck = deckId((await send(engine, run, 'airdesign_get_app_state')).text)
  const picture = async () => (await send(engine, run, 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${Math.random()}" }); screenshot({ target: "s:3" })` })).text
  assert.match(await picture(), /"type":"image"/, 'the agent can see its slide')
  const processes = await childrenNow()
  const painters = (await Promise.all(processes.map(async pid => ((await isPainter(pid)) ? [pid] : [])))).flat()
  return { engine, logs, picture, processes, painters }
}

test('the server starts the painter of a run, and no deck process may start a program', async () => {
  const { engine, processes, painters } = await painting('paint')
  assert.equal(painters.length, 1, 'the painter is running')
  for (const pid of processes) {
    assert.deepEqual(await childrenNow(pid), [])
    const flags = await flagsOf(pid)
    assert.deepEqual([flags.includes('--permission'), flags.includes('--allow-child-process'), flags.includes('--allow-worker'), flags.includes('--no-experimental-sqlite')], [true, false, !painters.includes(pid), true])
  }
  engine.end()
})

test('a run and its painter are counted together and ended together', { timeout: 30_000 }, async t => {
  const { engine, logs, processes, painters } = await painting('paint')
  t.after(() => engine.end())
  const run = (await Promise.all(processes.map(async pid => ((await flagsOf(pid)).includes('--max-old-space-size=384') && !painters.includes(pid) ? [pid] : [])))).flat()
  assert.deepEqual([run.length, painters.length], [1, 1])
  const pair = [...run, ...painters]
  for (const pid of pair) assert.ok((await memoryMb([pid])) > 0)
  const looked = new Set<number>()
  readsMemory(t, pid => {
    looked.add(pid)
    return painters.includes(pid) ? 200 : 400
  })
  await waitFor('the memory check to see the run and its painter', () => pair.every(pid => looked.has(pid)), { timeoutMs: 10_000, seen: () => JSON.stringify([...looked]) })
  engine.close('paint')
  await waitFor('the run and its painter to exit', async () => !(await childrenNow()).some(pid => pair.includes(pid)), { timeoutMs: 10_000, seen: () => JSON.stringify(logs) })
  assert.equal((await childrenNow()).filter(pid => processes.includes(pid)).length, processes.length - 2)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended').map(log => [log['runId'], log['reason'], log['peakMb']]), [['paint', 'closed', 600]])
})

test('a run whose painter has ended gets its next picture from a new one', async () => {
  const { engine, picture, painters } = await painting('again')
  process.kill(painters[0]!, 'SIGKILL')
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.match(await picture(), /"type":"image"/)
  engine.end()
})

type Spawn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
const namesPainter = (word: string) => word.endsWith('picture-child.js')

function startsWith(t: TestContext, start: (real: Spawn) => Spawn): () => void {
  t.mock.method(childProcess, 'spawn', start(childProcess.spawn))
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
  const back = () => {
    t.mock.restoreAll()
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }
  t.after(back)
  return back
}

const stopped = (real: Spawn): Spawn => (...args) => {
  const child = real(...args)
  child.kill('SIGSTOP')
  return child
}

test('a run whose painter cannot be started keeps its change and gets the next picture', async t => {
  const { engine } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'full', 'airdesign_get_app_state')).text)
  const change = (text: string) => send(engine, 'full', 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${text}" }); screenshot({ target: "s:3" })` })
  const back = startsWith(t, real => (command, args, options) => {
    if (args.some(namesPainter)) throw new Error('No memory for another process.')
    return real(command, args, options)
  })
  const without = await change('One')
  assert.doesNotMatch(without.text, /"type":"image"/)
  assert.ok(without.changed)
  back()
  assert.match((await change('Two')).text, /"type":"image"/)
})

const GROWING = new URL('./testing/growingPainter.ts', import.meta.url).href

test('a painter that grows past its own limit ends alone, and its run goes on and gets the next picture', async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'heavy', 'airdesign_get_app_state')).text)
  const change = (text: string) => send(engine, 'heavy', 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${text}" }); screenshot({ target: "s:3" })` })
  const back = startsWith(t, real => (command, args, options) => real(command, args.flatMap(word => (namesPainter(word) ? [`--import=${GROWING}`, word] : [word])), options))
  const without = await change('One')
  assert.match(without.text, /too heavy to paint.*needed over 512 MB/)
  assert.ok(without.changed)
  back()
  assert.match((await change('Two')).text, /"type":"image"/)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended' && log['runId'] === 'heavy'), [])
})

const NAMING_WORKER = fileURLToPath(new URL('./testing/namingWorker.ts', import.meta.url))

test('a run that is ended for what it asks of its painters says so in the log', { timeout: 20_000 }, async t => {
  startsWith(t, real => (command, args, options) => real(command, args.map(word => (word.endsWith('engine-worker.ts') ? NAMING_WORKER : word)), options))
  const { engine, logs } = open()
  t.after(() => engine.end())
  await assert.rejects(engine.check('a', {}), { reason: 'painter_name' })
  assert.deepEqual(logs.map(log => log['reason']), ['painter_name'])
})

test('an answer that is on its way when its run is closed, or when its person leaves, ends nothing else', { timeout: 30_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'late', 'airdesign_get_app_state')).text)
  const script = (text: string) => ({ deck, script: `update({ target: "s:4", text: "${text}" })` })
  const ends = () => logs.filter(log => log['event'] === 'decks.process_ended' && log['runId'] === 'late').map(log => log['reason'])
  const leaving = new AbortController()
  const left = send(engine, 'late', 'airdesign_execute', script('Left'), { signal: leaving.signal })
  await new Promise(resolve => setImmediate(resolve))
  leaving.abort()
  assert.ok((await left).changed)
  assert.ok((await send(engine, 'late', 'airdesign_execute', script('After'))).changed)
  assert.deepEqual(ends(), [])
  const closing = assert.rejects(send(engine, 'late', 'airdesign_execute', script('Closed')), { reason: 'closed' })
  await new Promise(resolve => setImmediate(resolve))
  engine.close('late')
  await closing
  assert.ok((await send(engine, 'late', 'airdesign_execute', script('Again'))).changed)
  assert.deepEqual(ends(), ['closed'])
})

test('a run whose pictures are refused gets one answer for each call and goes on', { timeout: 30_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'many', 'airdesign_get_app_state')).text)
  const shots = Array.from({ length: 6 }, () => 'screenshot({ target: insert({ kind: "slide" }) });').join(' ')
  await send(engine, 'many', 'airdesign_execute', { deck, script: shots })
  assert.ok((await send(engine, 'many', 'airdesign_execute', { deck, script: 'update({ target: "s:4", text: "Next" })' })).changed)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended'), [])
})

const SIZED_WORKER = fileURLToPath(new URL('./testing/sizedWorker.ts', import.meta.url))

type Size = { mb?: number; laterMb?: number; ms?: number }

function openSized(t: TestContext, limits: Partial<EngineLimits>) {
  const started: ChildProcess[] = []
  const living = () => started.filter(child => child.exitCode === null && child.signalCode === null)
  const together: number[] = []
  startsWith(t, real => (command, args, options) => {
    const child = real(command, args.map(word => (word.endsWith('engine-worker.ts') ? SIZED_WORKER : word)), options)
    started.push(child)
    together.push(living().length)
    return child
  })
  const { engine, logs } = open({ awake: 8, ...limits })
  t.after(() => engine.end())
  const call = (runId: string, size: Size = {}, { account = 'a', rev = 0, signal, fresh = false, began = () => undefined }: { account?: string; rev?: number; signal?: AbortSignal; fresh?: boolean; began?: () => void } = {}) =>
    engine.request({ account, runId, request: { url: '', method: 'POST', headers: [], body: encode(size) }, rev, deck: async start => (fresh ? start('Deck') : { format: 'airdesign-1', fold: null }), open: async () => { began(); return true }, signal })
  const shared = (size: Size) => engine.check('a', size)
  const usedMb = () => memoryMb(living().map(child => child.pid))
  const ends = () => logs.filter(log => log['event'] === 'decks.process_ended').map(log => `${log['runId']} ${log['reason']}`)
  return { engine, logs, call, shared, living, together, usedMb, ends }
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('calls that start at once stay within the memory all deck processes share, and every one of them finishes', { timeout: 60_000 }, async t => {
  const { call, together, usedMb, ends } = openSized(t, { working: 8, memoryMb: 300, togetherMb: 900 })
  let most = 0
  const looking = setInterval(async () => { most = Math.max(most, await usedMb()) }, 10)
  t.after(() => clearInterval(looking))
  await Promise.all(Array.from({ length: 8 }, (_, i) => call(`run${i}`, { mb: 180, ms: 300 })))
  clearInterval(looking)
  assert.equal(Math.max(...together), 3)
  assert.ok(most > 500 && most <= 900, `${most} MB at the most`)
  assert.deepEqual(new Set(ends().map(end => end.split(' ')[1])), new Set(['room']))
})

test('for a new call the process that has been idle longest ends first, and only as many as it needs', { timeout: 30_000 }, async t => {
  const { call, ends, together } = openSized(t, { memoryMb: 400, togetherMb: 1_000 })
  for (const run of ['a', 'b', 'c', 'a']) {
    await call(run, { mb: 200 })
    await pause(200)
  }
  assert.deepEqual(ends(), [])
  await call('d')
  assert.deepEqual(ends(), ['b room'])
  assert.deepEqual(together, [1, 2, 3, 3])
})

test('when only one call fits, a running call is left alone and the next one waits for it', { timeout: 30_000 }, async t => {
  const { call, logs, together, ends } = openSized(t, { memoryMb: 300, togetherMb: 300 })
  const order: string[] = []
  await Promise.all(['a', 'b', 'c'].map(async run => {
    await call(run, { mb: 150, ms: 200 })
    order.push(run)
  }))
  assert.deepEqual([order, together, ends()], [['a', 'b', 'c'], [1, 1, 1], ['a room', 'b room']])
  assert.equal(logs.filter(log => log['event'] === 'decks.waiting').length, 2)
})

test('idle processes that grow past the shared memory end, longest idle first', { timeout: 30_000 }, async t => {
  const { call, ends, usedMb } = openSized(t, { memoryMb: 400, togetherMb: 600 })
  await call('a', { mb: 1, laterMb: 330 })
  await pause(100)
  await call('b', { mb: 1, laterMb: 330 })
  for (let i = 0; i < 40 && !ends().length; i++) await pause(100)
  await pause(600)
  assert.deepEqual(ends(), ['a room'])
  assert.ok((await usedMb()) <= 600)
})

test('a deck whose process is behind gets a new one only after the old one is gone', { timeout: 30_000 }, async t => {
  const { engine, call, together, ends } = openSized(t, { memoryMb: 300, togetherMb: 300 })
  await call('a', { mb: 150 })
  await call('a', { mb: 150 }, { rev: 1 })
  engine.close('a')
  await call('a', { mb: 150 }, { rev: 1 })
  assert.deepEqual([together, ends()], [[1, 1, 1], ['a behind', 'a closed']])
})

test('when the first in line leaves, the next one that fits goes on at once', { timeout: 30_000 }, async t => {
  const { call, shared, together } = openSized(t, { memoryMb: 300, togetherMb: 400 })
  const order: string[] = []
  const leave = new AbortController()
  const long = shared({ ms: 1_500 }).then(() => order.push('long'))
  const left = assert.rejects(call('a', {}, { signal: leave.signal }), { reason: 'left' })
  const short = shared({}).then(() => order.push('short'))
  await pause(300)
  assert.deepEqual(order, [])
  leave.abort()
  await Promise.all([long, left, short])
  assert.deepEqual([order, together], [['short', 'long'], [1]])
})

test('runs that begin a new deck when only one process fits do not wait for each other', { timeout: 30_000 }, async t => {
  const { call, together } = openSized(t, { memoryMb: 300, togetherMb: 300 })
  await Promise.all([call('a', { ms: 200 }, { fresh: true }), call('b', { ms: 200 }, { fresh: true })])
  assert.deepEqual(together, [1, 1])
})

test('a process that does not end when told still counts, and the line moves once it is gone', { timeout: 30_000 }, async t => {
  const { call, living, together, ends } = openSized(t, { memoryMb: 300, togetherMb: 300 })
  await call('a', { mb: 100 })
  const stuck = living()[0]!
  const kill = stuck.kill.bind(stuck)
  stuck.kill = () => true
  t.after(() => kill('SIGKILL'))
  const next = call('b')
  await pause(1_500)
  assert.deepEqual([ends(), together], [['a room'], [1]])
  kill('SIGKILL')
  await next
  assert.deepEqual(together, [1, 1])
})

test('a deck whose old process does not end gets an answer and leaves its place to others', { timeout: 30_000 }, async t => {
  const { call, living, together } = openSized(t, { working: 1, memoryMb: 300, togetherMb: 700 })
  await call('a')
  const stuck = living()[0]!
  const kill = stuck.kill.bind(stuck)
  stuck.kill = () => true
  t.after(() => kill('SIGKILL'))
  await assert.rejects(call('a', {}, { rev: 1 }), { reason: 'not_ended' })
  await call('b')
  assert.deepEqual(together, [1, 2])
})

test('an idle process that cannot be measured counts with all it may use', { timeout: 30_000 }, async t => {
  const { call, ends } = openSized(t, { memoryMb: 300, togetherMb: 650 })
  for (const run of ['a', 'b', 'c']) {
    await call(run)
    await pause(200)
  }
  assert.deepEqual(ends(), [])
  const real = files.readFile
  t.mock.method(files, 'readFile', (path: string, ...rest: unknown[]) => (/^\/proc\/\d+\/status$/.test(path) ? Promise.reject(new Error('Not now.')) : (real as (...all: unknown[]) => unknown)(path, ...rest)))
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
  await pause(1_200)
  assert.deepEqual(ends(), ['a room'])
  await call('d')
  assert.deepEqual(ends(), ['a room', 'b room'])
})

test('a deck that is only made ready ends no other process and does not wait in line', { timeout: 30_000 }, async t => {
  const { engine, call, logs, living, ends } = openSized(t, { memoryMb: 300, togetherMb: 350 })
  await call('a', { mb: 100 })
  await pause(200)
  engine.warm('a', 'b')
  await pause(300)
  assert.deepEqual([living().length, ends(), logs], [1, [], []])
  await call('b')
  assert.deepEqual(ends(), ['a room'])
})

test('one account with many runs does not hold up another', { timeout: 30_000 }, async t => {
  const { call } = openSized(t, { working: 2, memoryMb: 300, togetherMb: 700 })
  const order: string[] = []
  const enter = (runId: string, account: string) => call(runId, { ms: runId === 'a1' ? 1_500 : 150 }, { account, began: () => void order.push(runId) })
  const many = Array.from({ length: 6 }, (_, i) => enter(`a${i}`, 'a'))
  const other = enter('b0', 'b')
  await Promise.all([...many, other])
  assert.deepEqual(order, ['a0', 'a1', 'b0', 'a2', 'a3', 'a4', 'a5'])
})

test('a call whose deck closes while it waits for the old process ends, and starts none', { timeout: 30_000 }, async t => {
  const { engine, call, living, together, logs } = openSized(t, { memoryMb: 300, togetherMb: 700 })
  await call('a')
  const stuck = living()[0]!
  const kill = stuck.kill.bind(stuck)
  stuck.kill = () => true
  t.after(() => kill('SIGKILL'))
  const waits = assert.rejects(call('a', {}, { rev: 1 }), { reason: 'closed' })
  await pause(200)
  engine.close('a')
  kill('SIGKILL')
  await waits
  await pause(200)
  assert.deepEqual(together, [1])
  await call('a')
  assert.deepEqual(logs.filter(log => log['reason'] === 'closed').length, 0)
})

test('when a process dies during a call, the next in line goes without a new call', { timeout: 30_000 }, async t => {
  const { call, living, together } = openSized(t, { memoryMb: 300, togetherMb: 300 })
  const dies = assert.rejects(call('a', { ms: 20_000 }))
  const next = call('b', {}, { account: 'b' })
  await pause(400)
  assert.deepEqual(together, [1])
  living()[0]!.kill('SIGKILL')
  await Promise.all([dies, next])
  assert.deepEqual(together, [1, 1])
})

const PROBE = fileURLToPath(new URL('./testing/probe.ts', import.meta.url))
const THREAD_PROBE = fileURLToPath(new URL('./testing/threadProbe.ts', import.meta.url))
const LOAD_PROBE = fileURLToPath(new URL('./testing/loadProbe.ts', import.meta.url))
const SERVER_FILE = join(process.cwd(), 'src/main.ts')
const LARGE_WORKER = fileURLToPath(new URL('./testing/largeWorker.ts', import.meta.url))
const LARGE_PAINTER = fileURLToPath(new URL('./testing/largePainter.ts', import.meta.url))

test('an answer past the limit ends its process, the log names the limit and the size, and work beside it is told to try again', { timeout: 20_000 }, async t => {
  startsWith(t, real => (command, args, options) => real(command, args.map(word => (word.endsWith('engine-worker.ts') ? LARGE_WORKER : word)), options))
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = {} as DeckFile
  await assert.rejects(engine.file('a', 'pptx', deck), { reason: 'over_message', message: 'The deck engine failed: over_message' })
  const together = await Promise.allSettled([engine.file('a', 'pdf', deck), engine.file('a', 'pptx', deck)])
  assert.deepEqual(together.map(each => each.status === 'rejected' && (each.reason as DeckEngineError).reason), ['gone', 'gone'])
  const ends = logs.filter(log => log['event'] === 'decks.process_ended')
  assert.equal(ends.length, 2)
  for (const { reason, size } of ends) assert.deepEqual([reason, Number(size) > 20_000_000 && Number(size) < 20_001_000], ['over_message', true])
  assert.doesNotMatch(JSON.stringify(logs), /MARKER/)
})

test('a painter that answers with too much ends alone, the log names the limit and the size, and its run keeps its change', { timeout: 30_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'loud', 'airdesign_get_app_state')).text)
  const change = (text: string) => send(engine, 'loud', 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${text}" }); screenshot({ target: "s:3" })` })
  const back = startsWith(t, real => (command, args, options) => real(command, args.map(word => (namesPainter(word) ? LARGE_PAINTER : word)), options))
  const without = await change('One')
  assert.equal(missedPicture(new TextEncoder().encode(without.text))?.why, 'not_painted')
  assert.ok(without.changed)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.painter_ended'), [{ event: 'decks.painter_ended', runId: 'loud', reason: 'over_message', size: 20_000_004 }])
  back()
  assert.match((await change('Two')).text, /"type":"image"/)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended' && log['runId'] === 'loud'), [])
})

const PAINTED_WORKER = fileURLToPath(new URL('./testing/paintedWorker.ts', import.meta.url))

test('only the answer to a paint that was asked for may be as large as a painted deck', { timeout: 20_000 }, async t => {
  startsWith(t, real => (command, args, options) => real(command, args.map(word => (word.endsWith('engine-worker.ts') ? PAINTED_WORKER : word)), options))
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = {} as DeckFile
  await assert.rejects(engine.outline('a', deck), { reason: 'over_text' })
  const together = await Promise.allSettled([engine.paint('a', deck), engine.outline('a', deck)])
  assert.deepEqual(together.map(each => each.status === 'rejected' && (each.reason as DeckEngineError).reason), ['broken_message', 'broken_message'])
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended').map(log => log['reason']), ['over_text', 'broken_message'])
})

const HASTY_WORKER = fileURLToPath(new URL('./testing/hastyWorker.ts', import.meta.url))

test('a process that has no call and leaves what it was sent unread is ended soon, and one with nothing waiting stays', { timeout: 30_000 }, async t => {
  const back = startsWith(t, real => (command, args, options) => real(command, args.map(word => (word.endsWith('engine-worker.ts') ? HASTY_WORKER : word)), options))
  const { engine, logs } = open()
  t.after(() => engine.end())
  const ends = () => logs.filter(log => log['event'] === 'decks.process_ended')
  const text = 'x'.repeat(5_000_000)
  assert.equal(await engine.check('a', { text }), null)
  const answered = performance.now()
  await waitFor('the idle process with unread input to end', () => ends().length > 0, { timeoutMs: 10_000, seen: () => JSON.stringify(logs) })
  assert.ok(performance.now() - answered < 5_000)
  assert.equal(ends()[0]?.['reason'], 'over_idle')
  assert.ok(Number(ends()[0]?.['size']) > 5_000_000)
  back()
  await assert.doesNotReject(engine.check('a', { text }))
  await new Promise(resolve => setTimeout(resolve, 2_000))
  assert.equal(ends().length, 1)
})

const FILE_WORKER = fileURLToPath(new URL('./testing/fileWorker.ts', import.meta.url))

test('a file too large to send is refused for that job, and work beside it goes on', { timeout: 20_000 }, async t => {
  startsWith(t, real => (command, args, options) => real(command, args.map(word => (word.endsWith('engine-worker.ts') ? FILE_WORKER : word)), options))
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = {} as DeckFile
  const beside = engine.file('a', 'pdf', deck)
  await assert.rejects(engine.file('a', 'pptx', deck), { reason: 'over_message' })
  assert.equal((await beside).byteLength, 3)
  assert.equal((await engine.file('a', 'pdf', deck)).byteLength, 3)
  const { size, ...line } = logs.find(log => log['event'] === 'decks.job_failed') ?? {}
  assert.deepEqual([line, Number(size) > 20_000_000 && Number(size) < 20_001_000], [{ event: 'decks.job_failed', job: 'pptx', reason: 'over_message' }, true])
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended'), [])
})

const LONG_WORKER = fileURLToPath(new URL('./testing/longWorker.ts', import.meta.url))

function withLongAnswers(t: TestContext) {
  const started: ChildProcess[] = []
  startsWith(t, real => (command, args, options) => {
    const child = real(command, args.map(word => (word.endsWith('engine-worker.ts') ? LONG_WORKER : word)), options)
    started.push(child)
    return child
  })
  const { engine, logs } = open()
  t.after(() => engine.end())
  return { engine, logs, started }
}

test('four long answers at once hold more text than a second may, and every one arrives', { timeout: 20_000 }, async t => {
  const { engine, logs } = withLongAnswers(t)
  await engine.outline('a', {} as DeckFile)
  await new Promise(resolve => setTimeout(resolve, 1_100))
  const began = performance.now()
  const answers = await Promise.all(Array.from({ length: 4 }, () => engine.outline('a', {} as DeckFile)))
  assert.ok(performance.now() - began > 1_000)
  assert.deepEqual(answers.map(outline => outline[0]?.title.length), Array.from({ length: 4 }, () => 7_500_000))
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended'), [])
})

test('work whose process ends while its answer waits for the next second fails at once', { timeout: 20_000 }, async t => {
  const { engine, started } = withLongAnswers(t)
  await engine.outline('a', {} as DeckFile)
  await new Promise(resolve => setTimeout(resolve, 1_100))
  const arrived: string[] = []
  const asked = Array.from({ length: 4 }, () => engine.outline('a', {} as DeckFile).then(() => arrived.push('here')))
  const settled = Promise.allSettled(asked)
  await waitFor('the first two long deck answers', () => arrived.length >= 2, { during: settled, timeoutMs: 10_000, intervalMs: 5, seen: () => `${arrived.length} answers` })
  started[0]?.kill('SIGKILL')
  const reasons = (await settled).flatMap(each => (each.status === 'rejected' ? [(each.reason as DeckEngineError).message] : []))
  assert.equal(arrived.length, 2)
  assert.equal(reasons.length, 2)
  assert.ok(reasons.every(reason => reason.includes('exit_null')))
})

test('a deck too large to be given to its process is refused for that job, and work beside it goes on', { timeout: 20_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const beside = engine.check('a', {})
  await assert.rejects(engine.check('a', { text: 'x'.repeat(MOST_TEXT) }), { reason: 'over_text' })
  assert.equal(await beside, null)
  assert.equal(await engine.check('a', {}), null)
  assert.deepEqual(logs.map(log => log['event']), ['decks.job_failed'])
})

test('every limit has its own name in the log, with the size and no other word', () => {
  for (const limit of ['message', 'text', 'waiting', 'idle', 'to_painter', 'from_painter']) assert.deepEqual(new DeckEngineError(`over_${limit}_24000013`).kind, { reason: `over_${limit}`, size: 24_000_013 })
  assert.deepEqual(new DeckEngineError('over_message_MARKER').kind, { reason: 'engine_error', length: 19 })
  for (const reason of ['not_ended', 'too_fast']) assert.deepEqual(new DeckEngineError(reason).kind, { reason })
})

test('a call made just after its process has closed its pipe says how the process ended', { timeout: 20_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const id = deckId((await send(engine, 'first', 'airdesign_get_app_state')).text)
  const deck = (await send(engine, 'first', 'airdesign_execute', { deck: id, script: 'update({ target: "s:4", text: "One" })' })).changed
  assert.ok(deck)
  const started: ChildProcess[] = []
  startsWith(t, real => (...given) => {
    const child = real(...given)
    started.push(child)
    return child
  })
  await engine.outline('a', deck)
  started[0]?.stdin?.destroy()
  await assert.rejects(engine.outline('a', deck), { reason: 'exit_0' })
  assert.deepEqual(logs.filter(log => log['runId'] === 'shared').map(log => log['reason']), ['exit_0'])
  assert.equal((await engine.outline('a', deck))[0]?.title, 'One')
})

async function nearlyFull(engine: Engine): Promise<DeckFile> {
  const id = deckId((await send(engine, 'full', 'airdesign_get_app_state')).text)
  const shapes = 'for (let i = 0; i < 4; i++) { const s = insert({ kind: "slide" }); for (let j = 0; j < 100; j++) insert({ parent: s, kind: "shape", shape: "rect", fill: "#123456", stroke: "none", box: { x: j * 18, y: j * 10, w: 90, h: 70 } }) }'
  let large: DeckFile | null = null
  for (let i = 0; i < 4; i++) large = (await send(engine, 'full', 'airdesign_execute', { deck: id, script: shapes })).changed
  assert.ok(large)
  const size = encode(large).length
  assert.ok(size > 500_000 && size < 800_000, `${size} bytes`)
  return large
}

test('a deck as large as a deck may be goes back and forth many times in a row, and its process stays', { timeout: 60_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const large = await nearlyFull(engine)
  for (let i = 0; i < 12; i++) assert.ok(await engine.check('a', large))
  assert.equal((await engine.paint('a', large)).slides.length, (await engine.outline('a', large)).length)
  assert.deepEqual(logs.filter(log => log['event'] === 'decks.process_ended'), [])
})

test('a nearly full deck of ordinary words in four columns is shown, though its painted answer is larger than any other message may be', { timeout: 60_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const id = deckId((await send(engine, 'words', 'airdesign_get_app_state')).text)
  const columns = `const text = 'Revenue grew in every region this quarter and costs fell. '.repeat(130).trim(); for (let i = 0; i < 11; i++) { const s = insert({ kind: 'slide' }); for (let k = 0; k < 4; k++) insert({ parent: s, kind: 'text', text, size: 16, box: { x: 40 + k * 460, y: 40, w: 440, h: 1000 } }) }`
  let deck: DeckFile | null = null
  for (let i = 0; i < 2; i++) deck = (await send(engine, 'words', 'airdesign_execute', { deck: id, script: columns })).changed
  assert.ok(deck)
  assert.ok(encode(deck).length < 800_000)
  const [painted, outline] = await Promise.all([engine.paint('a', deck), engine.outline('a', deck)])
  assert.ok(encode(painted).length > MOST_TEXT)
  assert.equal(painted.slides.length, outline.length)
  assert.deepEqual(logs.filter(log => log['event'] !== 'decks.process_ended'), [])
  assert.deepEqual(logs.filter(log => log['runId'] === 'shared'), [])
})

test('the longest call a run may send reaches its process together with a nearly full deck, and is answered', { timeout: 60_000 }, async t => {
  const { engine, logs } = open()
  t.after(() => engine.end())
  const deck = await nearlyFull(engine)
  for (let i = 0; i < 2; i++) {
    const { text } = await send(engine, `long-${i}`, 'airdesign_get_app_state', {}, { deck, bytes: 4_000_000 })
    assert.ok(deckId(text), text.slice(0, 300))
    assert.ok(!text.includes('"isError":true'))
  }
  assert.deepEqual(logs.filter(log => ['memory', 'timeout'].includes(String(log['reason'])) || String(log['reason']).startsWith('over_')), [])
})

const confined = (file: string, args: readonly string[], allowed: Allowed) => startConfined(file, args, allowed, () => true)

test('a deck process reads only what its list names, from its own folder and from any other', async () => {
  const probe = confined(THREAD_PROBE, [SERVER_FILE], { heapMb: 256, threads: true })
  const found = await foundBy(probe)
  const may = { ownCode: 'allowed', engine: 'allowed', server: 'ERR_ACCESS_DENIED', fromTheServersFolder: 'ENOENT', upFromItsOwn: 'ERR_ACCESS_DENIED', listed: 'ERR_ACCESS_DENIED' }
  assert.deepEqual(found, { folder: import.meta.dirname, process: may, thread: may })
})

test('a deck process and the painter read only the engine and their own code, write nothing, start no programs and have no network', async () => {
  const only = { ownCode: 'allowed', engine: 'allowed', secrets: 'ERR_ACCESS_DENIED', server: 'ERR_ACCESS_DENIED', write: 'ERR_ACCESS_DENIED', fetch: 'The deck engine has no network.', socket: 'The deck engine does not load node:net.', spawn: 'The deck engine starts no programs.', lookup: 'The deck engine does not load node:dns.' }
  assert.deepEqual(await foundBy(confined(PROBE, [SERVER_FILE], { heapMb: 256, threads: true })), only)
  const painter = await foundBy(confined(PROBE, [SERVER_FILE], { heapMb: 256, threads: false, first: SETUP }))
  assert.deepEqual(deserialize(painter as Uint8Array), only)
})

async function foundBy(probe: EventEmitter & { kill(): boolean }): Promise<unknown> {
  try {
    const [found] = await waitFor('the deck probe to report its permissions', once(probe, 'message'), { during: once(probe, 'exit'), timeoutMs: 15_000 })
    return found
  } finally {
    probe.kill()
  }
}

test('a deck process, its threads and the painter cannot load the database module and may start no program', { timeout: 30_000 }, async () => {
  const none = { database: 'ERR_DECK_LIMIT', programs: false }
  const plain = { database: 'loaded', programs: true }
  assert.deepEqual(await foundBy(confined(LOAD_PROBE, [], { heapMb: 256, threads: true })), { process: none, thread: none })
  assert.deepEqual(await foundBy(confined(LOAD_PROBE, [], { heapMb: 256, threads: false })), { process: none, thread: 'ERR_ACCESS_DENIED' })
  assert.deepEqual(await foundBy(fork(LOAD_PROBE, { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })), { process: plain, thread: plain })
})

test('the shared process shows, exports and edits a deck with a chart', { timeout: 30_000 }, async t => {
  const { engine } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'chart', 'airdesign_get_app_state')).text)
  const { changed, text } = await send(engine, 'chart', 'airdesign_execute', { deck, script: 'insert({ kind: "block", block: "column", parent: insert({ kind: "slide" }), title: "", subtitle: "Orders", rows: [["May", 131], ["June", 128]], focus: "June", source: "Sales book" })' })
  assert.ok(changed, `The run’s script changes the deck: ${text.slice(0, 300)}`)
  const { slides } = await engine.paint('a', changed)
  const chart = slides.flatMap(slide => slide.charts)[0]
  const title = slides[0]?.texts[0]
  assert.ok(chart && title)
  const numbers = chart.series.map(({ name, values }) => ({ name, values: values.map(value => (value ?? 0) + 9) }))
  const edited = await engine.edit('a', changed, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: numbers })
  assert.equal(edited.status, 'saved', `A chart is changed by a script in a thread: ${edited.status === 'refused' ? edited.why : edited.status}`)
  const after = edited.status === 'saved' ? edited.deck : changed
  assert.deepEqual((await engine.paint('a', after)).slides.flatMap(slide => slide.charts)[0]?.series, numbers)
  const written = await engine.edit('a', after, { kind: 'text', node: title.node, was: title.text, text: 'Orders rose' })
  assert.equal(written.status, 'saved')
  for (const kind of ['pptx', 'pdf'] as const) assert.ok((await engine.file('a', kind, after)).byteLength > 1000)
})

test('an error keeps the kind of what went wrong and its length, and none of its words', () => {
  const said = 'Unexpected token in "marker-7f3a"'
  const error = new DeckEngineError(said)
  assert.deepEqual([error.kind, error.reason], [{ reason: 'engine_error', length: said.length }, 'engine_error'])
  assert.doesNotMatch(`${error.stack} ${JSON.stringify(error)}`, /marker-7f3a/)
  assert.deepEqual(['timeout', 'not_ended', 'exit_null', 'exit_137', 'system_ENOENT', 'exit_marker'].map(reason => new DeckEngineError(reason).kind), [{ reason: 'timeout' }, { reason: 'not_ended' }, { reason: 'exit_null' }, { reason: 'exit_137' }, { reason: 'system_ENOENT' }, { reason: 'engine_error', length: 11 }])
})

test('an answer without the picture that was asked for is noticed, in the engine’s own words', () => {
  const said = String.raw`{"result":{"content":[{"type":"text","text":"{\"ok\":true,\"note\":\"Nothing changed: the script only read the deck. No screenshot of s:3: the server could not paint it without an open AirDesign tab. Use get for measured boxes.\"}"}]}}`
  assert.deepEqual(missedPicture(new TextEncoder().encode(said)), { why: 'not_painted', length: 88 })
  const heavy = 'No screenshot of s:3: it is too heavy to paint without an open AirDesign tab (painting took over 5 s).'
  assert.equal(missedPicture(new TextEncoder().encode(heavy))?.why, 'too_heavy')
  assert.equal(missedPicture(new TextEncoder().encode('{"result":{"content":[{"type":"image","data":"x"}]}}')), null)
  assert.equal(missedPicture(new TextEncoder().encode('No screenshot of m1x2:3: it is no longer on the deck.')), null)
})

test('a missing picture at the end of a large slide answer needs only a short piece of text', t => {
  const reason = 'the server is painting other slides'
  const body = encode({ content: [{ type: 'image', data: 'A'.repeat(4 * 1024 * 1024) }, { type: 'text', text: 'No screenshot of s:3: ' + reason }] })
  const decode = t.mock.method(TextDecoder.prototype, 'decode')
  assert.deepEqual(missedPicture(body), { why: 'busy', length: reason.length })
  const bytes = decode.mock.calls.reduce((total, call) => total + (call.arguments[0]?.byteLength ?? 0), 0)
  assert.ok(bytes <= 1280, `decoded ${bytes} bytes`)
})

test('a missing picture keeps the full Vietnamese reason after a long slide name', () => {
  const name = 'Ảnh'.repeat(66) + 'Đỏ'
  const reason = 'Ảnh ở Đà Nẵng chưa vẽ được. '.repeat(8).slice(0, 200)
  const body = new TextEncoder().encode(`No screenshot of s:1: it is no longer on the deck.\nNo screenshot of ${name}: ${reason}`)
  assert.deepEqual(missedPicture(body), { why: 'other', length: reason.length })
})

test('the missing picture check reads at most twenty short pieces of an answer', t => {
  const skipped = 'No screenshot of x: it is no longer on the deck.\n' + 'A'.repeat(2048)
  const last = 'No screenshot of x: the server could not paint it'
  const encodeText = new TextEncoder()
  assert.equal(missedPicture(encodeText.encode(skipped.repeat(19) + last))?.why, 'not_painted')
  const decode = t.mock.method(TextDecoder.prototype, 'decode')
  assert.equal(missedPicture(encodeText.encode(skipped.repeat(20) + last)), null)
  assert.ok(decode.mock.callCount() <= 20)
})
