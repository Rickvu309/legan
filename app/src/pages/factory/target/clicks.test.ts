import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clickOn, heardModel, heardPick, isDefaultModel, isModelClicked, sentPick } from './clicks.ts'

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

test('a build says when its model is only the default of the person', () => {
  const defaults = { claude: 'opus' }
  const sent = (model: string | null, agent: 'claude' | 'codex' = 'claude') => sentPick(MINE, { ...to, model }, null, isDefaultModel(model, agent, defaults)).usualModel
  assert.deepEqual([sent('opus'), sent('haiku'), sent(null), sent('opus', 'codex')], [true, undefined, undefined, undefined])
})

test('a model counts as picked after a click on it, for that build and until another one is chosen', () => {
  heardModel('model-one', 'opus')
  assert.deepEqual([isModelClicked('model-one', 'opus'), isModelClicked('model-one', 'haiku'), isModelClicked('model-two', 'opus'), isModelClicked('model-one', null)], [true, false, false, false])
  heardModel('model-one', null)
  assert.equal(isModelClicked('model-one', 'opus'), false)
})
