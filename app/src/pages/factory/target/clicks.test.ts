import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clickOn, heardPick, sentPick } from './clicks.ts'

const MINE = 'claude/mark/one'
const to = { machine: 'studio', model: null }
const isPicked = (order: string, source: string) => !!sentPick(source, to, clickOn(order)).pickedAccount

test('an account counts as picked only after a click on it, for that work order', () => {
  assert.equal(isPicked('one', MINE), false)
  heardPick('one', MINE)
  assert.deepEqual([isPicked('one', MINE), isPicked('two', MINE), isPicked('one', 'claude/mark/other')], [true, false, false])
})

test('when another sign-in takes the place of the clicked one, the build has no pick of the person', () => {
  heardPick('three', MINE)
  assert.deepEqual(sentPick('claude/mark/new', to, clickOn('three')), { source: 'claude/mark/new', ...to })
  heardPick('three', null)
  assert.equal(isPicked('three', MINE), true)
})

test('a build says that the person chose the account, and says nothing for one from a record', () => {
  assert.deepEqual(sentPick(MINE, to, { source: MINE }), { source: MINE, ...to, chosen: true, pickedAccount: true })
  assert.deepEqual(sentPick(MINE, to, null), { source: MINE, ...to })
})
