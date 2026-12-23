import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Feedback, FeedbackTheme } from '../../../../../shared/index.ts'
import { ITEM_FACETS, ITEM_SORTS, filtered, itemText, joinItems, joinThemes, matches, placeOf, saidBy, sorted } from './model.ts'

const item = (n: number, extra: Partial<Feedback> = {}): Feedback => ({
  id: `f${n}`, key: `FB-${n}`, project: 'p', title: `Item ${n}`, body: [], type: 'other', status: 'new', source: '', from: '', receivedAt: `2027-01-0${n}T00:00:00.000Z`, theme: null, labels: [], files: [], createdAt: '', ...extra,
})
const theme = (extra: Partial<FeedbackTheme> = {}): FeedbackTheme => ({
  id: 't', key: 'THM-1', project: 'p', title: 'Xuất tệp', body: [], type: 'bug', status: 'new', priority: 'none', assignee: null, labels: [], requirements: [], workOrders: [], createdAt: '', ...extra,
})

test('feedback in a theme stands where its theme stands, unless it was dismissed', () => {
  assert.deepEqual([placeOf(item(1), null), placeOf(item(1), theme()), placeOf(item(1), theme({ status: 'done' })), placeOf(item(1, { status: 'dismissed' }), theme({ status: 'done' }))], ['new', 'themed', 'done', 'dismissed'])
  assert.equal(joinItems([item(1, { theme: 'gone' })], [])[0]!.place, 'new')
})

test('a theme counts people once, leaves out what was dismissed, and notices who came back after it was done', () => {
  const said = [item(1, { theme: 't', from: 'Lan@example.com' }), item(3, { theme: 't', from: 'lan@example.com' }), item(4, { theme: 't' }), item(5, { theme: 't', status: 'dismissed' })]
  const [row] = joinThemes([theme({ status: 'done', statusAt: '2027-01-02T00:00:00.000Z' })], said)
  assert.deepEqual([saidBy(row!), row!.back], ['3 quotes from 2 people', 2])
})

test('search ignores accents and finds a key, and filters and sorting hold together', () => {
  const rows = joinItems([item(1, { theme: 't', from: 'b' }), item(2, { from: 'a' }), item(10)], [theme()])
  assert.deepEqual(rows.filter(row => matches('xuat tep', itemText(row))).map(row => row.key), ['FB-1'])
  assert.deepEqual(filtered(rows, { status: ['new'], type: [] }, ITEM_FACETS).map(row => row.key), ['FB-2', 'FB-10'])
  assert.deepEqual(sorted(rows, { sort: 'from', direction: 'asc' }, ITEM_SORTS).map(row => row.key), ['FB-2', 'FB-1', 'FB-10'])
})
