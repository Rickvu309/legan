import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PaintedDeck, SlideEdit } from '../../../../../shared/index.ts'
import { ApiError, createApi } from '../../../lib/remote/index.ts'
import { createSlideEdits, NOT_A_NUMBER, saidOr, type OpenEdit, type SendEdit } from './slideEdits.ts'

const deckOf = (text: string, rev = 1, values: (number | null)[] = [1, 2]): PaintedDeck => ({
  rev, width: 1920, height: 1080,
  slides: [{ id: 's1', title: '', notes: '', html: '', texts: [{ node: 'a', text }, { node: 'b', text: 'Second' }], charts: [{ node: 'c', kind: 'column', categories: ['Q1', 'Q2'], series: [{ name: 'Sales', values }] }] }],
})

const textEdit = (was: string, text = was, node = 'a'): SlideEdit => ({ kind: 'text', node, was, text })

function setUp(send: SendEdit) {
  const log: string[] = []
  const stuck: { entry: OpenEdit; left: boolean }[] = []
  const undoable: SlideEdit[] = []
  const final: SlideEdit[] = []
  const calls: { edit: SlideEdit; id: string; leaving: boolean }[] = []
  let n = 0
  const edits = createSlideEdits({
    newId: () => `req-${++n}`,
    send: (edit, id, leaving) => { calls.push({ edit, id, leaving }); return send(edit, id, leaving) },
    show: deck => log.push('show ' + deck.rev),
    saved: (edit, _deck, canUndo) => { log.push('saved'); (canUndo ? undoable : final).push(edit) },
    stuck: (entry, left) => stuck.push({ entry, left }),
  })
  return { edits, calls, log, stuck, undoable, final }
}

test('a save shows the returned deck before the box closes and undo swaps the two texts', async () => {
  const { edits, calls, log, undoable } = setUp(async edit => ({ status: 'saved', deck: deckOf(edit.kind === 'text' ? edit.text : '', 2) }))
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'New'))
  const seen: number[] = []
  edits.subscribe(() => { seen.push(log.length) })
  await edits.save('a')
  assert.deepEqual(log, ['show 2', 'saved'])
  assert.equal(seen.at(-1), 1)
  assert.equal(edits.entries().length, 0)
  assert.equal(await edits.undo(undoable[0]!, 'undo-1'), 'saved')
  assert.deepEqual(calls.map(c => c.edit), [textEdit('Old', 'New'), textEdit('New', 'Old')])
})

test('text that did not change closes without a call', async () => {
  const { edits, calls } = setUp(async () => { throw new Error('no call expected') })
  edits.open('s1', textEdit('Old'))
  await edits.save('a')
  assert.equal(calls.length, 0)
  assert.equal(edits.entries().length, 0)
})

test('a text changed meanwhile keeps what the person typed and saves it over the new text only when asked', async () => {
  let answers = 0
  const { edits, calls } = setUp(async () => (answers++ ? { status: 'saved', deck: deckOf('Mine', 6) } : { status: 'changed', deck: deckOf('Theirs', 5) }))
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'Mine'))
  await edits.save('a')
  assert.deepEqual(edits.entries().map(e => [e.status, e.edit]), [['changed', textEdit('Theirs', 'Mine')]])
  edits.flush()
  assert.equal(calls.length, 1)
  await edits.save('a')
  assert.deepEqual(calls[1]!.edit, textEdit('Theirs', 'Mine'))
  assert.equal(edits.entries().length, 0)
})

test('a refused save keeps the text and the reason, and the same text is sent again under the same request', async () => {
  const error = Object.assign(new Error('That text is too long for a slide.'), { code: 'too_long' })
  const { edits, calls } = setUp(async () => { throw error })
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'Long'))
  await edits.save('a')
  assert.deepEqual(edits.entries().map(e => [e.status, e.reason, e.edit]), [['failed', 'That text is too long for a slide.', textEdit('Old', 'Long')]])
  await edits.save('a')
  edits.write('a', textEdit('Old', 'Longer'))
  await edits.save('a')
  assert.deepEqual(calls.map(c => c.id), ['req-1', 'req-1', 'req-2'])
})

test('a save refused without a sentence of the server says what was not saved', async () => {
  for (const code of ['http_400', 'http_500', 'invalid_request']) {
    const { edits } = setUp(async () => { throw new ApiError({ code, message: 'That didn’t work.', status: 400 }) })
    edits.open('s1', textEdit('Old'))
    edits.write('a', textEdit('Old', 'New'))
    await edits.save('a')
    assert.deepEqual(edits.entries().map(e => [e.reason, e.edit]), [['Couldn’t save this text. Try again in a moment.', textEdit('Old', 'New')]])
  }
})

test('a save or an undo that the server refuses with a code and no sentence says what failed', async () => {
  const { request } = createApi({ fetch: async () => Response.json({ error: { code: 'unavailable' } }, { status: 503 }) })
  const { edits } = setUp(async () => request('POST', '/slides'))
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'New'))
  await edits.save('a')
  assert.deepEqual(edits.entries().map(e => [e.reason, e.edit]), [['Couldn’t save this text. Try again in a moment.', textEdit('Old', 'New')]])
  const error = await edits.undo(textEdit('New', 'Old'), 'undo-1').catch((refused: unknown) => refused)
  assert.equal(saidOr(error, 'Couldn’t undo.'), 'Couldn’t undo.')
  assert.equal(saidOr(new ApiError({ code: 'busy', message: 'Another save is running.', status: 409 }), 'Couldn’t undo.'), 'Another save is running.')
})

test('saves go one after another, and leaving sends open ones at once and reports what could not be kept', async () => {
  let free = () => {}
  const first = new Promise<void>(done => { free = done })
  const { edits, calls, stuck } = setUp(async edit => {
    if (edit.node === 'a') { await first; return { status: 'saved', deck: deckOf('New', 2) } }
    throw new Error('Offline')
  })
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'New'))
  const one = edits.save('a')
  await Promise.resolve()
  edits.open('s1', textEdit('Second', 'Second', 'b'))
  edits.write('b', textEdit('Second', 'Other', 'b'))
  void edits.save('b')
  await Promise.resolve()
  assert.equal(calls.length, 1)
  edits.open('s1', { kind: 'chart', node: 'c', categories: ['Q1', 'Q2'], was: [], series: [] })
  edits.write('c', null)
  edits.leave()
  assert.deepEqual(stuck.map(s => [s.entry.edit.node, s.entry.reason, s.left]), [['c', NOT_A_NUMBER, true]])
  free()
  await one
  await edits.settled()
  await new Promise(done => setTimeout(done))
  assert.deepEqual(stuck.map(s => [s.entry.edit.node, s.left]), [['c', true], ['b', true]])
})

test('an open text is sent at once when the page is left', () => {
  const { edits, calls } = setUp(async () => ({ status: 'saved', deck: deckOf('New', 2) }))
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'New'))
  edits.leave()
  assert.deepEqual(calls.map(c => [c.edit, c.leaving]), [[textEdit('Old', 'New'), true]])
})

test('Undo is offered only when the deck still holds what was sent, so it never wipes a newer change', async () => {
  const { edits, undoable, final } = setUp(async () => ({ status: 'saved', deck: deckOf('Someone else’s newer words', 7) }))
  edits.open('s1', textEdit('Old'))
  edits.write('a', textEdit('Old', 'Mine'))
  await edits.save('a')
  assert.deepEqual([undoable, final.map(e => e.kind === 'text' && e.text)], [[], ['Mine']])
})

test('numbers typed for a chart whose categories changed meanwhile are never moved onto the new categories', async () => {
  const typed: SlideEdit = { kind: 'chart', node: 'c', categories: ['Q1', 'Q2'], was: [{ name: 'Sales', values: [1, 2] }], series: [{ name: 'Sales', values: [1, 9] }] }
  const next = deckOf('Old', 5)
  next.slides[0]!.charts![0]!.categories = ['Q2', 'Q1']
  const { edits, calls } = setUp(async () => ({ status: 'changed', deck: next }))
  edits.open('s1', typed)
  await edits.save('c')
  assert.deepEqual(edits.entries().map(e => [e.status, e.edit]), [['changed', typed]])
  await edits.save('c')
  assert.deepEqual(calls.map(c => c.edit), [typed, typed])
})

test('an edit counts as unsaved until the server has it, and an opened or restored text does not', async () => {
  let answer = () => {}
  const { edits } = setUp(edit => new Promise((saved, failed) => {
    answer = () => (edits.entries().length && edit.kind === 'text' && edit.text === 'Fails' ? failed(new Error('Down')) : saved({ status: 'saved', deck: deckOf('Kept', 2) }))
  }))
  const settle = async (saving: Promise<void>) => { await Promise.resolve(); answer(); await saving }
  assert.equal(edits.unsaved(), false)
  edits.open('s1', textEdit('Old'))
  assert.equal(edits.unsaved(), false)
  edits.write('a', textEdit('Old', 'Fails'))
  assert.equal(edits.unsaved(), true)
  const failing = edits.save('a')
  assert.equal(edits.unsaved(), true)
  await settle(failing)
  assert.deepEqual([edits.entries()[0]?.status, edits.unsaved()], ['failed', true])
  edits.write('a', textEdit('Old', 'Old'))
  assert.equal(edits.unsaved(), false)
  edits.write('a', null)
  assert.equal(edits.unsaved(), true)
  edits.write('a', textEdit('Old', 'Kept'))
  await settle(edits.save('a'))
  assert.deepEqual([edits.entries().length, edits.unsaved()], [0, false])
})
