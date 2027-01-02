import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Doc } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../../lib/store.ts'
import { duplicateDeck, issuesBehind } from './deckModel.ts'

const base = { session: { me: 'me', alone: false }, settings: {}, people: [{ id: 'me', role: 'Admin' }], teams: [{ id: 'mkt', members: ['me'] }], projects: [], issues: [] }
const deck = (id: string, more: Partial<Doc> = {}): Doc => ({ id, kind: 'deck', title: id, team: 'mkt', draft: false, owner: null, visibility: 'Workspace', slides: [], ...more })
const startWith = (...documents: Doc[]) => update({ ...base, documents } as unknown as Partial<AppState>)
const shown = (id: string) => getState().documents.find(one => one.id === id)

test('a copy names the issues behind the original, also a copy of a copy, and is not linked to them', () => {
  startWith()
  assert.deepEqual(issuesBehind({ id: 'd', issue: 'SHUT-1', copiedFor: ['SHUT-2', 'SHUT-1'] }), { copiedFor: ['SHUT-1', 'SHUT-2'] })
  assert.deepEqual(issuesBehind({ id: 'd', issue: null }), {})
  startWith(deck('d', { issue: 'SHUT-1' }))
  duplicateDeck(shown('d')!, { id: 'copy', title: 'copy' })
  duplicateDeck(shown('copy')!, { id: 'again', title: 'again' })
  for (const id of ['copy', 'again']) assert.deepEqual([shown(id)?.issue, shown(id)?.copiedFor], [undefined, ['SHUT-1']], id)
})

test('a copy of a document without a place names the issue that points at the original', () => {
  startWith(deck('d'), deck('placed', { project: 'p-1' }))
  update({ issues: [{ id: 'SHUT-1', document: 'd' }, { id: 'SHUT-2', document: 'placed' }] } as unknown as Partial<AppState>)
  for (const [id, behind] of [['d', ['SHUT-1']], ['placed', undefined]] as const) {
    duplicateDeck(shown(id)!, { id: `${id}-copy`, title: 'copy' })
    assert.deepEqual(shown(`${id}-copy`)?.copiedFor, behind, id)
  }
})

test('a copy of a deck is the record that the server is tested with, without the permission and the date of the original', () => {
  const sent = JSON.parse(readFileSync(new URL('../../../../../server/src/modules/documents/testing/deckCopy.json', import.meta.url), 'utf8')) as Doc
  startWith(deck('d', { title: 'Plan', outside: true, agentWords: '2027-01-15T09:00:00.000Z', web: { by: 'me', at: '2027-01-15T10:00:00.000Z' }, sample: true }))
  duplicateDeck(shown('d')!, { id: 'copy', title: 'Plan copy' })
  const { updatedAt, versions, ...copy } = JSON.parse(JSON.stringify(shown('copy'))) as Doc & { updatedAt: string }
  assert.ok(updatedAt)
  assert.equal(versions?.length, versions && 1)
  assert.deepEqual(copy, sent)
})
