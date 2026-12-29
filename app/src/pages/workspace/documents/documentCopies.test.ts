import assert from 'node:assert/strict'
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
