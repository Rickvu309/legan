import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from './client.ts'
import { fingerprint } from './fingerprint.ts'
import { keepChanges, type Queue } from './kept.ts'
import type { KeptChange } from './stored.ts'

function device() {
  const files = new Map<string, string>()
  const storage = {
    get length() { return files.size },
    key: (i: number) => [...files.keys()][i] ?? null,
    getItem: (key: string) => files.get(key) ?? null,
    setItem: (key: string, value: string) => files.set(key, value),
    removeItem: (key: string) => files.delete(key),
  }
  const saved = () => [...files.values()].flatMap(text => (JSON.parse(text) as { changes: KeptChange[] }).changes)
  async function open() {
    const client = createClient({
      store: { getState: () => ({}), update() {}, subscribe: () => () => {} },
      fetch: async () => assert.fail('Only local changes are expected'),
      EventSource: class { onerror = null; addEventListener() {} close() {} },
    })
    let queue!: Queue
    const keeper = client.keep(q => {
      queue = q
      return keepChanges({ ...q, flush() {} }, { storage, account: 'local' })
    })
    await keeper.taken
    const patch = (id: string, name: string) => queue.enqueue('projects', { op: 'patch', collection: 'projects', id, data: { name } })
    const pending = () => queue.pending.map(({ m }) => [m.id, m.op, m.data?.['name']])
    return { queue, keeper, patch, pending, stop: client.stop }
  }
  return { open, saved }
}

test('Saved patches keep only new edits after a project deletion', async t => {
  const { open, saved } = device()
  const page = await open()
  t.after(page.stop)
  const first = 'Before '.repeat(40)
  const second = 'After '.repeat(40)
  page.patch('p', first)
  page.patch('p', 'Previous')
  page.patch('q', 'Other')
  page.keeper.save()
  const names = () => saved().map(item => [item.record, item.op, item.data['name']])
  assert.deepEqual(names(), page.pending().slice(1))
  page.queue.enqueue('projects', { op: 'delete', collection: 'projects', id: 'p' })
  page.keeper.save()
  assert.deepEqual(names(), [['q', 'patch', 'Other']])
  page.patch('p', second)
  page.patch('p', 'Current')
  page.keeper.save()
  assert.deepEqual(page.pending(), [
    ['p', 'patch', first], ['p', 'patch', 'Previous'], ['q', 'patch', 'Other'],
    ['p', 'delete', undefined], ['p', 'patch', second], ['p', 'patch', 'Current'],
  ])
  const expected = [['q', 'patch', 'Other'], ['p', 'patch', 'Current']]
  assert.deepEqual(names(), expected)
  assert.deepEqual(saved()[1]!.own, [{ name: { long: fingerprint(second) } }])
  page.stop()
  const next = await open()
  t.after(next.stop)
  assert.deepEqual(next.pending(), expected)
  assert.deepEqual(names(), expected)
})

test('A retry replaces the previous pending mutation ID and survives another reload', async t => {
  const { open, saved } = device()
  const page = await open()
  page.patch('p', 'Launch')
  page.stop()
  const next = await open()
  const entry = next.queue.pending[0]!
  const old = entry.m.mutationId
  next.keeper.settle(entry, { status: 'conflict', record: { collection: 'projects', id: 'p', data: { id: 'p' }, rev: 2 } })
  const current = entry.m.mutationId
  assert.notEqual(current, old)
  assert.deepEqual([...next.queue.pendingIds], [current])
  next.stop()
  assert.deepEqual(saved().map(item => [item.id, item.turn]), [[old, 1]])
  const again = await open()
  t.after(again.stop)
  assert.deepEqual([...again.queue.pendingIds], [current])
  assert.deepEqual(again.pending(), [['p', 'patch', 'Launch']])
})
