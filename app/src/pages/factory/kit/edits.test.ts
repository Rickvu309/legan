import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SEND_AFTER_MS, createEdits, type Fields } from './edits.ts'

function world(start: Fields = { title: 'One', criteria: [] }) {
  const state = { server: start as Fields | null, reachable: true, refuses: false, land: null as (() => void) | null, holds: false, onWrite: null as (() => void) | null }
  const kept: Record<string, string> = {}
  const timers: { fn: () => void; ms: number }[] = []
  const sent: Fields[] = []
  const make = () => createEdits({
    server: () => state.server,
    write: (_collection, _id, fields) => {
      sent.push(fields)
      if (!state.refuses) state.server = { ...state.server, ...fields }
      state.onWrite?.()
    },
    settled: () => state.holds ? new Promise<void>(resolve => { state.land = resolve }) : Promise.resolve(),
    reachable: () => state.reachable,
    keep: (key, text) => { if (text) kept[key] = text; else delete kept[key] },
    kept: () => kept,
    problem: fields => String(fields['title'] ?? '').length > 20 ? 'Too long.' : null,
    later: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return () => { timers.splice(timers.indexOf(timer) >>> 0, 1) }
    },
  })
  const tick = async () => {
    for (const timer of timers.splice(0).filter(t => t.ms === SEND_AFTER_MS)) timer.fn()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  const edits = make()
  return { state, kept, sent, tick, edits, make, view: () => edits.view('requirements', 'r'), type: (fields: Fields) => edits.edit('requirements', 'r', fields) }
}

test('typing saves by itself once, with the last words typed', async () => {
  const w = world()
  w.type({ title: 'T' })
  w.type({ title: 'Two' })
  await w.tick()
  assert.deepEqual([w.sent, w.state.server?.['title'], w.view().state, w.view().mine, w.kept], [[{ title: 'Two' }], 'Two', 'saved', {}, {}])
})

test('a refused save keeps the words, says so, and Try again sends them', async () => {
  const w = world()
  w.state.refuses = true
  w.type({ title: 'Two' })
  await w.tick()
  assert.deepEqual([w.view().state, w.view().mine, Object.keys(w.kept).length], ['failed', { title: 'Two' }, 1])
  w.state.refuses = false
  w.edits.flush('requirements', 'r')
  await w.tick()
  assert.deepEqual([w.view().state, w.state.server?.['title']], ['saved', 'Two'])
})

test('offline words wait on this computer, survive a reload, and save later', async () => {
  const w = world()
  w.state.reachable = false
  w.type({ title: 'Two' })
  await w.tick()
  assert.deepEqual([w.view().state, w.sent], ['waiting', []])
  w.state.reachable = true
  const reloaded = w.make()
  reloaded.resume()
  await w.tick()
  assert.deepEqual([w.state.server?.['title'], w.kept], ['Two', {}])
})

test('words typed while a save is on its way are saved after it', async () => {
  const w = world()
  w.state.holds = true
  w.type({ title: 'Two' })
  await w.tick()
  w.type({ title: 'Two more' })
  w.state.holds = false
  w.state.land?.()
  await w.tick()
  await w.tick()
  assert.deepEqual([w.sent, w.state.server?.['title'], w.view().state], [[{ title: 'Two' }, { title: 'Two more' }], 'Two more', 'saved'])
})

test('a change from another tab to the same field is never overwritten without asking', async () => {
  const w = world()
  w.type({ title: 'Mine' })
  w.state.server = { title: 'Theirs', criteria: [] }
  await w.tick()
  assert.deepEqual([w.view().state, w.view().clashes, w.view().mine, w.sent], ['clash', ['title'], { title: 'Mine' }, []])
  w.edits.keepMine('requirements', 'r')
  await w.tick()
  assert.equal(w.state.server?.['title'], 'Mine')
})

test('taking the other change drops mine, and typing in another field does not clash', async () => {
  const w = world()
  w.type({ criteria: [{ id: 'c', text: 'A' }] })
  w.state.server = { title: 'Theirs', criteria: [] }
  await w.tick()
  assert.deepEqual([w.view().state, w.state.server], ['saved', { title: 'Theirs', criteria: [{ id: 'c', text: 'A' }] }])
  w.type({ title: 'Mine' })
  w.state.server = { ...w.state.server, title: 'Again' }
  await w.tick()
  w.edits.takeTheirs('requirements', 'r')
  assert.deepEqual([w.view().state, w.view().mine, w.kept], ['idle', {}, {}])
})

test('words another tab replaces while they are being saved are still here', async () => {
  const w = world()
  w.state.onWrite = () => { w.state.server = { title: 'Theirs', criteria: [] } }
  w.type({ title: 'Mine' })
  await w.tick()
  assert.deepEqual([w.view().state, w.view().mine], ['clash', { title: 'Mine' }])
})

test('text that is too long stays unsent and says why', async () => {
  const w = world()
  w.type({ title: 'x'.repeat(21) })
  await w.tick()
  assert.deepEqual([w.view().state, w.view().problem, w.sent], ['blocked', 'Too long.', []])
  w.type({ title: 'Short' })
  await w.tick()
  assert.equal(w.state.server?.['title'], 'Short')
})

test('a record that is gone keeps the words and says so', async () => {
  const w = world()
  w.type({ title: 'Mine' })
  w.state.server = null
  await w.tick()
  assert.deepEqual([w.view().state, w.view().mine], ['gone', { title: 'Mine' }])
})

test('waiting for the save sends the words at once, and ends when all of them are saved', async () => {
  const w = world()
  assert.equal(await w.edits.saved('requirements', 'r'), 'saved')
  w.state.holds = true
  w.type({ title: 'Two' })
  let ended: string | null = null
  void w.edits.saved('requirements', 'r').then(state => { ended = state })
  assert.deepEqual(w.sent, [{ title: 'Two' }])
  w.type({ title: 'Two more' })
  w.state.holds = false
  w.state.land?.()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(ended, null)
  await w.tick()
  assert.deepEqual([ended, w.state.server?.['title']], ['saved', 'Two more'])
})

test('waiting for a save that can’t happen ends with what stopped it', async () => {
  const w = world()
  w.type({ title: 'Two' })
  w.state.reachable = false
  assert.equal(await w.edits.saved('requirements', 'r'), 'waiting')
  w.state.reachable = true
  w.state.refuses = true
  assert.equal(await w.edits.saved('requirements', 'r'), 'failed')
  w.state.server = { title: 'Theirs', criteria: [] }
  assert.equal(await w.edits.saved('requirements', 'r'), 'clash')
  assert.equal(await w.edits.saved('requirements', 'r'), 'clash')
})

const p = (id: string, text: string) => ({ id, type: 'p', text })
const always = () => true

async function leftBehind(mine: Fields, server: Fields = {}) {
  const w = world({ key: 'REQ-7', title: 'One', criteria: [], ...server })
  w.type(mine)
  w.state.server = null
  await w.tick()
  return w
}

test('the text of a record that is gone is found by the address of that record, also after a reload', async () => {
  const w = await leftBehind({ title: 'Two' })
  assert.deepEqual(w.edits.leftAt('requirements', 'REQ-7', always), { id: 'r', words: 'Two' })
  assert.equal(w.edits.leftAt('requirements', 'REQ-8', always), null)
  assert.equal(w.edits.leftAt('blueprints', 'REQ-7', always), null)
  const reloaded = w.make()
  reloaded.resume()
  assert.deepEqual(reloaded.leftAt('requirements', 'REQ-7', always), { id: 'r', words: 'Two' })
})

test('text stays out of sight while its record may still load, or without a connection', async () => {
  const w = await leftBehind({ title: 'Two' })
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', () => false), null)
  w.state.reachable = false
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', always), null)
})

test('only the words typed here show, not the lines that were there before', async () => {
  const before = { title: 'Theirs', body: [p('1', 'Their first line'), p('2', 'Their second line')], criteria: [{ id: 'c1', text: 'Their criterion' }] }
  const w = await leftBehind({ title: 'Theirs, renamed', body: [...before.body, p('3', 'My line')], criteria: [...before.criteria, { id: 'c2', text: 'My criterion' }] }, before)
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', always)?.words, 'Theirs, renamed\nMy line\nMy criterion')
  const chosen = await leftBehind({ labels: ['l-1'], status: 'approved' })
  assert.equal(chosen.edits.leftAt('requirements', 'REQ-7', always), null)
})

test('words in a field that was empty show, and a field first changed after the record was gone does not', async () => {
  const w = await leftBehind({ body: [p('1', 'All mine')] })
  w.state.server = null
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', always)?.words, 'All mine')
  w.type({ outOfScope: 'Whose line?' })
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', always), null)
})

test('a text that was kept without the address of its record is not shown there', () => {
  const w = world(null as unknown as Fields)
  w.kept['factory:edit:requirements:r'] = JSON.stringify({ mine: { title: 'Two' }, base: { title: 'One' } })
  w.edits.resume()
  assert.equal(w.edits.leftAt('requirements', 'REQ-7', always), null)
  assert.equal(Object.keys(w.kept).length, 1)
})

test('deleting the text of a record that is gone leaves nothing behind, and Undo brings it back', async () => {
  const w = await leftBehind({ title: 'Two' })
  const before = { ...w.kept }
  const undo = w.edits.drop('requirements', 'r')
  assert.deepEqual([w.kept, w.edits.leftAt('requirements', 'REQ-7', always), w.edits.unsaved().size], [{}, null, 0])
  undo()
  await w.tick()
  assert.deepEqual([w.kept, w.edits.leftAt('requirements', 'REQ-7', always)?.words, w.sent], [before, 'Two', []])
})
