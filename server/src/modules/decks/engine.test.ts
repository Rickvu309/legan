import assert from 'node:assert/strict'
import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { fileURLToPath } from 'node:url'
import { deserialize } from 'node:v8'
import { createEngine, DeckEngineError, type DeckFile, type Engine, type EngineLimits } from './engine.ts'
import { Helper, memoryMb } from './sandbox.ts'

async function childrenNow(pid: number = process.pid): Promise<number[]> {
  const own = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '')).trim().split(' ').filter(Boolean).map(Number)
  return [...own, ...(await Promise.all(own.map(childrenNow))).flat()]
}

function open(limits: Partial<EngineLimits> = {}) {
  const logs: Record<string, unknown>[] = []
  const write = (event: string, fields?: object) => void logs.push({ event, ...fields })
  const engine = createEngine({ working: 4, awake: 2, memoryMb: 700, togetherMb: 2_800, ...limits }, { info: write, warn: write })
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
  test(`of ${many} files made at once in a process that passes its memory cap, each hears ${reason}`, async () => {
    const { engine } = open()
    const deck = (await send(engine, 'made', 'airdesign_execute', { deck: deckId((await send(engine, 'made', 'airdesign_get_app_state')).text), script: 'update({ target: "s:4", text: "Lease" })' })).changed!
    engine.end()
    const { engine: small } = open({ memoryMb: 1 })
    const made = await Promise.allSettled(Array.from({ length: many }, () => small.file('a', 'pdf', deck)))
    assert.deepEqual(made.map(each => each.status === 'rejected' && (each.reason as DeckEngineError).reason), Array.from({ length: many }, () => reason))
    small.end()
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
    const child = real(...args)
    started++
    child.kill('SIGSTOP')
    return child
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
