import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CachedSnapshot } from './cache.ts'
import { createClient, type ClientOptions, type Mutation, type StreamChange } from './client.ts'
import type { Data } from './records.ts'

test('a page goes on from the number of its reading and its stream, never from the 0 in an answer', async t => {
  const streams: Stream[] = []
  class Stream {
    onerror: (() => void) | null = null
    heard = new Map<string, (event: { data: string }) => void>()
    url: string
    constructor(url: string) {
      this.url = url
      streams.push(this)
    }
    addEventListener(name: string, fn: (event: { data: string }) => void) {
      this.heard.set(name, fn)
    }
    close() {}
  }
  const record = (rev: number, name: string) => ({ collection: 'teams', id: 'one', rev, deleted: false, data: { id: 'one', name } })
  const sent: Mutation[] = []
  let again = false
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => ({ seq: 7, records: [record(1, 'One')] }) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Mutation[] }
    const results = mutations.map(({ mutationId, data }) => {
      const answer = { status: 'applied', seq: 0, record: record(2 + sent.length, String(data?.['name'])) }
      return { mutationId, ...(again ? { status: 'duplicate', first: answer } : answer) }
    })
    sent.push(...mutations)
    return { status: 200, ok: true, json: async () => ({ results }) }
  }
  let state: Data = {}
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update(patch: Data) {
      state = { ...state, ...patch }
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const kept: number[] = []
  const cache = { read: async () => null, write: async (snap: CachedSnapshot) => void kept.push(snap.seq), clear: async () => {} }
  const client = createClient({ store, fetch, EventSource: Stream, cache, sleep: async () => {} })
  t.after(() => client.stop())
  assert.ok(await client.start())
  const after = () => new URL(streams.at(-1)!.url, 'https://example.test').searchParams.get('after')
  const rename = async (name: string) => {
    store.update({ teams: [{ ...(state['teams'] as Data[])[0], name }] })
    await client.idle()
  }
  const reopened = async () => {
    const count = streams.length
    streams.at(-1)?.onerror?.()
    for (let turn = 0; streams.length === count && turn < 100; turn++) await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(streams.length, count + 1)
    return after()
  }
  assert.deepEqual([client.cursor, after()], [7, '7'])
  await rename('Two')
  assert.deepEqual([sent.length, client.cursor, client.revOf('teams', 'one'), await reopened()], [1, 7, 2, '7'])
  const change: StreamChange = { ...record(3, 'Three'), seq: 9, mutationId: 'of-another-person' }
  streams.at(-1)?.heard.get('change')?.({ data: JSON.stringify(change) })
  again = true
  await rename('Four')
  assert.deepEqual([sent.length, client.cursor, await reopened()], [2, 9, '9'])
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.ok(kept.every(seq => seq === 7 || seq === 9), kept.join())
})
