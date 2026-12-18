import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authorName, changedSentence, historyRow, localVersions, optionLabel, restoreSentence, versionNote } from './historyRows.js'

const people = { ln: 'Lan Nguyen' }
const ctx = { me: 'mv', nameOf: id => people[id] }
const v = (n, over = {}) => ({ n, author: 'mv', reason: 'edit', restoredFrom: null, applied: true, ...over })

test('every row is titled with its version number, whoever made it and whatever happened', () => {
  const list = [v(1), v(2, { author: 'legan', reason: 'agent' }), v(3, { reason: 'conflict', applied: false }), v(4, { reason: 'restore', restoredFrom: 2 }), v(40, { author: null })]
  for (const version of list) assert.equal(historyRow(version, ctx).title, `Version ${version.n}`)
})

test('my own edits read You, Legan reads Legan, others read their name, a gone person reads Former member', () => {
  assert.equal(authorName('mv', 'mv', ctx.nameOf), 'You')
  assert.equal(historyRow(v(3, { reason: 'conflict' }), ctx).who, 'You')
  assert.equal(authorName('legan', 'mv', ctx.nameOf), 'Legan')
  assert.equal(authorName('ln', 'mv', ctx.nameOf), 'Lan Nguyen')
  assert.equal(authorName('gone', 'mv', ctx.nameOf), 'Former member')
  assert.equal(authorName(null, 'mv', ctx.nameOf), '')
})

test('a version that was not applied or was a restore says why in its own words, never in place of the author', () => {
  assert.equal(versionNote(v(1)), '')
  assert.equal(versionNote(v(2, { author: 'legan', reason: 'agent' })), '')
  assert.equal(versionNote(v(3, { reason: 'conflict' })), 'Not applied, edited elsewhere')
  assert.equal(versionNote(v(4, { author: 'legan', reason: 'agent_not_applied' })), 'Not applied, edited while Legan worked')
  assert.equal(versionNote(v(5, { reason: 'restore', restoredFrom: 2 })), 'Restored version 2')
  assert.equal(versionNote(v(5, { reason: 'restore' })), 'Restored an earlier version')
})

test('a revision kept on this device reads as a version with an author and a reason', () => {
  const [mine, legan, restored] = localVersions([
    { n: 3, who: 'mv', date: 'Jan 12, 2027', time: '9:40 AM', body: [] },
    { n: 2, who: 'legan', date: 'Jan 11, 2027', body: [] },
    { n: 4, who: 'mv', date: 'Jan 12, 2027', reason: 'restore', restoredFrom: 2, body: [] },
  ])
  assert.deepEqual(mine, { n: 3, author: 'mv', reason: 'edit', restoredFrom: null, applied: true, date: 'Jan 12, 2027', time: '9:40 AM' })
  assert.equal(legan.reason, 'agent')
  assert.equal(legan.time, '')
  assert.equal(historyRow(restored, ctx).note, 'Restored version 2')
  assert.deepEqual(localVersions(undefined), [])
})

test('restore says in words what it takes out, brings back and rewrites, and says so when nothing changes', () => {
  assert.equal(restoreSentence(2, { takesOut: 3, bringsBack: 0, rewrites: 0 }), 'Restoring version 2 takes out 3 blocks you have now.')
  assert.equal(restoreSentence(2, { takesOut: 1, bringsBack: 10, rewrites: 0 }), 'Restoring version 2 takes out 1 block you have now and brings back 10 blocks.')
  assert.equal(restoreSentence(2, { takesOut: 2, bringsBack: 1, rewrites: 1 }), 'Restoring version 2 takes out 2 blocks you have now, brings back 1 block and rewrites 1 block.')
  assert.equal(restoreSentence(7, { takesOut: 0, bringsBack: 0, rewrites: 0 }), 'Version 7 has the same text as the document now.')
  assert.equal(changedSentence(3, 2), 'What version 3 changed from version 2.')
  assert.equal(changedSentence(1), 'Version 1 is the first version.')
})

test('an option reads as one sentence: number, when, who, why and whether it is current, with no initials or repeats', () => {
  assert.equal(optionLabel(historyRow(v(2), ctx), 'Dec 18 8:09 PM'), 'Version 2, Dec 18 8:09 PM, you')
  assert.equal(optionLabel(historyRow(v(3, { author: 'legan', reason: 'agent' }), ctx), 'Dec 18 8:10 PM', true), 'Version 3, Dec 18 8:10 PM, Legan, current')
  assert.equal(optionLabel(historyRow(v(8, { reason: 'conflict' }), ctx), 'Dec 18 8:12 PM'), 'Version 8, Dec 18 8:12 PM, you, not applied, edited elsewhere')
  assert.equal(optionLabel(historyRow(v(4, { author: null }), ctx), 'Jan 8'), 'Version 4, Jan 8')
})
