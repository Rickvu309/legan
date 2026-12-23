import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Block, FactorySuggestion, SuggestedChange } from '../../../../../shared/index.ts'
import { openChanges, withChanges, withCriteria } from './rows.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const VALUE = { title: 'Reminders', body: [p('a', 'One.'), p('b', 'Two.'), p('c', 'Three.')], criteria: [{ id: 'k1', text: 'Sent once.' }] }
const open = { state: 'open', decidedAt: null } as const
const CHANGES: SuggestedChange[] = [
  { ...open, id: 'crit', part: 'criteria', before: null, after: { id: 'k2', text: 'Sent early.' }, follows: 'k1' },
  { ...open, id: 'gone', part: 'body', before: p('c', 'Three.'), after: null, follows: null },
  { ...open, id: 'new2', part: 'body', before: null, after: p('y', 'Newer.'), follows: 'x' },
  { ...open, id: 'new1', part: 'body', before: null, after: p('x', 'New.'), follows: 'a' },
  { ...open, id: 'edit', part: 'body', before: p('b', 'Two.'), after: p('b', 'Two and a half.'), follows: null },
  { ...open, id: 'name', part: 'title', before: 'Reminders', after: 'Deadline reminders' },
]
const suggestion = (changes: SuggestedChange[] = CHANGES): FactorySuggestion => ({ id: 'sug_1', project: 'p', session: 's', run: 'r', kind: 'requirement', of: 'r1', why: 'x', state: 'open', changes, record: null, made: null, at: '', updatedAt: '', decidedAt: null })

test('the app decides if a change still fits exactly as the server does', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8')
  assert.equal(read('changes.ts').replace('../mark.ts', './mark.ts'), read('../../../../../server/src/modules/factory/changes.ts'))
})

test('changes come in the order of the document, so 2 of 6 is the second one a person meets', () => {
  assert.deepEqual(openChanges(VALUE, [suggestion()]).map(item => item.change.id), ['name', 'new1', 'new2', 'edit', 'gone', 'crit'])
})

test('the rows show added, changed and removed paragraphs in place, and the text itself stays as it is', () => {
  const changes = openChanges(VALUE, [suggestion()])
  assert.deepEqual(withChanges(VALUE, changes).map(row => [row.state, 'change' in row ? row.change : row.item.id]), [['same', 'a'], ['added', 'new1'], ['added', 'new2'], ['changed', 'edit'], ['removed', 'gone']])
  assert.deepEqual(withCriteria(VALUE, changes).map(row => row.state), ['same', 'added'])
  assert.equal(VALUE.body.length, 3)
})

test('a change to a paragraph edited since stays in the list as stale and out of the rows', () => {
  const edited = { ...VALUE, body: VALUE.body.with(1, p('b', 'Two, by hand.')) }
  const changes = openChanges(edited, [suggestion()])
  assert.deepEqual(changes.filter(item => item.fit === 'stale').map(item => item.change.id), ['edit'])
  assert.deepEqual(withChanges(edited, changes).map(row => row.state), ['same', 'added', 'added', 'same', 'removed'])
})
