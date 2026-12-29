import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { createClient, type ClientOptions } from './client.ts'
import { createTakenOut } from './takenOut.ts'

type Data = Record<string, unknown>
type Sent = { mutationId: string; op: string; collection: string; id: string; data: Data; from?: Data; undoes?: Record<string, string> }
type File = { fileId?: string; id?: string; name: string }

const KINDS = {
  issues: [{ fileId: 'f1', name: 'one' }, { fileId: 'f2', name: 'two' }, { fileId: 'f3', name: 'three' }],
  projects: [{ id: 'f1', name: 'one' }, { id: 'f2', name: 'two' }, { id: 'f3', name: 'three' }],
} as const
type Kind = keyof typeof KINDS

async function page(kind: Kind, { beside = true } = {}) {
  let row: { data: Data; rev: number } = { data: { id: 'r', title: 'One', name: 'One', files: [...KINDS[kind]] }, rev: 1 }
  let seq = 0
  let hold: Promise<void> | null = null
  let conflicts = 0
  let away = false
  const batches: Sent[][] = []
  const answer = (body: unknown) => ({ status: 200, ok: true, json: async () => body })
  const write = ({ mutationId, data }: Sent) => {
    if (conflicts > 0) {
      conflicts--
      row = { data: { ...row.data, summary: 'By a colleague' }, rev: row.rev + 1 }
      return { mutationId, status: 'conflict', record: { collection: kind, id: 'r', ...row, deleted: false } }
    }
    row = { data: { ...row.data, ...data }, rev: row.rev + 1 }
    return { mutationId, status: 'applied', seq: ++seq, record: { collection: kind, id: 'r', ...row, deleted: false } }
  }
  const fetch = (async (url: string, init: { body?: string } = {}) => {
    if (url.endsWith('/sync/snapshot')) return answer({ seq, records: [{ collection: kind, id: 'r', ...row, deleted: false }], numbers: {} })
    const { mutations } = JSON.parse(init.body!) as { mutations: Sent[] }
    batches.push(mutations)
    if (hold) await hold
    if (away) {
      away = false
      throw new TypeError('offline')
    }
    return answer({ results: mutations.map(write) })
  }) as unknown as ClientOptions['fetch']
  class Stream { onerror = null; addEventListener() {} close() {} }
  let state: Record<string, Data[]> = { [kind]: [] }
  const heard = new Set<() => void>()
  const update = (next: unknown) => {
    state = { ...state, ...(typeof next === 'function' ? next(state) : next) }
    for (const tell of heard) tell()
  }
  const store = { getState: () => state, update, subscribe: (tell: () => void) => { heard.add(tell); return () => heard.delete(tell) } }
  const client = createClient({ store: store as unknown as ClientOptions['store'], fetch, EventSource: Stream as unknown as ClientOptions['EventSource'], sleep: async () => {}, random: () => 0.5, takenOut: createTakenOut(() => beside) })
  await client.start()
  const files = (): File[] => state[kind]![0]!['files'] as File[]
  const set = (next: readonly File[]) => update({ [kind]: state[kind]!.map(one => ({ ...one, files: next })) })
  const nameOf = (file: File) => file.fileId ?? file.id
  const out = (...ids: string[]) => set(files().filter(file => !ids.includes(nameOf(file)!)))
  const back = (...ids: string[]) => set([...files(), ...KINDS[kind].filter(file => ids.includes(nameOf(file)!))])
  const done = async () => { for (let i = 0; i < 6; i++) { await client.idle(); await setImmediate() } }
  return {
    out, back, done, batches,
    shown: () => files().map(nameOf),
    stored: () => (row.data['files'] as File[]).map(nameOf),
    conflict: (times: number) => { conflicts = times },
    loseOne: () => { away = true },
    stop: () => { let go = () => {}; hold = new Promise(resolve => { go = () => { hold = null; resolve() } }); return go },
  }
}

for (const kind of Object.keys(KINDS) as Kind[]) {
  test(`${kind}: the write that puts a file back names the write that took it out`, async () => {
    const p = await page(kind)
    p.out('f1')
    await p.done()
    p.out('f2')
    await p.done()
    p.back('f1')
    await p.done()
    p.back('f2')
    await p.done()
    const sent = p.batches.flat()
    assert.deepEqual(sent.map(m => m.undoes), [undefined, undefined, { f1: sent[0]!.mutationId }, { f2: sent[1]!.mutationId }])
    assert.deepEqual(p.stored().toSorted(), ['f1', 'f2', 'f3'])
  })

  test(`${kind}: one write can put back files that two writes took out`, async () => {
    const p = await page(kind)
    p.out('f1')
    await p.done()
    p.out('f2')
    await p.done()
    p.back('f1', 'f2')
    await p.done()
    const sent = p.batches.flat()
    assert.deepEqual(sent.at(-1)!.undoes, { f1: sent[0]!.mutationId, f2: sent[1]!.mutationId })
  })

  test(`${kind}: a file put back at once waits for the answer and names the id that was taken in the end`, async () => {
    const p = await page(kind)
    const go = p.stop()
    p.conflict(1)
    p.out('f1')
    await setImmediate()
    p.back('f1')
    await setImmediate()
    assert.equal(p.batches.length, 1)
    go()
    await p.done()
    const sent = p.batches.flat()
    assert.equal(sent.length, 3)
    assert.notEqual(sent[0]!.mutationId, sent[1]!.mutationId)
    assert.deepEqual(sent.map(m => m.undoes), [undefined, undefined, { f1: sent[1]!.mutationId }])
    assert.deepEqual(p.shown().toSorted(), ['f1', 'f2', 'f3'])
  })

  test(`${kind}: a file taken out again is put back with the later id`, async () => {
    const p = await page(kind)
    for (const act of [p.out, p.back, p.out, p.back]) {
      act('f1')
      await p.done()
    }
    const sent = p.batches.flat()
    assert.deepEqual(sent.map(m => m.undoes), [undefined, { f1: sent[0]!.mutationId }, undefined, { f1: sent[2]!.mutationId }])
  })

  test(`${kind}: a write sent twice keeps its id and its note, and a write that waits for a new try gets the note anew`, async () => {
    const p = await page(kind)
    p.out('f1')
    await p.done()
    p.loseOne()
    p.conflict(1)
    p.back('f1')
    await p.done()
    const [first, ...rest] = p.batches.flat()
    assert.equal(rest.length, 3)
    assert.deepEqual(rest[0], rest[1])
    assert.deepEqual(rest.map(m => m.undoes), Array(3).fill({ f1: first!.mutationId }))
  })

  test(`${kind}: alone, and for a file this page took out nowhere, nothing is named`, async () => {
    const alone = await page(kind, { beside: false })
    alone.out('f1')
    await alone.done()
    alone.back('f1')
    await alone.done()
    assert.deepEqual(alone.batches.flat().map(m => 'undoes' in m), [false, false])
  })
}

test('the memory reads the pictures of a document in the same way', () => {
  const memory = createTakenOut(() => true)
  const text = { type: 'p', text: 'Words' }
  const picture = (file: string) => ({ type: 'picture', file })
  const all = { body: [text, picture('p1'), picture('p2')] }
  memory.learn('documents', 'd', all, { body: [text, picture('p2')] }, 'save-1')
  memory.learn('documents', 'd', { body: [text, picture('p2')] }, { body: [text] }, 'save-2')
  assert.deepEqual(memory.undoes('documents', 'd', { body: [text] }, all), { p1: 'save-1', p2: 'save-2' })
  assert.equal(memory.undoes('documents', 'other', { body: [text] }, all), undefined)
  assert.equal(memory.undoes('documents', 'd', all, all), undefined)
})
