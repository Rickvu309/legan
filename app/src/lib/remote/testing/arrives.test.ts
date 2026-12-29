import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { emptyComputer } from '../../agent/computer.ts'
import { getState, startStore, subscribe, update } from '../../store.ts'
import { createClient, type StreamEvent } from '../client.ts'
import type { Data } from '../records.ts'

export type Arriving = { collection: string; id: string; data: Data }

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location

type Handlers = Map<string, (event: StreamEvent) => void>

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

async function pageWith(records: readonly Arriving[]) {
  const streams = new Set<Handlers>()
  let seq = records.length
  class Stream {
    handlers: Handlers = new Map()
    onerror = null
    constructor() { streams.add(this.handlers) }
    addEventListener(type: string, listener: (event: StreamEvent) => void) { this.handlers.set(type, listener) }
    close() { streams.delete(this.handlers) }
  }
  startStore([{ data: { computer: emptyComputer() } }])
  const client = createClient({
    store: { getState, update, subscribe },
    fetch: async url => json(url.endsWith('/sync/snapshot') ? { seq, records: records.map(record => ({ ...record, rev: 1, deleted: false })) } : { results: [] }),
    EventSource: Stream,
    every: () => () => {},
  })
  await client.start()
  return {
    async change(record: Arriving) {
      seq += 1
      const data = JSON.stringify({ ...record, seq, op: 'put', rev: seq + 1, deleted: false, origin: 'server', mutationId: `change-${seq}` })
      for (const handlers of streams) handlers.get('change')?.({ data })
      await setImmediate()
    },
    stop: () => client.stop(),
  }
}

export async function arrives({ before, now }: { before: readonly Arriving[]; now: readonly Arriving[] }, see: (how: string) => void): Promise<void> {
  const opened = await pageWith([...before.filter(old => !now.some(({ collection, id }) => collection === old.collection && id === old.id)), ...now])
  try { see('in the snapshot') } finally { opened.stop() }
  const open = await pageWith(before)
  try {
    for (const record of now) await open.change(record)
    see('in a live change')
  } finally { open.stop() }
}

test('a record reaches the page in the first snapshot and in a live change', async () => {
  const computer = (name: string): Arriving => ({ collection: 'computers', id: 'laptop', data: { id: 'laptop', name } })
  const seen: string[] = []
  await arrives({ before: [computer('Before')], now: [computer('Now')] }, how => { seen.push(`${getState().computers![0]!.name} ${how}`) })
  assert.deepEqual(seen, ['Now in the snapshot', 'Now in a live change'])
})
