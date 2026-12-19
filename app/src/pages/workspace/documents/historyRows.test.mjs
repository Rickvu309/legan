import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authorName, changedSentence, historyRow, localDeckVersions, localVersions, restoreSentence, versionNote } from './historyRows.js'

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


test('a deck version kept on this device reads like any other version, and its save note shows unless it only repeats who saved it', () => {
  const [restored, legan, saved, first] = localDeckVersions([
    { n: 4, at: '2027-01-15T09:40:00', by: 'mv', note: 'Restored version 2', slides: [] },
    { n: 3, at: '2027-01-15T09:20:00', by: 'legan', note: 'Added two slides', slides: [] },
    { n: 2, at: '2027-01-15T09:10:00', by: 'mv', note: 'Saved by you', slides: [] },
    { n: 1, at: '2027-01-14T09:00:00', by: 'mv', note: 'Created from Storyline', slides: [] },
  ])
  assert.deepEqual(historyRow(restored, ctx), { n: 4, title: 'Version 4', who: 'You', note: 'Restored version 2' })
  assert.deepEqual(historyRow(legan, ctx), { n: 3, title: 'Version 3', who: 'Legan', note: 'Added two slides' })
  assert.equal(historyRow(saved, ctx).note, '')
  assert.equal(historyRow(first, ctx).note, 'Created from Storyline')
  assert.equal(restoreSentence(1, { takesOut: 2, bringsBack: 0, rewrites: 0 }, 'slide'), 'Restoring version 1 takes out 2 slides you have now.')
})

test('a deck version an old tab could not apply reads as not applied, edited elsewhere', () => {
  const [kept, current] = localDeckVersions([
    { n: 3, at: '2027-01-15T10:30:00', by: 'mv', note: '', slides: [], applied: false },
    { n: 2, at: '2027-01-15T10:20:00', by: 'legan', note: '', slides: [] },
  ])
  assert.equal(kept.applied, false)
  assert.equal(historyRow(kept, ctx).note, 'Not applied, edited elsewhere')
  assert.equal(current.applied, true)
})
