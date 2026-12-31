import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createClient, type ClientOptions } from '../../lib/remote/testing/client.ts'
import { whenAttached } from './attached.ts'

type Data = Record<string, unknown>
type Sent = { mutationId: string; op: string; collection: string; id: string; data: Data }
type Answer = 'takes' | 'takes without a list' | 'refuses' | 'refuses the request' | 'issue is deleted' | 'no connection'

const FILE = { fileId: 'f-1', name: 'brief.pdf' }
const HELD = { fileId: 'f-0', name: 'held.pdf' }
const turn = (n = 1): Promise<void> => new Promise(resolve => { setTimeout(resolve, 2 * n) })

async function openPage(t: TestContext, first: Answer) {
  const net = { answer: first }
  const sent: Sent[] = []
  let row: Data = { id: 'LEG-1', title: 'Brief', files: [HELD] }
  let rev = 1
  let state: Record<string, Data[]> = { issues: [] }
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (next: Data) => { state = { ...state, ...next } as typeof state; listeners.forEach(fn => fn()) },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const record = (data: Data) => ({ collection: 'issues', id: 'LEG-1', data, rev, deleted: false })
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => structuredClone({ seq: 1, records: [record(row)] }) }
    if (net.answer === 'no connection') return { status: 503, ok: false, json: async () => ({}) }
    if (net.answer === 'refuses the request') return { status: 400, ok: false, json: async () => ({}) }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Sent[] }
    sent.push(...mutations)
    const results = mutations.map(m => {
      if (net.answer === 'issue is deleted') return { mutationId: m.mutationId, status: 'refused' as const, reason: 'deleted' }
      if (net.answer === 'refuses') return { mutationId: m.mutationId, status: 'refused' as const, reason: 'forbidden' }
      row = { ...row, ...m.data }
      rev++
      const { files: _files, ...shown } = row
      return { mutationId: m.mutationId, status: 'applied' as const, seq: rev, record: record(net.answer === 'takes' ? row : shown) }
    })
    return { status: 200, ok: true, json: async () => structuredClone({ results }) }
  }
  class Stream {
    onerror = null
    addEventListener(type: string, fn: (event: { data: string }) => void) { if (type === 'ready') queueMicrotask(() => fn({ data: '{}' })) }
    close() {}
  }
  const client = createClient({ store, fetch, EventSource: Stream, defaults: () => ({ issues: [] }), every: () => () => {}, visible: () => () => {}, sleep: () => turn() })
  t.after(client.stop)
  await client.start()
  await turn()
  const files = () => (state['issues']![0]!['files'] ?? []) as Data[]
  const change = (data: Data) => store.update({ issues: state['issues']!.map(issue => ({ ...issue, ...data })) })
  const attach = (file: Data = FILE) => change({ files: [...files(), file] })
  const heard: string[] = []
  const listen = (file = FILE) => void whenAttached(client, 'LEG-1', file.fileId).then(end => heard.push(`${file.name} ${end}`))
  return { net, sent, client, files, change, attach, heard, listen }
}

test('a file counts as attached once the server took it', async t => {
  const page = await openPage(t, 'takes')
  page.attach()
  page.listen()
  assert.deepEqual(page.heard, [])
  await turn(5)
  assert.deepEqual(page.heard, ['brief.pdf taken'])
  assert.deepEqual(page.files(), [HELD, FILE])
})

test('a file the server took counts as attached when the answer leaves the list of files out', async t => {
  const page = await openPage(t, 'takes without a list')
  page.attach()
  page.listen()
  await turn(5)
  assert.deepEqual(page.heard, ['brief.pdf taken'])
})

for (const answer of ['refuses', 'refuses the request'] as const) test(`a file is not attached when the server ${answer}`, async t => {
  const page = await openPage(t, answer)
  page.attach()
  page.listen()
  await turn(5)
  assert.deepEqual(page.heard, ['brief.pdf refused'])
  assert.deepEqual(page.files(), [HELD])
})

test('nothing is said about a file until the connection is back', async t => {
  const page = await openPage(t, 'no connection')
  page.attach()
  page.listen()
  await turn(5)
  assert.deepEqual(page.heard, [])
  page.net.answer = 'takes'
  await turn(10)
  assert.deepEqual(page.heard, ['brief.pdf taken'])
})

test('a refused change of the title says nothing about a file, and each file gets its own answer', async t => {
  const page = await openPage(t, 'refuses')
  const second = { fileId: 'f-2', name: 'plan.pdf' }
  page.change({ title: 'Another title' })
  await turn(5)
  page.attach()
  page.listen()
  await turn(5)
  page.net.answer = 'takes'
  page.attach(second)
  page.listen(second)
  await turn(5)
  assert.deepEqual(page.heard, ['brief.pdf refused', 'plan.pdf taken'])
})

test('a file for an issue that was deleted meanwhile is neither attached nor refused', async t => {
  const page = await openPage(t, 'issue is deleted')
  page.attach()
  page.listen()
  await turn(10)
  assert.deepEqual(page.heard, ['brief.pdf gone'])
})
