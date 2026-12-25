import assert from 'node:assert/strict'
import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEngine, DeckEngineError, missedPicture, type Engine, type EngineLimits } from './engine.ts'
import { startConfined } from './sandbox.ts'

async function childrenNow(pid: number = process.pid): Promise<number[]> {
  const own = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '')).trim().split(' ').filter(Boolean).map(Number)
  return [...own, ...(await Promise.all(own.map(childrenNow))).flat()]
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

function open(limits: Partial<EngineLimits> = {}) {
  const logs: Record<string, unknown>[] = []
  const write = (event: string, fields?: object) => void logs.push({ event, ...fields })
  const engine = createEngine({ working: 4, awake: 2, memoryMb: 700, ...limits }, { info: write, warn: write })
  return { engine, logs }
}

type Sent = { open?: () => Promise<boolean>; signal?: AbortSignal }

const send = async (engine: Engine, runId: string, name: string, args: Record<string, unknown> = {}, { open: still = async () => true, signal }: Sent = {}) => {
  const reply = await engine.request({
    runId,
    request: {
      url: 'https://legan.app/tools',
      method: 'POST',
      headers: [['content-type', 'application/json'], ['accept', 'application/json, text/event-stream'], ['mcp-protocol-version', '2025-06-18']],
      body: encode({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    },
    rev: 0,
    deck: () => engine.start('Deck'),
    open: still,
    signal,
  })
  return { text: new TextDecoder().decode(reply.body), changed: reply.changed }
}
const deckId = (text: string) => /deck\\":\s*\\"([\w-]+)/.exec(text)?.[1]

test('a deck process that passes its memory cap is ended', async () => {
  const { engine, logs } = open({ memoryMb: 60 })
  engine.warm('greedy')
  for (let i = 0; i < 50 && !logs.some(log => log['reason'] === 'memory'); i++) await new Promise(resolve => setTimeout(resolve, 100))
  const ended = logs.find(log => log['reason'] === 'memory' && log['runId'] === 'greedy')
  assert.equal(ended?.['event'], 'decks.process_ended')
  assert.ok(Number(ended?.['peakMb']) > 60)
  engine.end()
})

test('more decks than may work at once wait in line, all finish, and only the allowed idle ones stay awake', async () => {
  const { engine, logs } = open({ working: 2, awake: 1 })
  const runs = Array.from({ length: 6 }, (_, i) => `run${i}`)
  const titles = await Promise.all(runs.map(async run => {
    const deck = deckId((await send(engine, run, 'airdesign_get_app_state')).text)
    return (await send(engine, run, 'airdesign_execute', { deck, script: `update({ target: "s:4", text: "${run}" })` })).changed
  }))
  for (const [i, deck] of titles.entries()) assert.equal((await engine.outline(deck ?? { format: 'airdesign-1', fold: null }))[0]?.title, `run${i}`)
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

test('a deck process and the painter it starts are one group: counted together and ended together', async () => {
  const { engine, logs } = open()
  const deck = deckId((await send(engine, 'paint', 'airdesign_get_app_state')).text)
  const seen = await send(engine, 'paint', 'airdesign_execute', { deck, script: 'screenshot({ target: "s:3" })' })
  assert.match(seen.text, /"type":"image"/, 'the agent can see its slide')
  const families = await Promise.all((await childrenNow()).map(async pid => [pid, ...(await childrenNow(pid))]))
  const group = families.find(family => family.length > 1) ?? []
  assert.equal(group.length, 2, 'the painter is running')
  await new Promise(resolve => setTimeout(resolve, 700))
  engine.close('paint')
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.deepEqual((await childrenNow()).filter(pid => group.includes(pid)), [])
  const alone = 150
  assert.ok(Number(logs.find(log => log['event'] === 'decks.process_ended')?.['peakMb']) > alone)
  engine.end()
})

const PROBE = fileURLToPath(new URL('./testing/probe.ts', import.meta.url))
const THREAD_PROBE = fileURLToPath(new URL('./testing/threadProbe.ts', import.meta.url))
const LOAD_PROBE = fileURLToPath(new URL('./testing/loadProbe.ts', import.meta.url))
const SERVER_FILE = join(process.cwd(), 'src/main.ts')

test('a deck process reads only what its list names, from its own folder and from any other', async () => {
  const probe = startConfined(THREAD_PROBE, [SERVER_FILE], { heapMb: 256, programs: true })
  const [found] = (await once(probe, 'message')) as [Record<string, unknown>]
  probe.kill()
  const may = { ownCode: 'allowed', engine: 'allowed', server: 'ERR_ACCESS_DENIED', fromTheServersFolder: 'ENOENT', upFromItsOwn: 'ERR_ACCESS_DENIED', listed: 'ERR_ACCESS_DENIED' }
  assert.deepEqual(found, { folder: import.meta.dirname, process: may, thread: may })
})

test('a deck process reads only the engine and its own code, writes nothing, starts no programs and has no network', async () => {
  const probe = startConfined(PROBE, [SERVER_FILE], { heapMb: 256, programs: true })
  const [found] = (await once(probe, 'message')) as [Record<string, string>]
  probe.kill()
  assert.deepEqual(found, { ownCode: 'allowed', engine: 'allowed', secrets: 'ERR_ACCESS_DENIED', server: 'ERR_ACCESS_DENIED', write: 'ERR_ACCESS_DENIED', fetch: 'no network', socket: 'no network', spawn: 'no network', lookup: 'no network' })
})

async function foundBy(probe: ChildProcess): Promise<unknown> {
  const [found] = await Promise.race([once(probe, 'message'), once(probe, 'exit')])
  probe.kill()
  return found
}

test('a deck process and its threads cannot load the database module', { timeout: 30_000 }, async () => {
  const none = 'ERR_UNKNOWN_BUILTIN_MODULE'
  const run = { database: none, painter: none }
  const shared = { database: none, painter: 'ERR_ACCESS_DENIED' }
  const plain = { database: 'loaded', painter: 'loaded' }
  assert.deepEqual(await foundBy(startConfined(LOAD_PROBE, [], { heapMb: 256, programs: true })), { process: run, thread: run })
  assert.deepEqual(await foundBy(startConfined(LOAD_PROBE, [], { heapMb: 256, programs: false })), { process: shared, thread: shared })
  assert.deepEqual(await foundBy(fork(LOAD_PROBE, { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })), { process: plain, thread: plain })
})

test('the deck process that all share, and its threads, start no program', { timeout: 30_000 }, async () => {
  const { process: own, thread } = await foundBy(startConfined(LOAD_PROBE, [], { heapMb: 256, programs: false })) as Record<string, { painter: unknown }>
  assert.deepEqual([own?.painter, thread?.painter], ['ERR_ACCESS_DENIED', 'ERR_ACCESS_DENIED'])
})

test('the shared process shows, exports and edits a deck with a chart, and only a run’s process may start its painter', { timeout: 30_000 }, async t => {
  const { engine } = open()
  t.after(() => engine.end())
  const deck = deckId((await send(engine, 'chart', 'airdesign_get_app_state')).text)
  const { changed, text } = await send(engine, 'chart', 'airdesign_execute', { deck, script: 'insert({ kind: "block", block: "column", parent: insert({ kind: "slide" }), title: "", subtitle: "Orders", rows: [["May", 131], ["June", 128]], focus: "June", source: "Sales book" })' })
  assert.ok(changed, `The run’s script changes the deck: ${text.slice(0, 300)}`)
  const { slides } = await engine.paint(changed)
  const chart = slides.flatMap(slide => slide.charts)[0]
  const title = slides[0]?.texts[0]
  assert.ok(chart && title)
  const numbers = chart.series.map(({ name, values }) => ({ name, values: values.map(value => (value ?? 0) + 9) }))
  const edited = await engine.edit(changed, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: numbers })
  assert.equal(edited.status, 'saved', `A chart is changed by a script in a thread: ${edited.status === 'refused' ? edited.why : edited.status}`)
  const after = edited.status === 'saved' ? edited.deck : changed
  assert.deepEqual((await engine.paint(after)).slides.flatMap(slide => slide.charts)[0]?.series, numbers)
  const written = await engine.edit(after, { kind: 'text', node: title.node, was: title.text, text: 'Orders rose' })
  assert.equal(written.status, 'saved')
  for (const kind of ['pptx', 'pdf'] as const) assert.ok((await engine.file(kind, after)).byteLength > 1000)
  const [shared, run] = await Promise.all((await childrenNow()).map(async pid => (await readFile(`/proc/${pid}/cmdline`, 'utf8')).includes('--allow-child-process')))
  assert.deepEqual({ shared, run }, { shared: false, run: true })
})

test('an answer without the picture that was asked for is noticed, in the engine’s own words', () => {
  const said = String.raw`{"result":{"content":[{"type":"text","text":"{\"ok\":true,\"note\":\"Nothing changed: the script only read the deck. No screenshot of s:3: the server could not paint it without an open AirDesign tab. Use get for measured boxes.\"}"}]}}`
  assert.equal(missedPicture(new TextEncoder().encode(said)), 'the server could not paint it without an open AirDesign tab. Use get for measured boxes.')
  assert.equal(missedPicture(new TextEncoder().encode('{"result":{"content":[{"type":"image","data":"x"}]}}')), null)
  assert.equal(missedPicture(new TextEncoder().encode('No screenshot of m1x2:3: it is no longer on the deck.')), null)
})
