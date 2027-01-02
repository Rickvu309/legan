import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApi } from './api.ts'
import { followRun } from './follow.ts'
import type { FollowReadOptions, RunEvent } from './follow.ts'

interface Ask {
  after: number
  wait: boolean
  signal: AbortSignal | undefined
}

function tailServer(total: number) {
  const all: RunEvent[] = Array.from({ length: total }, (_, i) => ({ seq: i + 1, type: 'text' }))
  const asks: Ask[] = []
  const waiting = new Set<() => void>()
  let live = true
  const page = (after: number) => ({ events: all.filter(e => e.seq > after), lastSeq: all.length, live })
  return {
    asks,
    held: () => waiting.size,
    add(n: number) {
      for (let i = 0; i < n; i++) all.push({ seq: all.length + 1, type: 'text' })
      for (const wake of [...waiting]) wake()
    },
    end() {
      live = false
      all.push({ seq: all.length + 1, type: 'done' })
      for (const wake of [...waiting]) wake()
    },
    api: {
      runs: {
        events: (_runId: string, after: number, { wait = false, signal }: FollowReadOptions = {}) => {
          asks.push({ after, wait, signal })
          if (!wait || !live || all.length > after) return Promise.resolve(page(after))
          return new Promise<ReturnType<typeof page>>((resolve, reject) => {
            const wake = () => {
              waiting.delete(wake)
              resolve(page(after))
            }
            waiting.add(wake)
            signal?.addEventListener('abort', () => {
              waiting.delete(wake)
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            }, { once: true })
          })
        },
      },
    },
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const seqs = (list: readonly RunEvent[]) => list.map(e => e.seq)

test('a follower of a live run keeps one held request open and gets each new event without the run record moving', async () => {
  const server = tailServer(2)
  const seen: number[][] = []
  const follower = followRun({ api: server.api, runId: 'run_1', onEvents: list => seen.push(seqs(list)) })
  follower.update({ events: 2 })
  await settle()
  assert.deepEqual(seqs(follower.events()), [1, 2])
  assert.equal(server.held(), 1)
  assert.deepEqual(server.asks.map(a => [a.after, a.wait]), [[0, true], [2, true]])

  server.add(1)
  await settle()
  server.add(2)
  await settle()
  assert.deepEqual(seen, [[1, 2], [1, 2, 3], [1, 2, 3, 4, 5]])
  assert.deepEqual(server.asks.map(a => a.after), [0, 2, 3, 5])
  assert.equal(server.held(), 1)

  follower.update({ events: 5 })
  await settle()
  assert.equal(server.asks.length, 4)
  follower.stop()
  await follower.idle()
})

test('a follower stops asking once the run has ended and every event is in', async () => {
  const server = tailServer(1)
  const follower = followRun({ api: server.api, runId: 'run_1' })
  follower.update({ events: 1 })
  await settle()
  server.end()
  await follower.idle()
  assert.deepEqual(seqs(follower.events()), [1, 2])
  assert.equal(server.held(), 0)
  assert.deepEqual(server.asks.map(a => a.after), [0, 1])
})

test('holding a follower cancels its open request, and resuming opens one again from where it was', async () => {
  const server = tailServer(1)
  const follower = followRun({ api: server.api, runId: 'run_1' })
  follower.update({ events: 1 })
  await settle()
  const open = server.asks.at(-1)?.signal
  follower.hold()
  await follower.idle()
  assert.equal(open?.aborted, true)
  assert.equal(server.held(), 0)
  server.add(1)
  await settle()
  assert.equal(server.asks.length, 2)

  follower.resume()
  await settle()
  assert.deepEqual(seqs(follower.events()), [1, 2])
  assert.deepEqual(server.asks.slice(2).map(a => [a.after, a.wait]), [[1, true], [2, true]])
  assert.equal(server.held(), 1)
  follower.stop()
  await follower.idle()
  assert.equal(server.asks.at(-1)?.signal?.aborted, true)
})

test('a hold and resume while the cancelled request is still settling leaves exactly one request open', async () => {
  const server = tailServer(1)
  const follower = followRun({ api: server.api, runId: 'run_1' })
  follower.update({ events: 1 })
  await settle()
  follower.hold()
  follower.resume()
  await settle()
  assert.equal(server.held(), 1)
  server.add(1)
  await settle()
  assert.deepEqual(seqs(follower.events()), [1, 2])
  follower.stop()
  await follower.idle()
})

test('a server that does not hold or say live is followed by the run record as before', async () => {
  const all = [{ seq: 1, type: 'text' }, { seq: 2, type: 'text' }]
  const asked: number[] = []
  const api = { runs: { events: async (_id: string, after: number) => (asked.push(after), { events: all.filter(e => e.seq > after), lastSeq: all.length }) } }
  const follower = followRun({ api, runId: 'run_1' })
  follower.update({ events: 2 })
  await follower.idle()
  assert.deepEqual(asked, [0])
  all.push({ seq: 3, type: 'text' })
  await settle()
  assert.deepEqual(asked, [0])
  follower.update({ events: 3 })
  await follower.idle()
  assert.deepEqual(asked, [0, 2])
  assert.deepEqual(seqs(follower.events()), [1, 2, 3])
})

test('the events route asks the server to hold only when told to, and passes the signal through', async () => {
  const urls: string[] = []
  const signals: Array<AbortSignal | null | undefined> = []
  const api = createApi({ fetch: async (url, init = {}) => (urls.push(url), signals.push(init.signal), { status: 200, ok: true, json: async () => ({ events: [] }) }) as unknown as Response })
  const controller = new AbortController()
  await api.runs.events('run_1', 4)
  await api.runs.events('run_1', 4, { signal: controller.signal })
  await api.runs.events('run_1', 4, { wait: true, signal: controller.signal })
  assert.deepEqual(urls, ['/api/runs/run_1/events?after=4', '/api/runs/run_1/events?after=4', '/api/runs/run_1/events?after=4&wait=1'])
  assert.deepEqual(signals, [undefined, controller.signal, controller.signal])
})

test('a request cut off by a hold after its answer started, or an empty answer, is never read as a page', async () => {
  const answers: Array<() => unknown> = []
  const asked: number[] = []
  const errors: unknown[] = []
  const waits: number[] = []
  let release: () => void = () => {}
  const api = {
    runs: {
      events: (_id: string, after: number, { signal }: FollowReadOptions = {}) => {
        asked.push(after)
        const next = answers.shift()
        if (next) return Promise.resolve(next() as never)
        return new Promise<never>(resolve => {
          release = () => resolve(null as never)
          signal?.addEventListener('abort', () => release(), { once: true })
        })
      },
    },
  }
  answers.push(() => ({ events: [{ seq: 1, type: 'text' }], lastSeq: 1, live: true }))
  const follower = followRun({ api, runId: 'run_1', sleep: async ms => { waits.push(ms) }, random: () => 0.5, onError: e => errors.push(e) })
  follower.update({ events: 1 })
  await settle()
  follower.hold()
  await follower.idle()
  assert.deepEqual(errors, [])
  assert.deepEqual(seqs(follower.events()), [1])

  answers.push(() => null, () => ({ events: [{ seq: 2, type: 'text' }], lastSeq: 2, live: false }))
  follower.resume()
  await follower.idle()
  assert.equal(errors.length, 1)
  assert.deepEqual(waits, [500])
  assert.deepEqual(seqs(follower.events()), [1, 2])
  assert.deepEqual(asked, [0, 1, 1, 1])
})

function silentServer(total: number) {
  const all: RunEvent[] = Array.from({ length: total }, (_, i) => ({ seq: i + 1, type: 'text' }))
  const asks: Array<{ after: number; signal: AbortSignal | undefined; answer: () => void }> = []
  const holding = { always: false }
  return {
    asks,
    holding,
    store(n: number) {
      for (let i = 0; i < n; i++) all.push({ seq: all.length + 1, type: 'text' })
    },
    api: {
      runs: {
        events: (_runId: string, after: number, { signal }: FollowReadOptions = {}) =>
          new Promise<{ events: RunEvent[]; lastSeq: number; live: boolean }>((resolve, reject) => {
            const answer = () => resolve({ events: all.filter(e => e.seq > after), lastSeq: all.length, live: true })
            asks.push({ after, signal, answer })
            signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
            if (all.length > after && !holding.always) answer()
          }),
      },
    },
  }
}

function heldSleep() {
  const wakes: Array<() => void> = []
  return { wakes, sleep: () => new Promise<void>(resolve => { wakes.push(resolve) }) }
}

test('when the run record is ahead and the held request stays silent, the follower cuts it and fetches the events', async () => {
  const server = silentServer(1)
  const { wakes, sleep } = heldSleep()
  const errors: unknown[] = []
  const follower = followRun({ api: server.api, runId: 'run_1', sleep, onError: e => errors.push(e) })
  follower.update({ events: 1 })
  await settle()
  server.store(2)
  follower.update({ events: 3 })
  await settle()
  assert.deepEqual(server.asks.map(a => a.after), [0, 1])
  assert.equal(wakes.length, 1)
  wakes[0]?.()
  await settle()
  assert.equal(server.asks[1]?.signal?.aborted, true)
  assert.deepEqual(seqs(follower.events()), [1, 2, 3])
  assert.deepEqual(server.asks.map(a => a.after), [0, 1, 1, 3])
  assert.deepEqual(errors, [])
  follower.stop()
  await follower.idle()
})

test('a held request that answers soon after the run record moved is not cut', async () => {
  const server = silentServer(1)
  const { wakes, sleep } = heldSleep()
  const follower = followRun({ api: server.api, runId: 'run_1', sleep })
  follower.update({ events: 1 })
  await settle()
  server.store(1)
  follower.update({ events: 2 })
  server.asks[1]?.answer()
  await settle()
  assert.equal(wakes.length, 1)
  wakes[0]?.()
  await settle()
  assert.deepEqual(server.asks.map(a => [a.after, a.signal?.aborted]), [[0, false], [1, false], [2, false]])
  assert.deepEqual(seqs(follower.events()), [1, 2])
  follower.stop()
  await follower.idle()
})

test('a slow fetch of events the record already named is never cut, however often the record moves', async () => {
  const server = silentServer(1)
  const { wakes, sleep } = heldSleep()
  const follower = followRun({ api: server.api, runId: 'run_1', sleep })
  follower.update({ events: 1 })
  await settle()
  server.holding.always = true
  server.store(1)
  follower.update({ events: 2 })
  wakes[0]?.()
  await settle()
  for (let last = 3; last <= 6; last++) {
    server.store(1)
    follower.update({ events: last })
    for (const wake of wakes) wake()
    await settle()
  }
  assert.deepEqual(server.asks.map(a => [a.after, a.signal?.aborted]), [[0, false], [1, true], [1, false]])
  server.asks[2]?.answer()
  await settle()
  assert.deepEqual(seqs(follower.events()), [1, 2, 3, 4, 5, 6])
  follower.stop()
  await follower.idle()
})
