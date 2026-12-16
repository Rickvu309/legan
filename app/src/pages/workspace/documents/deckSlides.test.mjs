// A deck document round-trips through versions: save, edit, change a layout, restore.
// Run from app/: node --test src/pages/workspace/documents/deckSlides.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deckTemplates } from './deckTemplates.js'
import { changeLayout, isDirty, newDeckDoc, restoredTo, slidesKey, withVersion } from './deckSlides.js'

let n = 0
const newId = () => 'slide-' + ++n
const at = minute => `2026-12-16T09:${String(minute).padStart(2, '0')}:00`
const apply = (deck, changes) => ({ ...deck, ...changes })
const storyline = () => deckTemplates().find(t => t.id === 'storyline')

test('a new deck is a document of kind deck with its template slides saved as version 1', () => {
  const deck = newDeckDoc({ id: 'deck-1', template: storyline(), me: 'mv', at: at(0), place: { project: 'q1-launch', team: 'mkt' }, newId })
  assert.equal(deck.kind, 'deck')
  assert.equal(deck.project, 'q1-launch')
  assert.equal(deck.slides.length, storyline().slides.length)
  assert.deepEqual(deck.versions.map(v => v.n), [1])
  assert.equal(isDirty(deck), false)
  assert.ok(deck.slides.every(s => s.id && 'notes' in s && 'source' in s), 'every slide has the base fields')
})

test('a deck document round-trips through versions', () => {
  let deck = newDeckDoc({ id: 'deck-2', template: storyline(), title: 'Thâm nhập thị trường', me: 'mv', at: at(0), newId })
  const v1 = deck.slides
  assert.equal(v1[0].title, 'Thâm nhập thị trường')

  // Edit a slide and add one, then save version 2.
  deck = apply(deck, { slides: [...deck.slides.map((s, i) => i === 1 ? { ...s, title: 'Mua lại nhanh hơn tự xây' } : s), { ...v1[1], id: newId(), title: 'Slide mới' }] })
  assert.equal(isDirty(deck), true)
  deck = apply(deck, withVersion(deck, { note: 'Sharpened the answer', by: 'mv', at: at(5) }))
  assert.equal(isDirty(deck), false)
  const v2 = deck.slides

  // Change a layout and save version 3. The title, notes and source survive the switch.
  const before = deck.slides[1]
  deck = apply(deck, { slides: deck.slides.map((s, i) => i === 1 ? changeLayout(s, 'twoColumn') : s) })
  assert.equal(deck.slides[1].layout, 'twoColumn')
  assert.equal(deck.slides[1].title, before.title)
  assert.equal(deck.slides[1].source, before.source)
  assert.equal(deck.slides[1].columns.length, 2)
  deck = apply(deck, withVersion(deck, { note: 'Two columns', by: 'mv', at: at(9) }))

  // Restore version 1: its slides come back and the restore is saved as version 4.
  deck = apply(deck, restoredTo(deck, 1, { by: 'mv', at: at(12) }))
  assert.equal(slidesKey(deck.slides), slidesKey(v1))
  assert.deepEqual(deck.versions.map(v => v.n), [4, 3, 2, 1])
  assert.equal(deck.versions[0].note, 'Restored version 1')
  assert.equal(isDirty(deck), false)

  // Version 2 is still there to restore, and the whole record survives JSON.
  deck = apply(deck, restoredTo(deck, 2, { by: 'mv', at: at(15) }))
  assert.equal(slidesKey(deck.slides), slidesKey(v2))
  const copy = JSON.parse(JSON.stringify(deck))
  assert.deepEqual(copy, deck)
  assert.equal(restoredTo(deck, 99, { by: 'mv', at: at(20) }), null)
})
