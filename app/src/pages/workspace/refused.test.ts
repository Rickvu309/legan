import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refusedNotice, refusedTogether, type RefusedChange, type RefusedInfo } from './refused.ts'

const no = (change: RefusedChange, info: RefusedInfo = {}) => ({ change, info })
const put = (collection: string, id: string, data: unknown): RefusedChange => ({ op: 'put', collection, id, data })
const LABEL = put('labels', 'tax', { id: 'tax', name: 'Tax', color: '#43987C' })
const said = (...changes: ReturnType<typeof no>[]) => {
  const rows = refusedTogether(changes)
  return refusedNotice(rows.length, rows[0])
}

test('every refused kind says a sentence', () => {
  for (const collection of ['labels', 'templates', 'documentTemplates', 'storeValues', 'documents', 'initiatives', 'updates', 'agentSessions', 'workOrders', 'aKindOfTomorrow']) {
    assert.equal(said(no({ op: 'delete', collection, id: 'a' })), 'Your change wasn’t saved.')
    assert.equal(said(no(put(collection, 'a', { id: 'a', starred: true }))), 'Your change wasn’t saved.')
  }
})

test('typed words come back and are named in the message', () => {
  const [update] = refusedTogether([no(put('updates', 'u1', { id: 'u1', lines: ['Sent the draft', 'Call on Friday'], summary: 'Sent the draft' }))])
  assert.equal(update?.text, 'Sent the draft\n\nCall on Friday')
  assert.equal(said(no(LABEL)), 'Your change wasn’t saved. Your text is kept so you can copy it.')
  assert.equal(refusedTogether([no({ op: 'patch', collection: 'projects', id: 'p', data: { comments: [{ id: 'c2', text: 'Mine' }, { id: 'c1', text: 'Theirs' }] } })])[0]?.text, 'Mine')
  assert.equal(refusedTogether([no(put('storeValues', 'workspace', { value: { name: 'Tran', description: 'Two offices' } }))])[0]?.text, 'Tran\n\nTwo offices')
})

test('the server’s own sentence stands before the general one', () => {
  assert.equal(said(no(LABEL, { message: 'A label with this name already exists.' })), 'A label with this name already exists.')
  assert.equal(refusedTogether([no(LABEL, { message: 'A label with this name already exists.' })])[0]?.text, 'Tax')
})

test('one action is one message, and what goes along with it is not counted', () => {
  const along = [no(put('storeOrder', 'labels', { ids: ['tax'] })), no(put('labelMeta', 'tax', { value: { description: 'About tax' } })), no(put('auditLog', 'au1', { event: 'Changed status' })), no(put('activity', 'A-1', { id: 'act1', kind: 'event', text: 'added the label Tax' }))]
  assert.deepEqual(refusedTogether([...along, no(LABEL)]).map(row => row.id), ['labels:tax'])
  for (const one of along.filter(({ change }) => change.collection !== 'auditLog')) assert.equal(refusedTogether([one]).length, 1)
  assert.equal(refusedTogether([no(LABEL), no({ op: 'patch', collection: 'labels', id: 'tax', data: { name: 'Taxes' } })])[0]?.text, 'Tax\n\nTaxes')
  assert.equal(said(no(LABEL), no({ op: 'patch', collection: 'issues', id: 'A-1', data: { labels: ['tax'] } })), '<n> changes weren’t saved.')
})

test('a refused audit log line shows no message of its own, and a change refused with it still shows its message', () => {
  const line = no(put('auditLog', 'au1', { event: 'Changed status' }), { message: 'Nobody writes here.' })
  assert.deepEqual(refusedTogether([line]), [])
  const [only, ...others] = refusedTogether([line, no(LABEL, { message: 'A label with this name already exists.' })])
  assert.deepEqual([only?.id, only?.message, others.length], ['labels:tax', 'A label with this name already exists.', 0])
})

test('what a page already told, and what Legan sent by itself, is not told again', () => {
  assert.deepEqual(refusedTogether([no(LABEL, { told: true }), no(LABEL, { quiet: true })]), [])
})

test('a comment is no history line', () => {
  assert.equal(refusedTogether([no(put('activity', 'c1', { id: 'c1', kind: 'comment', text: 'Please check' })), no(put('activity', 'c2', { id: 'c2', kind: 'event', text: 'x' }))])[0]?.text, 'Please check')
})
