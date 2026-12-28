import assert from 'node:assert/strict'
import test from 'node:test'
import { withReplyAdded } from './followUpInput.ts'
import { keptStart, movedStarts, pendingOf, pendingStarts, startKey } from './pendingWork.ts'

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

const savedStart = (first: unknown) => ({ composerDrafts: { [startKey('ses')]: keptStart(first, 'now') } })

test('a waiting start keeps the documents picked for both messages over a reload', () => {
  const first = input('ADV-1', { sources: ['outline', 'plan'], addedByHand: ['plan'] })
  const next = { text: 'And this', sources: ['voice'], addedByHand: ['voice'] }
  const saved = savedStart(withReplyAdded(first, next, 'req-2'))
  assert.deepEqual(pendingStarts(saved)['ses']?.input, {
    requestId: 'req-2', sessionId: 'ses', issueId: 'ADV-1', message: 'Draft it\n\nAnd this', sources: ['outline', 'plan', 'voice'], addedByHand: ['plan', 'voice'],
  })
})

test('a waiting start saved by an older page keeps its sources as they were', () => {
  const first = input('ADV-1', { sources: ['outline', 'plan'] })
  assert.deepEqual(pendingStarts(savedStart(first))['ses']?.input, first)
})

test('an issue picked for waiting work can get a new number while a picked document keeps its own ID', () => {
  const picks = ['ADV-12', 'plan']
  const saved = savedStart(input('ADV-1', { sources: ['outline', ...picks], addedByHand: picks }))
  assert.deepEqual(pendingOf(saved, 'ses')?.input, input('ADV-1', { sources: ['outline', 'ADV-12', 'plan'], addedByHand: ['ADV-12', 'plan'] }))
  const moved = movedStarts(new Map([['ADV-12', 'ADV-20']]))(saved)
  const after = pendingOf(moved, 'ses')?.input
  assert.ok(after && typeof after === 'object' && 'sources' in after)
  assert.deepEqual(after.sources, ['outline', 'ADV-20', 'plan'])
  assert.deepEqual(after, input('ADV-1', { sources: ['outline', 'ADV-20', 'plan'], addedByHand: ['ADV-20', 'plan'] }))
})

test('a discarded issue leaves the waiting sources and the last pick goes with it', () => {
  const saved = savedStart(input('ADV-1', { sources: ['outline', 'ADV-12'], addedByHand: ['ADV-12'] }))
  const moved = movedStarts(new Map([['ADV-12', null]]))(saved)
  assert.deepEqual(pendingOf(moved, 'ses')?.input, input('ADV-1', { sources: ['outline'] }))
})
