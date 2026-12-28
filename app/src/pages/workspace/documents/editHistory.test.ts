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

test('an indentation command stays separate from typing on both sides', () => {
  const history = createEditHistory<B>(() => 0)
  const start = [p('a', 'x', 'code')]
  const first = typed(history, start, 'xy')
  const indented = [p('a', '  xy', 'code')]
  history.note(first, indented, true)
  const last = typed(history, indented, '  xyz')
  assert.equal(history.undo(last)!.blocks, indented)
  assert.equal(history.undo(indented)!.blocks, first)
  assert.equal(history.undo(first)!.blocks, start)
  assert.equal(history.redo(start)!.blocks, first)
  assert.equal(history.redo(first)!.blocks, indented)
})

test('typing in one cell of a table is one step, and the next cell starts another', () => {
  const history = createEditHistory<{ id: string; type: string; rows: string[][] }>(() => 0)
  const table = (...rows: string[][]) => [{ id: 't', type: 'table', rows }]
  const steps = [table(['Rent', '']), table(['Rent', '1']), table(['Rent', '18']), table(['Rents', '18']), table(['Rents', '18'], ['', ''])]
  steps.slice(1).forEach((next, i) => history.note(steps[i]!, next))
  assert.equal(history.undo(steps[4]!)!.blocks, steps[3])
  assert.equal(history.undo(steps[3]!)!.blocks, steps[2])
  assert.equal(history.undo(steps[2]!)!.blocks, steps[0])
  assert.equal(history.canUndo, false)
})
