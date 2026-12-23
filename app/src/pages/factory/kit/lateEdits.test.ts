import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEdits, type Fields } from './edits.ts'
import { lateEdits } from './lateEdits.ts'

function world(server: Fields) {
  const state = { server }
  const kept: Record<string, string> = {}
  const edits = createEdits({
    server: () => state.server,
    write: (_collection, _id, fields) => { state.server = { ...state.server, ...fields } },
    settled: () => Promise.resolve(),
    reachable: () => true,
    keep: (key, text) => { if (text) kept[key] = text; else delete kept[key] },
    kept: () => kept,
    problem: () => null,
    later: () => () => {},
  })
  const hasLate = lateEdits(edits)
  let resumed = 0
  const look = async () => {
    if (hasLate(kept)) {
      resumed++
      edits.resume()
    }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return { state, kept, edits, hasLate, look, resumed: () => resumed, view: () => edits.view('requirements', 'REQ-1') }
}

const KEY = 'factory:edit:requirements:REQ-1'

test('an edit that arrives later shows and is saved', async () => {
  const { state, kept, edits, look, view } = world({ title: 'As saved' })
  edits.resume()
  assert.equal(view().state, 'idle')
  kept[KEY] = JSON.stringify({ mine: { title: 'From the other address' }, base: { title: 'As saved' } })
  await look()
  assert.deepEqual([state.server['title'], kept[KEY], view().state], ['From the other address', undefined, 'saved'])
})

test('a second edit of the same record that arrives after the first was saved shows as a clash, with both texts', async () => {
  const { state, kept, edits, hasLate, look, view } = world({ title: 'As saved' })
  edits.edit('requirements', 'REQ-1', { title: 'Mine here' })
  assert.equal(hasLate(kept), false)
  edits.flush('requirements', 'REQ-1')
  await look()
  kept[KEY] = JSON.stringify({ mine: { title: 'Mine there' }, base: { title: 'As saved' } })
  await look()
  assert.deepEqual([view().state, view().mine, view().clashes, state.server['title']], ['clash', { title: 'Mine there' }, ['title'], 'Mine here'])
  assert.equal(hasLate(kept), false)
})

test('an edit that cannot be read is tried once, not at every change, and again when its text changes', async () => {
  const { kept, look, resumed, state } = world({ title: 'As saved' })
  for (const broken of ['not json', '{"mine":{},"base":{}}', '{"mine":5}']) {
    const before = resumed()
    kept[KEY] = broken
    for (let i = 0; i < 5; i++) await look()
    assert.equal(resumed() - before, 1, broken)
  }
  kept[KEY] = JSON.stringify({ mine: { title: 'Readable' }, base: { title: 'As saved' } })
  await look()
  assert.equal(state.server['title'], 'Readable')
})
