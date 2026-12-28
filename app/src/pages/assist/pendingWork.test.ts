import assert from 'node:assert/strict'
import test from 'node:test'
import { keptStart, movedStarts, pendingOf, startKey } from './pendingWork.ts'

const input = (issueId: string | null, more = {}) => ({ requestId: 'req', sessionId: 'ses', message: 'Draft it', issueId, ...more })
const state = () => ({
  pendingWork: { a: { input: input('ADV-12'), error: 'Not saved' }, b: { input: input('ADV-1', { sources: ['ADV-12', 'd-1'] }) }, c: { input: input(null) } },
  stoppedWork: { d: { input: input('ADV-13'), stoppedAt: 'now' } },
  composerDrafts: { [startKey('e')]: keptStart(input('ADV-12'), 'now', [{ requestId: 'first', added: { text: 'Draft it' } }], true), 'comment:ADV-1': 'words' },
})
const inputOf = (from: ReturnType<typeof state>, id: string) => pendingOf(from, id)?.input as ReturnType<typeof input> | undefined

test('work that was not sent yet follows its item to the new number, also what is kept on the device', () => {
  const before = state()
  const after = { ...before, ...movedStarts(new Map([['ADV-12', 'ADV-20'], ['ADV-13', 'ADV-21']]))(before) } as typeof before
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map(id => inputOf(after, id)?.issueId), ['ADV-20', 'ADV-1', null, 'ADV-21', 'ADV-20'])
  assert.equal(pendingOf(after, 'e')?.waitingForFirst, true)
  assert.deepEqual([inputOf(after, 'b'), after.pendingWork.a.error, inputOf(after, 'c'), after.composerDrafts['comment:ADV-1']], [input('ADV-1', { sources: ['ADV-20', 'd-1'] }), 'Not saved', input(null), 'words'])
})

test('work that was not sent yet goes with an item that is discarded, and other work stays', () => {
  const before = state()
  const after = { ...before, ...movedStarts(new Map([['ADV-12', null]]))(before) } as typeof before
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map(id => inputOf(after, id)?.issueId), [undefined, 'ADV-1', null, 'ADV-13', undefined])
  assert.deepEqual(inputOf(after, 'b'), input('ADV-1', { sources: ['d-1'] }))
})
