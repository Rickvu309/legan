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
