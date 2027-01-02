import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocRevision } from '../../../../../shared/index.ts'
import { authorName, changedSentence, foldAutosaves, historyRow, isAutosave, localDeckVersions, localVersions, restoreSentence, rowOf, versionName, versionNote, versionTitle } from './historyRows.ts'

type Row = { n: number; author: string | null; reason: string; restoredFrom: number | null; applied: boolean; kept?: boolean; time?: string }

const people: Record<string, string> = { ln: 'Lan Nguyễn' }
const ctx = { me: 'mv', nameOf: (id: string) => people[id] }
const v = (n: number, over: Partial<Row> = {}): Row => ({ n, author: 'mv', reason: 'edit', restoredFrom: null, applied: true, ...over })

test('every row is titled with its version number, whoever made it and whatever happened', () => {
  const list = [v(1), v(2, { author: 'legan', reason: 'agent' }), v(3, { reason: 'conflict', applied: false }), v(4, { reason: 'restore', restoredFrom: 2 }), v(40, { author: null })]
  for (const version of list) assert.equal(historyRow(version, ctx).title, `Version ${version.n}`)
})

test('my own edits read You, Legan reads Legan, others read their name, a gone person reads Former member', () => {
  assert.equal(authorName('mv', 'mv', ctx.nameOf), 'You')
  assert.equal(historyRow(v(3, { reason: 'conflict' }), ctx).who, 'You')
  assert.equal(authorName('legan', 'mv', ctx.nameOf), 'Legan')
  assert.equal(authorName('ln', 'mv', ctx.nameOf), 'Lan Nguyễn')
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
  assert.deepEqual(mine, { n: 3, kept: undefined, author: 'mv', reason: 'edit', restoredFrom: null, applied: true, date: 'Jan 12, 2027', time: '9:40 AM' })
  assert.equal(legan!.reason, 'agent')
  assert.equal(legan!.time, '')
  assert.equal(historyRow(restored!, ctx).note, 'Restored version 2')
  assert.deepEqual(localVersions(undefined), [])
  const [codex] = localVersions([{ n: 5, who: 'mv', agent: { id: 'a-1', name: 'Codex' }, date: 'Jan 13, 2027', body: [] }])
  assert.deepEqual([codex!.author, codex!.agent, codex!.reason], ['mv', { id: 'a-1', name: 'Codex' }, 'edit'])
})

test('restore says in words what it takes out, brings back and rewrites, and says so when nothing changes', () => {
  assert.equal(restoreSentence('version 2', { takesOut: 3, bringsBack: 0, rewrites: 0 }), 'Restoring version 2 takes out 3 blocks you have now.')
  assert.equal(restoreSentence('version 2', { takesOut: 1, bringsBack: 10, rewrites: 0 }), 'Restoring version 2 takes out 1 block you have now and brings back 10 blocks.')
  assert.equal(restoreSentence('version 2', { takesOut: 2, bringsBack: 1, rewrites: 1 }), 'Restoring version 2 takes out 2 blocks you have now, brings back 1 block and rewrites 1 block.')
  assert.equal(restoreSentence('version 1', { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 3 }), 'Restoring version 1 moves 3 blocks.')
  assert.equal(restoreSentence('version 1', { takesOut: 1, bringsBack: 0, rewrites: 2, moves: 3 }), 'Restoring version 1 takes out 1 block you have now, rewrites 2 blocks and moves 3 blocks.')
  assert.equal(restoreSentence('version 1', { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 1 }), 'Restoring version 1 moves 1 block.')
  assert.equal(restoreSentence('version 1', { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 3 }, 'slide'), 'Restoring version 1 moves 3 slides.')
  assert.equal(restoreSentence('version 7', { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 0 }), 'Version 7 has the same text as the document now.')
  assert.equal(restoreSentence('version 1', { title: true, takesOut: 0, bringsBack: 0, rewrites: 0 }), 'Restoring version 1 changes the title.')
  assert.equal(restoreSentence('version 1', { title: true, takesOut: 1, bringsBack: 2, rewrites: 0 }), 'Restoring version 1 changes the title, takes out 1 block you have now and brings back 2 blocks.')
  assert.equal(changedSentence('version 3', 'version 2'), 'What version 3 changed from version 2.')
  assert.equal(changedSentence('version 1'), 'Version 1 is the first version.')
  assert.equal(historyRow({ n: 5, reason: 'restore', restoredFrom: 3, author: 'td' }, { me: 'mv', nameOf: () => 'Tuấn Đỗ', autosaves: new Set() }).note, 'Restored version 3')
  assert.equal(changedSentence('version 2', undefined, false), 'Version 2 is the earliest version in this list.')
})


test('a deck version kept on this device reads like any other version, and its save note shows unless it only repeats who saved it', () => {
  const [restored, legan, saved, first] = localDeckVersions([
    { n: 4, at: '2027-01-15T09:40:00', by: 'mv', note: 'Restored version 2', slides: [] },
    { n: 3, at: '2027-01-15T09:20:00', by: 'legan', note: 'Added two slides', slides: [] },
    { n: 2, at: '2027-01-15T09:10:00', by: 'mv', note: 'Saved by you', slides: [] },
    { n: 1, at: '2027-01-14T09:00:00', by: 'mv', note: 'Created from Storyline', slides: [] },
  ])
  assert.deepEqual(historyRow(restored!, ctx), { n: 4, title: 'Version 4', who: 'You', note: 'Restored version 2' })
  assert.deepEqual(historyRow(legan!, ctx), { n: 3, title: 'Version 3', who: 'Legan', note: 'Added two slides' })
  assert.equal(historyRow(saved!, ctx).note, '')
  assert.equal(historyRow(first!, ctx).note, 'Created from Storyline')
  assert.equal(restoreSentence('version 1', { takesOut: 2, bringsBack: 0, rewrites: 0 }, 'slide'), 'Restoring version 1 takes out 2 slides you have now.')
})

test('a deck version an old tab could not apply reads as not applied, edited elsewhere', () => {
  const [kept, current] = localDeckVersions([
    { n: 3, at: '2027-01-15T10:30:00', by: 'mv', note: '', slides: [], applied: false },
    { n: 2, at: '2027-01-15T10:20:00', by: 'legan', note: '', slides: [] },
  ])
  assert.equal(kept!.applied, false)
  assert.equal(historyRow(kept!, ctx).note, 'Not applied, edited elsewhere')
  assert.equal(current!.applied, true)
})

test('only a saved version the server did not keep is an autosave, and a missing kept means chosen', () => {
  assert.equal(isAutosave({ n: 4, reason: 'saved', kept: false }), true)
  assert.equal(isAutosave({ n: 4, reason: 'saved', kept: true }), false)
  assert.equal(isAutosave({ n: 4, reason: 'saved' }), false)
  assert.equal(isAutosave({ n: 4, reason: 'agent', kept: false }), false)
  assert.equal(isAutosave({ n: 4, reason: 'restore', restoredFrom: 2, kept: false }), false)
  assert.equal(isAutosave({ n: 4, reason: 'conflict', applied: false, kept: false }), false)
  assert.equal(isAutosave({ n: 4, reason: 'agent_not_applied', applied: false, kept: false }), false)
})

test('the autosaves of one day since the last chosen version fold into one row, the newest, and older ones stay', () => {
  const auto = (n: number) => v(n, { reason: 'saved', kept: false })
  const list = [auto(7), auto(6), v(5, { reason: 'saved', kept: true }), auto(4), v(3, { author: 'legan', reason: 'agent', kept: false }), v(1)]
  assert.deepEqual(foldAutosaves(list).map(x => x.n), [7, 5, 4, 3, 1])
  assert.deepEqual(foldAutosaves([auto(2), auto(1)]).map(x => x.n), [2])
  assert.deepEqual(foldAutosaves([v(2), v(1)]).map(x => x.n), [2, 1])
  assert.deepEqual(foldAutosaves([]), [])
})

test('autosaves of several days since the last chosen version have one row for each day, and a row that holds several says how many', () => {
  const auto = (n: number, at: string) => ({ ...v(n, { reason: 'saved', kept: false }), at })
  const list = [auto(8, '2027-01-15T12:00:00'), auto(7, '2027-01-15T09:00:00'), auto(6, '2027-01-14T18:00:00'), auto(5, '2027-01-13T11:00:00'), auto(4, '2027-01-13T10:00:00'), v(3)]
  assert.deepEqual(foldAutosaves(list).map(row => [row.n, row.from, historyRow(row, ctx).note]), [[8, 7, 'Show all 2'], [6, undefined, ''], [5, 4, 'Show all 2'], [3, undefined, '']])
})

test('an opened row gives way to every autosave it held, and the other days stay folded', () => {
  const auto = (n: number, date: string) => ({ ...v(n, { reason: 'saved', kept: false }), date })
  const list = [auto(8, 'Jan 15, 2027'), auto(7, 'Jan 15, 2027'), auto(5, 'Jan 13, 2027'), auto(4, 'Jan 13, 2027'), v(3)]
  assert.deepEqual(foldAutosaves(list, [4]).map(row => row.n), [8, 5, 4, 3])
  assert.deepEqual(foldAutosaves(list, [8]).map(row => [row.n, historyRow(row, ctx).number]), [[8, 'version 8'], [7, 'version 7'], [5, 'versions 4 to 5'], [3, undefined]])
  assert.deepEqual(foldAutosaves(list, [3]).map(row => row.n), [8, 5, 3])
})

test('an autosave row carries its stored number quietly, and the folded row carries the first and the last it holds', () => {
  const auto = (n: number) => v(n, { reason: 'saved', kept: false })
  const numbers = (list: Row[]) => foldAutosaves(list).map(row => { const { title, number } = historyRow(row, ctx); return [title, number] })
  assert.deepEqual(numbers([auto(7), auto(6), v(5, { reason: 'saved', kept: true }), auto(4), v(3)]), [['Autosaved', 'versions 6 to 7'], ['Version 5', undefined], ['Autosaved', 'version 4'], ['Version 3', undefined]])
  assert.deepEqual(numbers([auto(9), auto(8), auto(7), auto(6), v(5)])[0], ['Autosaved', 'versions 6 to 9'])
  assert.deepEqual(numbers([auto(6), v(5)])[0], ['Autosaved', 'version 6'])
  assert.deepEqual(numbers([v(8), auto(7), auto(6), v(5)]).map(([, number]) => number), [undefined, 'version 7', 'version 6', undefined])
})

test('an address with the number of a folded autosave finds the row that holds it, and any other number finds only its own row', () => {
  const auto = (n: number) => v(n, { reason: 'saved', kept: false })
  const rows = foldAutosaves([auto(8), auto(7), auto(6), v(5), auto(4), v(3), v(1)])
  const found = (n: number) => rowOf(rows, n)?.n
  assert.deepEqual([8, 7, 6].map(found), [8, 8, 8])
  assert.deepEqual([5, 4, 3, 1].map(found), [5, 4, 3, 1])
  assert.deepEqual([9, 2, 0].map(found), [undefined, undefined, undefined])
})

test('an autosave row reads Autosaved, never as a numbered save by you, and names someone else who typed it', () => {
  assert.deepEqual(historyRow(v(7, { reason: 'saved', kept: false }), ctx), { n: 7, title: 'Autosaved', number: 'version 7', who: '', note: '' })
  assert.equal(historyRow(v(7, { reason: 'saved', kept: false, author: 'ln' }), ctx).who, 'Lan Nguyễn')
  assert.deepEqual(historyRow(v(5, { reason: 'saved', kept: true }), ctx), { n: 5, title: 'Version 5', who: 'You', note: '' })
  assert.equal(versionName(v(7, { reason: 'saved', kept: false })), 'the autosave')
  assert.equal(versionName(v(5, { reason: 'saved' })), 'version 5')
  assert.equal(restoreSentence(versionName(v(7, { reason: 'saved', kept: false })), { takesOut: 1, bringsBack: 0, rewrites: 0 }), 'Restoring the autosave takes out 1 block you have now.')
  assert.equal(restoreSentence('the autosave', { takesOut: 0, bringsBack: 0, rewrites: 0 }), 'The autosave has the same text as the document now.')
  assert.equal(changedSentence('the autosave', 'version 5'), 'What the autosave changed from version 5.')
  assert.equal(versionName(v(7, { reason: 'saved', kept: false }), '12:40 PM'), 'the 12:40 PM autosave')
  assert.equal(versionName(v(5, { reason: 'saved' }), '11:50 AM'), 'version 5')
  assert.equal(versionTitle(v(6, { reason: 'saved', kept: false }), '12:10 PM'), 'The 12:10 PM autosave')
  assert.equal(historyRow(v(8, { reason: 'restore', restoredFrom: 6 }), { ...ctx, autosaves: new Set([6]) }).note, 'Restored an autosave')
  assert.equal(historyRow(v(8, { reason: 'restore', restoredFrom: 5 }), { ...ctx, autosaves: new Set([6]) }).note, 'Restored version 5')
})

test('a version kept on this device carries whether it was kept, so demo data can hold autosaves', () => {
  const [auto] = localVersions([{ n: 2, who: 'mv', reason: 'saved', kept: false, date: 'Jan 12, 2027', body: [] } as unknown as DocRevision])
  assert.equal(isAutosave(auto), true)
  const [deckAuto, deckSaved] = localDeckVersions([
    { n: 3, at: '2027-01-15T09:40:00', by: 'mv', note: '', kept: false, slides: [] },
    { n: 2, at: '2027-01-15T09:10:00', by: 'mv', note: 'Saved by you', slides: [] },
  ])
  assert.equal(isAutosave(deckAuto), true)
  assert.equal(isAutosave(deckSaved), false)
})

test('history rows synced before the server sent kept stay numbered versions, and none is folded or hidden', () => {
  const old = [7, 6, 5, 3, 1].map(n => ({ n, author: 'mv', reason: 'saved', restoredFrom: null, applied: true, at: `2026-12-1${n}T09:00:00.000Z` }))
  const list = [...old.slice(0, 3), { ...old[3]!, author: 'legan', reason: 'agent' }, old[4]!]
  assert.equal(list.some(isAutosave), false)
  assert.deepEqual(foldAutosaves(list), list)
  assert.deepEqual(foldAutosaves(list).map(v => historyRow(v, ctx).title), ['Version 7', 'Version 6', 'Version 5', 'Version 3', 'Version 1'])
  assert.deepEqual(foldAutosaves(list).map(v => historyRow(v, ctx).who), ['You', 'You', 'You', 'Legan', 'You'])
  assert.equal(versionName(old[0]!), 'version 7')
})

test('two autosaves side by side are told apart by their time, in the sentence and the compare choice', () => {
  const auto = (n: number, time: string) => ({ ...v(n, { reason: 'saved', kept: false }), time })
  const rows = foldAutosaves([v(8, { reason: 'saved', kept: true }), auto(7, '12:40 PM'), auto(6, '12:10 PM'), v(2)])
  assert.deepEqual(rows.map(r => r.n), [8, 7, 6, 2])
  const newer = rows[1]!, older = rows[2]!, chosen = rows[3]!
  assert.equal(changedSentence(versionName(newer, newer.time), versionName(older, older.time)), 'What the 12:40 PM autosave changed from the 12:10 PM autosave.')
  assert.equal(changedSentence(versionName(older, older.time), versionName(chosen, '9:00 AM')), 'What the 12:10 PM autosave changed from version 2.')
  assert.equal(versionTitle(older, older.time), 'The 12:10 PM autosave')
  assert.equal(restoreSentence(versionName(older, older.time), { takesOut: 0, bringsBack: 1, rewrites: 0 }), 'Restoring the 12:10 PM autosave brings back 1 block.')
})

test('a version says when the check of its report did not finish, also when it was not applied', () => {
  assert.equal(versionNote({ reason: 'agent', unchecked: true }), 'Check not finished')
  assert.equal(versionNote({ reason: 'agent_not_applied', unchecked: true }), 'Not applied, edited while Legan worked, Check not finished')
  assert.equal(versionNote({ reason: 'agent', unchecked: false }), '')
})
