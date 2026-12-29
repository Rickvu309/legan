import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block } from '../../../../../shared/index.ts'
import { filePages, linkedIn, namesFor } from './documentPages.ts'

const body: Block[] = [
  { id: 'a', type: 'p', text: 'Read the plan first.' },
  { id: 'b', type: 'doc', ref: 'plan' },
  { id: 'c', type: 'issue', ref: 'LEG-1' },
  { id: 'd', type: 'doc', ref: 'gone' },
]
const doc = { title: 'Kiosk notes', body, fields: undefined, guidelines: undefined, project: 'kiosk' }
const state = {
  workspace: { name: 'Legan' },
  issues: [{ id: 'LEG-1', title: 'Order the cups' }, { id: 'LEG-2', title: 'Paint the wall' }],
  documents: [{ id: 'plan', title: 'Kiosk plan', touched: 1 }, { id: 'other', title: 'Other plan', touched: 1 }],
  projects: [{ id: 'kiosk', name: 'Riverside kiosk' }, { id: 'office', name: 'Office' }],
}
const linked = linkedIn(body)
const names = (now: typeof state) => namesFor(linked, doc.project, now)
const words = (now: Parameters<typeof filePages>[1]) => filePages(doc, now, null).blocks.map(b => b.text)
const printed = (now: typeof state) => words(JSON.parse(names(now)) as typeof state)

test('the names a document prints stay the same when another document is saved', () => {
  const before = names(state)
  assert.equal(names({ ...state, documents: state.documents.map(d => ({ ...d, touched: 2 })) }), before)
  assert.equal(names({ ...state, documents: state.documents.map(d => (d.id === 'other' ? { ...d, title: 'Another name' } : d)) }), before)
  assert.equal(names({ ...state, issues: state.issues.map(i => (i.id === 'LEG-2' ? { ...i, title: 'Another name' } : i)) }), before)
  assert.equal(names({ ...state, projects: state.projects.map(p => (p.id === 'office' ? { ...p, name: 'Another name' } : p)) }), before)
})

test('a new title of a linked document or issue, or of the project, reaches the printed page', () => {
  assert.deepEqual(printed(state), words(state))
  assert.deepEqual(['Kiosk plan', 'LEG-1 Order the cups', 'Linked document', 'Riverside kiosk'].filter(text => !printed(state).includes(text)), [])
  const cases: [string, typeof state][] = [
    ['Winter plan', { ...state, documents: state.documents.map(d => (d.id === 'plan' ? { ...d, title: 'Winter plan' } : d)) }],
    ['LEG-1 Order the lids', { ...state, issues: state.issues.map(i => (i.id === 'LEG-1' ? { ...i, title: 'Order the lids' } : i)) }],
    ['Harbour kiosk', { ...state, projects: state.projects.map(p => (p.id === 'kiosk' ? { ...p, name: 'Harbour kiosk' } : p)) }],
    ['Found again', { ...state, documents: [...state.documents, { id: 'gone', title: 'Found again', touched: 1 }] }],
  ]
  for (const [text, now] of cases) {
    assert.notEqual(names(now), names(state), text)
    assert.ok(printed(now).includes(text), text)
    assert.deepEqual(printed(now), words(now), text)
  }
})

test('the links of a body are collected in one pass, and a body without links leaves the lists unread', () => {
  let read = 0
  const blocks = Array.from({ length: 1500 }, (_, i): Block => new Proxy<Block>({ id: 'p' + i, type: 'p', text: 'Line ' + i }, { get: (block, key) => { if (key === 'type') read += 1; return Reflect.get(block, key) as unknown } }))
  let passes = 0
  const counted = new Proxy(blocks, { get: (list, key) => { if (key === '0') passes += 1; return Reflect.get(list, key) as unknown } })
  const none = linkedIn(counted)
  assert.equal(passes, 1)
  assert.ok(read <= 3 * blocks.length, `${read} reads of a block's type`)
  const unread = new Proxy<{ id: string; title: string }[]>([], { get: () => assert.fail('a list was read') })
  assert.doesNotThrow(() => namesFor(none, undefined, { ...state, issues: unread, documents: unread }))
})
