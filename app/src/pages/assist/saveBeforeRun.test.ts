import assert from 'node:assert/strict'
import test from 'node:test'
import { both, landAll, newTrip, readByRun, runAfter, saveAll, unnumbered } from './saveBeforeRun.ts'
import type { Saved } from './saveBeforeRun.ts'

const DOC = { id: 'd1', title: 'Kiosk sales note' }

function held() {
  let answer: (result: Saved) => void = () => {}
  let refuse: (error: unknown) => void = () => {}
  const saving = new Promise<Saved>((ok, no) => { answer = ok; refuse = no })
  return { saving, answer, refuse }
}

function run(save: Promise<Saved> | null) {
  let starts = 0
  const start = runAfter(() => saveAll([DOC], () => save), async () => { starts++; return 'run' })
  return { start, starts: () => starts }
}

test('with nothing to save, the run leaves before Send returns', async () => {
  const { start, starts } = run(null)
  const sent = start()
  assert.equal(starts(), 1)
  assert.equal(await sent, 'run')
})

test('the run never starts before the server answers the save', async () => {
  const { saving, answer } = held()
  const { start, starts } = run(saving)
  const sent = start()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(starts(), 0)
  answer({ status: 'saved' })
  assert.equal(await sent, 'run')
  assert.equal(starts(), 1)
})

test('the run waits for the slowest of several documents', async () => {
  const slow = held()
  let started = false
  const saves: Record<string, Promise<Saved> | null> = { a: Promise.resolve({ status: 'saved' }), b: null, c: slow.saving }
  const sent = runAfter(() => saveAll(['a', 'b', 'c'].map(id => ({ id, title: id })), id => saves[id]!), async () => { started = true })()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(started, false)
  slow.answer({ status: 'saved' })
  await sent
  assert.equal(started, true)
})

test('a refused save, a lost connection and a conflict each stop the run and say why', async () => {
  const cases: [Promise<Saved>, RegExp][] = [
    [Promise.reject(Object.assign(new Error('too big'), { code: 'too_large' })), /^Error: Your edits to “Kiosk sales note” weren’t saved\.$/],
    [Promise.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true })), /can’t be reached/],
    [Promise.resolve({ status: 'conflict', version: { n: 4 } }), /were kept as version 4/],
  ]
  for (const [save, why] of cases) {
    const { start, starts } = run(save)
    await assert.rejects(start(), why)
    assert.equal(starts(), 0)
  }
})

const state = {
  documents: ['own', 'asked', 'earlier', 'source', 'other'].map(id => ({ id, title: id })),
  issues: [{ id: 'LEG-1', title: 'Pricing', project: 'p1', document: 'own' }, { id: 'LEG-2', title: 'Listed', project: null }, { id: 'LEG-3', title: 'Not read', project: 'p2' }],
  projects: [{ id: 'p1', name: 'Launch' }, { id: 'p2', name: 'Other' }],
} as unknown as Parameters<typeof readByRun>[0]
const named = ({ documents, changes }: ReturnType<typeof readByRun>) => [documents.map(d => d.id), changes.flatMap(c => (c.id ? [`${c.collection}/${c.id}`] : []))]

test('a run on a work item reads its project and its own document, and a follow-up reads what the session was given before', () => {
  assert.deepEqual(named(readByRun(state, { issueId: 'LEG-1', documentId: 'asked', sources: ['source', 'LEG-2'] })), [['own', 'asked', 'source'], ['issues/LEG-1', 'issues/LEG-2', 'projects/p1']])
  assert.deepEqual(named(readByRun(state, {}, { issue: null, document: 'asked', project: 'p2', documents: ['earlier'], sources: ['source'] })), [['asked', 'earlier', 'source'], ['projects/p2']])
})

test('a change to a project the run reads holds the run until it lands, and a refused one stops it by name', async () => {
  for (const applied of [true, false]) {
    let land: (applied: boolean) => void = () => {}
    const landing = new Promise<boolean>(resolve => { land = resolve })
    let starts = 0
    const changes = [{ collection: 'projects', id: 'p1', title: '“Launch”' }, { collection: 'issues', id: 'LEG-1', title: '“Pricing”' }]
    const sent = runAfter(() => both(null, landAll(changes, collection => (collection === 'projects' ? landing : null))), async () => { starts++ })()
    await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal(starts, 0)
    land(applied)
    if (applied) await sent
    else await assert.rejects(sent, /^Error: Your edits to “Launch” weren’t saved\.$/)
    assert.equal(starts, applied ? 1 : 0)
  }
})

test('a run stopped while it waits never leaves, even once the save lands', async () => {
  const { saving, answer } = held()
  const trip = newTrip()
  let starts = 0
  const sent = runAfter(() => saving, async () => { starts++ }, trip)()
  assert.equal(trip.left, false)
  trip.cancel()
  answer({ status: 'saved' })
  await assert.rejects(sent)
  assert.deepEqual([starts, trip.left], [0, false])
})

test('a run that has left says so, and one with nothing to wait for leaves at once', async () => {
  const trip = newTrip()
  const sent = runAfter(() => null, async () => 'run', trip)()
  assert.equal(trip.left, true)
  assert.equal(await sent, 'run')
})

test('a page still checking for older changes says so instead of blaming the document', async () => {
  const checking = Object.assign(new Error('Legan is still checking.'), { code: 'still_checking' })
  await assert.rejects(saveAll([DOC], () => Promise.reject(checking))!, checking)
  await assert.rejects(saveAll([DOC], () => Promise.reject(new Error('no')))!, { code: 'document_unsaved' })
})

test('work on an item with an open question about its number waits, and work on another item does not', () => {
  const asks = [{ id: 'q', collection: 'issues', record: 'ADV-12', kind: 'taken' as const, mine: { title: 'Call the auditor' }, theirs: null, stays: { issues: ['ADV-13'], documents: 0 } }]
  assert.deepEqual([{ issueId: 'ADV-12' }, { issueId: 'ADV-13' }, { issueId: 'ADV-1', sources: ['ADV-12'] }].map(ask => unnumbered(asks, ask)?.message), Array(3).fill('“Call the auditor” wasn’t saved. Review it, then try again.'))
  assert.deepEqual([unnumbered(asks, { issueId: 'ADV-1' }), unnumbered([{ ...asks[0]!, kind: 'changed' }], { issueId: 'ADV-12' }), unnumbered(undefined, { issueId: 'ADV-12' })], [null, null, null])
})
