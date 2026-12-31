import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heardPick, isClicked, sentPick } from './clicks.ts'

const at = (account: string | null) => ({ machine: 'studio', account, model: null })

test('an account counts as chosen only after a click on it, for that work order', () => {
  assert.equal(isClicked('one', at('a-mine')), false)
  heardPick('one', { account: 'a-mine' })
  assert.deepEqual([isClicked('one', at('a-mine')), isClicked('two', at('a-mine')), isClicked('one', at('a-other')), isClicked('one', at(null))], [true, false, false, false])
})

test('another computer or model is no choice of the account beside it, and keeps an earlier one', () => {
  heardPick('three', { machine: 'desk' })
  heardPick('three', { model: 'opus' })
  assert.equal(isClicked('three', at('a-mine')), false)
  heardPick('three', { account: 'a-mine' })
  heardPick('three', { model: 'sonnet' })
  assert.equal(isClicked('three', at('a-mine')), true)
})

test('a build says that the person chose the account, and says nothing for one from a record', () => {
  assert.deepEqual(sentPick('claude/mark/one', at('a-mine'), true), { source: 'claude/mark/one', machine: 'studio', model: null, chosen: true, pickedAccount: true })
  assert.deepEqual(sentPick('claude/mark/one', at('a-mine'), false), { source: 'claude/mark/one', machine: 'studio', model: null })
})
