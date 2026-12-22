import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keptView } from './listView.ts'

const base = { ordering: 'manual', dir: 'asc' as 'asc' | 'desc', props: { health: true, owner: true }, layout: 'list', collapsed: {} as Record<string, boolean>, mine: false }
const kept = (saved: unknown) => keptView(saved, base, [{ id: 'health' }, { id: 'owner' }, { id: 'labels' }], { ordering: ['manual', 'name'], dir: ['asc', 'desc'], layout: ['list', 'board'] })

test('a saved view this version knows comes back as it was', () => {
  const saved = { ordering: 'name', dir: 'desc', props: { health: false, owner: true, labels: true }, layout: 'board', collapsed: { done: true }, mine: true }
  assert.deepEqual(kept(saved), saved)
})

test('nothing saved, or something that is not a view, gives the default', () => {
  for (const saved of [undefined, null, 'name', 3, []]) assert.equal(kept(saved), base)
})

test('a removed ordering, layout or column falls back, and the rest is kept', () => {
  assert.deepEqual(kept({ ordering: 'budget', dir: 'desc', layout: 'timeline', props: { budget: true, health: false } }), { ...base, dir: 'desc', props: { health: false, owner: true } })
})

test('values of the wrong kind fall back', () => {
  assert.deepEqual(kept({ ordering: null, dir: 1, props: 'all', layout: {}, collapsed: [], mine: 'yes' }), base)
  assert.deepEqual(kept({ props: { health: 'no' }, collapsed: { done: 1, todo: true } }), { ...base, collapsed: { todo: true } })
})
