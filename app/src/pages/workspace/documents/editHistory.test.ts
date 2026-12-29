import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TYPING_PAUSE_MS, createEditHistory } from './editHistory.ts'

type B = { id: string; type: string; text: string }
const p = (id: string, text: string, type = 'p'): B => ({ id, type, text })

function typed(history: ReturnType<typeof createEditHistory<B>>, from: B[], ...texts: string[]): B[] {
  let now = from
  for (const text of texts) {
    const next = now.map((b, i) => (i ? b : { ...b, text }))
    history.note(now, next)
    now = next
  }
  return now
}

test('typing in one go is one step, and a pause starts another', () => {
  let time = 0
  const history = createEditHistory<B>(() => time)
  const start = [p('a', ''), p('b', 'below')]
  const first = typed(history, start, 'h', 'he', 'hey')
  time += TYPING_PAUSE_MS
  const second = typed(history, first, 'hey you')
  const back = history.undo(second)!
  assert.deepEqual([back.blocks[0]!.text, back.id], ['hey', 'a'])
  assert.equal(history.undo(back.blocks)!.blocks, start)
  assert.deepEqual([history.canUndo, history.canRedo], [false, true])
})

test('a change of kind is its own step, and typing after an undo forgets the redo', () => {
  const history = createEditHistory<B>(() => 0)
  const start = [p('a', '')]
  const typedOnce = typed(history, start, 'x')
  const heading = [p('a', 'x', 'h')]
  history.note(typedOnce, heading)
  const back = history.undo(heading)!.blocks
  assert.equal(back, typedOnce)
  assert.equal(history.redo(back)!.blocks, heading)
  history.undo(heading)
  const again = typed(history, typedOnce, 'xy')
  assert.equal(history.canRedo, false)
  assert.equal(history.undo(again)!.blocks, typedOnce)
})

test('a number typed in a chart is one step, and another cell or a pause starts the next', () => {
  let time = 0
  type Chart = { id: string; chartKind: string; rows: string[][] }
  const history = createEditHistory<Chart>(() => time)
  const chart = (...cells: string[]): Chart[] => [{ id: 'c', chartKind: 'column', rows: [['', 'Plan', 'Real'], ['Q1', ...cells]] }]
  const steps = [chart('7', ''), chart('', ''), chart('1', ''), chart('12', ''), chart('12', '5')]
  steps.slice(1).forEach((after, i) => history.note(steps[i]!, after))
  time += TYPING_PAUSE_MS
  const last = chart('12', '56')
  history.note(steps[4]!, last)
  const undone = [last]
  while (history.canUndo) undone.push(history.undo(undone.at(-1)!)!.blocks)
  assert.deepEqual(undone.map(([block]) => block!.rows[1]!.slice(1)), [['12', '56'], ['12', '5'], ['12', ''], ['7', '']])
})

test('typing in an ordinary table keeps a step for each change', () => {
  const history = createEditHistory<{ id: string; rows: string[][] }>(() => 0)
  const [a, b, c] = ['', 'x', 'xy'].map(cell => [{ id: 't', rows: [[cell]] }])
  history.note(a!, b!)
  history.note(b!, c!)
  assert.equal(history.undo(c!)!.blocks, b)
  assert.equal(history.undo(b!)!.blocks, a)
})
