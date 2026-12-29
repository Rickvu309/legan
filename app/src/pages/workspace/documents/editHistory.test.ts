import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TYPING_PAUSE_MS, createEditHistory, historyAction } from './editHistory.ts'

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

test('an input that changes nothing leaves no step and keeps the redo', () => {
  const history = createEditHistory<B>(() => 0)
  const start = [p('a', ''), p('b', 'below')]
  const first = typed(history, start, 'x')
  const back = history.undo(first)!.blocks
  history.note(back, back.map(block => ({ ...block })))
  assert.deepEqual([history.canUndo, history.canRedo], [false, true])
  assert.equal(history.redo(back)!.blocks, first)
})

test('a composition that ends where it began leaves no step and keeps the redo, however long it takes', () => {
  let time = 0
  const history = createEditHistory<B>(() => time)
  const compose = (from: B[], composition: number, ...texts: string[]) => texts.reduce((now, text) => {
    const next = [{ ...now[0]!, text }]
    history.note(now, next, false, composition)
    time += TYPING_PAUSE_MS
    return next
  }, from)
  const start = [p('a', '')]
  const first = typed(history, start, 'x')
  time += TYPING_PAUSE_MS
  const second = typed(history, first, 'xy')
  const back = history.undo(second)!.blocks
  const left = compose(back, 1, 'xn', 'xni', 'x')
  assert.equal(history.redo(left)!.blocks, second)
  assert.equal(history.undo(second)!.blocks[0]!.text, 'x')
  assert.equal(history.undo(left)!.blocks, start)
})

test('one composition is one step, and the next one after a pause is another', () => {
  let time = 0
  const history = createEditHistory<B>(() => time)
  const start = [p('a', '')]
  let now = start
  const steps: B[][] = []
  for (const [composition, texts] of [[1, ['n', 'ni', '你']], [2, ['你h', '你好']]] as const) {
    for (const text of texts) {
      const next = [{ ...now[0]!, text }]
      history.note(now, next, false, composition)
      time += TYPING_PAUSE_MS
      now = next
    }
    steps.push(now)
  }
  assert.equal(history.undo(steps[1]!)!.blocks, steps[0])
  assert.equal(history.undo(steps[0]!)!.blocks, start)
  assert.equal(history.canUndo, false)
})

test('a key in a line reads the text from before the typing only once, at the start', () => {
  let reads = 0
  const history = createEditHistory<B>(() => 0)
  const start: B[] = [{ id: 'a', type: 'p', get text() { reads++; return 'x' } }]
  const first = typed(history, start, 'xy')
  reads = 0
  typed(history, first, 'xyz', 'xyzz')
  assert.equal(reads, 0)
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

test('Undo gives a numbered list back with the number it started at, or without one', () => {
  const history = createEditHistory<B & { start?: number }>(() => 0)
  const old = [p('a', 'Water the plants', 'ol')]
  const counted = [{ ...old[0]!, start: 2 }]
  const text = [p('a', 'Water the plants')]
  history.note(old, counted)
  history.note(counted, text)
  assert.equal(JSON.stringify(history.undo(text)!.blocks), '[{"id":"a","type":"ol","text":"Water the plants","start":2}]')
  assert.equal(JSON.stringify(history.undo(counted)!.blocks), '[{"id":"a","type":"ol","text":"Water the plants"}]')
})

const undoKey = { key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, keyCode: 90, isComposing: false, defaultPrevented: false }
const undoInput = { inputType: 'historyUndo', isComposing: false, defaultPrevented: false }
const redoInput = { ...undoInput, inputType: 'historyRedo' }

test('the Edit menu and keyboard shortcuts take the same undo and redo steps', () => {
  assert.equal(historyAction(undoInput, true), 'undo')
  assert.equal(historyAction(undoKey, true), 'undo')
  assert.equal(historyAction(redoInput, true), 'redo')
  assert.equal(historyAction({ ...undoKey, key: 'Z', metaKey: true, ctrlKey: false, shiftKey: true }, true), 'redo')
  assert.equal(historyAction({ ...undoKey, key: 'y' }, true), 'redo')
  assert.equal(historyAction({ ...undoKey, altKey: true }, true), null)
  assert.equal(historyAction({ ...undoInput, inputType: 'insertText' }, true), null)
})

test('a menu event for a shortcut already handled cancels only the browser step', () => {
  assert.equal(historyAction(undoInput, true, false, 'undo'), 'cancel')
  assert.equal(historyAction(redoInput, true, false, 'redo'), 'cancel')
  assert.equal(historyAction(redoInput, true, false, 'undo'), 'redo')
  assert.equal(historyAction(undoKey, true, false, 'undo'), 'undo')
})

test('other fields keep their own undo and redo', () => {
  for (const event of [undoInput, redoInput, undoKey]) {
    assert.equal(historyAction(event, false), null)
    assert.equal(historyAction(event, false, true), null)
    assert.equal(historyAction({ ...event, defaultPrevented: true }, true), null)
  }
})

test('undo and redo from the menu stop while a word is being composed', () => {
  for (const event of [undoInput, redoInput]) {
    assert.equal(historyAction(event, true, true), 'cancel')
    assert.equal(historyAction({ ...event, isComposing: true }, true), 'cancel')
  }
  assert.equal(historyAction({ ...undoInput, inputType: 'insertCompositionText' }, true, true), null)
})

test('shortcuts follow the current key when a composition ends without a signal', () => {
  assert.equal(historyAction(undoKey, true, true), 'undo')
  assert.equal(historyAction({ ...undoKey, isComposing: true }, true), null)
  assert.equal(historyAction({ ...undoKey, keyCode: 229 }, true), null)
})

for (const field of ['table cell', 'paragraph']) {
  test(`a paste in a ${field} stays separate from typing on both sides`, () => {
    const value = (text: string) => field === 'table cell' ? [{ id: 't', rows: [['Rent', text]] }] : [p('a', text)]
    const history = createEditHistory<ReturnType<typeof value>[number]>(() => 0)
    const start = value(''), first = value('1'), typed = value('12'), pasted = value('123'), next = value('1234'), end = value('12345')
    history.note(start, first)
    history.note(first, typed)
    history.paste(() => history.note(typed, pasted))
    history.note(pasted, next)
    history.note(next, end)
    assert.equal(history.undo(end)!.blocks, pasted)
    assert.equal(history.undo(pasted)!.blocks, typed)
    assert.equal(history.undo(typed)!.blocks, start)
    assert.equal(history.canUndo, false)
    assert.equal(history.redo(start)!.blocks, typed)
    assert.equal(history.redo(typed)!.blocks, pasted)
    assert.equal(history.redo(pasted)!.blocks, end)
  })
}

test('a paste that completes a list marker and converts the line is one step', () => {
  const history = createEditHistory<B>(() => 0)
  const start = [p('a', '-')], marker = [p('a', '- ')], list = [p('a', '', 'li')]
  history.paste(() => {
    history.note(start, marker)
    history.note(marker, list, true)
  })
  assert.equal(history.undo(list)!.blocks, start)
  assert.equal(history.canUndo, false)
  assert.equal(history.redo(start)!.blocks, list)
})
