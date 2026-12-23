import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, SuggestedChange } from '../../../../shared/index.ts'
import { applyChange } from './changes.ts'
import { changesBetween, type SpecText } from './suggestions.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const TEXT: SpecText = {
  title: 'Reminders',
  body: [p('a', 'Clients forget their deadlines every month.'), p('b', 'A reminder goes out by email.'), p('c', 'Nothing else changes.')],
  criteria: [{ id: 'c1', text: 'One reminder is sent.' }, { id: 'c2', text: 'It names the deadline.' }],
}
const between = (body: Block[], more: Partial<{ title: string; criteria: string[] | null }> = {}) => changesBetween(TEXT, { title: TEXT.title, body, criteria: null, ...more }, [])
const applyAll = (value: SpecText, changes: readonly SuggestedChange[]) => changes.reduce((now, change) => applyChange(now, change, changes).value, value)
const texts = (value: SpecText) => value.body.map(block => ('text' in block ? block.text : ''))

test('only the paragraphs that differ become changes, and a rewritten paragraph keeps its id', () => {
  const next = [p('a', 'Clients forget their deadlines every month.'), p('md1', 'A reminder goes out by email three days before.'), p('md2', 'A second one goes out on the day.'), p('c', 'Nothing else changes.')]
  const changes = between(next)
  assert.deepEqual(changes.map(change => [change.part, change.part !== 'title' && !!change.before, change.part !== 'title' && !!change.after]), [['body', true, true], ['body', false, true]])
  assert.deepEqual(applyAll(TEXT, changes).body.map(block => block.id).slice(0, 2), ['a', 'b'])
  assert.deepEqual(texts(applyAll(TEXT, changes)), next.map(block => ('text' in block ? block.text : '')))
})

test('accepting the changes in any order, or only some, never loses or repeats a paragraph', () => {
  const next = [p('m1', 'First.'), p('m2', 'Second.'), p('m3', 'Third.'), p('c', 'Nothing else changes.'), p('m4', 'Last.')]
  const changes = between(next, { title: 'Deadline reminders', criteria: ['It names the deadline.', 'It is sent once.'] })
  const orders = [changes, changes.toReversed(), [...changes.slice(2), ...changes.slice(0, 2)]]
  for (const order of orders) {
    const done = order.reduce((now, change) => applyChange(now, change, changes).value, TEXT)
    assert.deepEqual(texts(done), ['First.', 'Second.', 'Third.', 'Nothing else changes.', 'Last.'])
    assert.equal(done.title, 'Deadline reminders')
    assert.deepEqual(done.criteria.map(item => item.text), ['It names the deadline.', 'It is sent once.'])
    assert.equal(new Set(done.body.map(block => block.id)).size, done.body.length)
  }
  for (const change of changes) {
    const once = applyChange(TEXT, change, changes).value
    assert.deepEqual([applyChange(once, change, changes).fit, applyChange(once, change, changes).value], ['done', once])
  }
})

test('a change to a paragraph the person edited since is stale and touches nothing, while the others still fit', () => {
  const changes = between([p('m1', 'Clients forget their deadlines nearly every month.'), p('m2', 'A reminder goes out by text message.'), p('c', 'Nothing else changes.')])
  const newer: SpecText = { ...TEXT, body: TEXT.body.with(0, p('a', 'Clients forget. We lose them.')) }
  const [first, second] = changes
  assert.ok(first && second)
  assert.deepEqual([applyChange(newer, first, changes).fit, applyChange(newer, first, changes).value], ['stale', newer])
  assert.deepEqual(texts(applyChange(newer, second, changes).value), ['Clients forget. We lose them.', 'A reminder goes out by text message.', 'Nothing else changes.'])
})

test('a paragraph that got a new id with the same text is matched again', () => {
  const [change] = between([p('m1', 'Clients forget their deadlines nearly every month.'), ...TEXT.body.slice(1)])
  assert.ok(change)
  const pasted: SpecText = { ...TEXT, body: [p('c', 'Nothing else changes.'), p('new', 'Clients forget their deadlines every month.')] }
  const { fit, value } = applyChange(pasted, change)
  assert.deepEqual([fit, value.body[1]], ['fits', p('new', 'Clients forget their deadlines nearly every month.')])
  const twice: SpecText = { ...TEXT, body: [p('x', 'Clients forget their deadlines every month.'), p('y', 'Clients forget their deadlines every month.')] }
  assert.equal(applyChange(twice, change).fit, 'stale')
})

test('suggesting the same change again keeps its id, so the person’s place in the list stays', () => {
  const next = [p('m1', 'Clients forget their deadlines nearly every month.'), ...TEXT.body.slice(1)]
  const first = between(next)
  const again = changesBetween(TEXT, { title: TEXT.title, body: next, criteria: ['One reminder is sent.'] }, first)
  assert.equal(again[0]?.id, first[0]?.id)
  assert.equal(again.length, 2)
})
