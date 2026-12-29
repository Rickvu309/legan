import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StreamSourceClass, SyncResponse } from './client.ts'

globalThis.location ??= { pathname: '/linh-law', search: '', hash: '' } as Location
globalThis.history ??= { state: null, replaceState() {} } as unknown as History

const { getState, startStore } = await import('../store.ts')
const { startRemote } = await import('./index.ts')

type Sent = { mutationId: string; collection: string; id: string; data?: Record<string, unknown> }

const response = (body: unknown): SyncResponse => ({ status: 200, ok: true, json: async () => body })

async function opened(records: unknown[]) {
  startStore([])
  const sent: Sent[] = []
  const fetch = async (url: string, init: RequestInit = {}): Promise<SyncResponse> => {
    if (url.endsWith('/auth/session')) return response({ account: { id: 'acct_1', email: 'an.nguyen@example.com' }, workspace: { slug: 'linh-law', name: 'Linh Law' } })
    if (url.endsWith('/sync/snapshot')) return response({ seq: 1, records })
    const { mutations } = JSON.parse(String(init.body)) as { mutations: Sent[] }
    sent.push(...mutations)
    return response({ results: mutations.map((m, i) => ({ mutationId: m.mutationId, status: 'applied', seq: i + 2, record: { collection: m.collection, id: m.id, data: m.data ?? null, rev: 1, deleted: false } })) })
  }
  class Source {
    onerror = null
    addEventListener() {}
    close() {}
  }
  const result = await startRemote({ fetch: fetch as never, EventSource: Source as unknown as StreamSourceClass, leave: () => {} })
  assert.equal(result.state, 'signed-in')
  for (const end = Date.now() + 5_000; !sent.length && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(sent.length, 'the first load saves what the workspace lacks')
  await new Promise(resolve => setTimeout(resolve, 200))
  if (result.state === 'signed-in') result.client.stop()
  return { me: getState().people[0]!, people: sent.filter(m => m.collection === 'people') }
}

test('a person without a saved name gets one from their address, and it is saved once', async () => {
  const { me, people } = await opened([])
  assert.deepEqual([me.name, me.first], ['An Nguyen', 'An'])
  assert.deepEqual(people.map(m => m.data?.['name']), ['An Nguyen'])
})

test('a saved name stays as it is, and nothing about the person is written', async () => {
  const { me } = await opened([])
  const { me: kept, people } = await opened([{ collection: 'people', id: me.id, data: { ...me, name: 'An.nguyen', first: 'An.nguyen' }, rev: 1, deleted: false }])
  assert.deepEqual([kept.name, kept.first], ['An.nguyen', 'An.nguyen'])
  assert.deepEqual(people, [])
})
