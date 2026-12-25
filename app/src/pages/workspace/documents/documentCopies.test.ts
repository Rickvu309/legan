import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Doc } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../../lib/store.ts'
import { duplicateDeck, issuesBehind } from './deckModel.ts'

const base = { session: { me: 'me' }, settings: {}, people: [{ id: 'me', role: 'Admin' }], teams: [{ id: 'mkt', members: ['me'] }], projects: [], issues: [] }
const deck = (id: string, more: Partial<Doc> = {}): Doc => ({ id, kind: 'deck', title: id, team: 'mkt', draft: false, owner: null, visibility: 'Workspace', slides: [], ...more })
const startWith = (...documents: Doc[]) => update({ ...base, documents } as unknown as Partial<AppState>)
const shown = (id: string) => getState().documents.find(one => one.id === id)

test('a copy names the issues behind the original, also a copy of a copy, and is not linked to them', () => {
  assert.deepEqual(issuesBehind({ issue: 'SHUT-1', copiedFor: ['SHUT-2', 'SHUT-1'] }), { copiedFor: ['SHUT-1', 'SHUT-2'] })
  assert.deepEqual(issuesBehind({ issue: null }), {})
  startWith(deck('d', { issue: 'SHUT-1' }))
  duplicateDeck(shown('d')!, { id: 'copy', title: 'copy' })
  duplicateDeck(shown('copy')!, { id: 'again', title: 'again' })
  for (const id of ['copy', 'again']) assert.deepEqual([shown(id)?.issue, shown(id)?.copiedFor], [undefined, ['SHUT-1']], id)
})
