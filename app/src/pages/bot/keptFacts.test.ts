import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { saveDraft } from '../../lib/drafts.ts'
import { getState, update } from '../../lib/store.ts'
import { afterLoading, forgetEveryFact, forgetFact, forgetText, keepText, textOf, type KeptKey } from './keptFacts.ts'
import { remembered, type Remembered } from './remembered.ts'

const fact = (id: string, day: number, text = id) => ({ id, text, savedAt: `2026-12-${day}T10:00:00.000Z` })
const closed = (id: string, day: number, replacedBy: string | null) => ({ ...fact(id, day), closedAt: '2026-12-20T10:00:00.000Z', replacedBy })
const listOf = (facts: ReturnType<typeof fact>[], older: ReturnType<typeof closed>[] = []) => remembered({ facts, closed: older })
const kept = () => Object.values(getState().composerDrafts ?? {})
const opened = (list: Remembered[], missed: readonly KeptKey[] = []) => afterLoading(list, missed).back.map(({ one, at, isBack }) => [one.now?.id, at, isBack, textOf(one).text])

function type(list: Remembered[], id: string, text: string): KeptKey {
  const one = list.find(({ now }) => now?.id === id)
  assert.ok(one?.now)
  const { key } = textOf(one)
  keepText(key, text, one.now.text)
  return key
}

beforeEach(() => update({ composerDrafts: {} }))

test('a correction that was typed is there again after leaving, in its place', () => {
  const list = listOf([fact('a', 10), fact('b', 11), fact('c', 12)])
  type(list, 'b', 'b, but better')
  assert.deepEqual(kept(), ['b, but better'])
  assert.deepEqual(opened(list), [['b', 1, true, 'b, but better']])
  assert.deepEqual(kept(), ['b, but better'])
})

test('an editor in which nothing was changed, or everything was put back, does not open again', () => {
  const list = listOf([fact('a', 10)])
  assert.deepEqual(textOf(list[0]!), { key: 'bot:fact:a', on: 'a', text: 'a' })
  for (const text of ['a', ' a ', '', '  ']) {
    type(list, 'a', 'half')
    type(list, 'a', text)
    assert.deepEqual([kept(), opened(list)], [[], []])
  }
})

test('Save, Cancel and Escape take the kept text away', () => {
  const list = listOf([fact('a', 10)])
  const key = type(list, 'a', 'half')
  assert.deepEqual(kept(), ['half'])
  forgetText(key)
  assert.deepEqual([kept(), opened(list)], [[], []])
})

test('a correction that was saved after its page was left does not come back, so it is saved once', () => {
  type(listOf([fact('a', 10)]), 'a', 'new words ')
  assert.deepEqual(kept(), ['new words '])
  const saved = listOf([fact('a2', 15, 'new words')], [closed('a', 10, 'a2')])
  assert.deepEqual([opened(saved), kept()], [[], []])
})

test('a save that ends late leaves what was typed after it', () => {
  const list = listOf([fact('a', 10)])
  const key = type(list, 'a', 'first')
  type(list, 'a', 'first and more')
  forgetText(key, 'first')
  assert.deepEqual(kept(), ['first and more'])
  forgetText(key, 'first and more')
  assert.deepEqual(kept(), [])
})

test('a fact that was corrected elsewhere keeps the text, and says which version it began from', () => {
  type(listOf([fact('a', 10)]), 'a', 'mine')
  const changed = listOf([fact('a2', 15, 'theirs')], [closed('a', 10, 'a2')])
  for (let loading = 0; loading < 3; loading++) assert.deepEqual(opened(changed, ['bot:fact:a']), [['a2', 0, true, 'mine']])
  assert.equal(textOf(changed[0]!).on, 'a')
  assert.deepEqual(kept(), ['mine'])
})

test('a correction that was taken back with undo keeps the text, though its version is gone', () => {
  type(listOf([fact('a2', 15)], [closed('a', 10, 'a2')]), 'a2', 'mine')
  const undone = listOf([fact('a', 10)])
  for (let loading = 0; loading < 3; loading++) assert.deepEqual(opened(undone, ['bot:fact:a2:a']), [['a', 0, true, 'mine']])
  assert.equal(textOf(undone[0]!).on, 'a2')
})

test('a fact that only its older versions are left of keeps the text and opens no editor', () => {
  type(listOf([fact('a2', 15)], [closed('a', 10, 'a2')]), 'a2', 'mine')
  assert.deepEqual([opened(listOf([], [closed('a', 10, null)]), ['bot:fact:a2:a']), kept()], [[], ['mine']])
})

test('a deleted fact takes its text along only when a second loading does not have it either', () => {
  type(listOf([fact('a', 10), fact('b', 11)]), 'a', 'mine')
  const left = listOf([fact('b', 11)])
  const first = afterLoading(left, [])
  assert.deepEqual([first.back, first.missed, kept()], [[], ['bot:fact:a'], ['mine']])
  const second = afterLoading(left, first.missed)
  assert.deepEqual([second.back, second.missed, kept()], [[], [], []])
})

test('a correction saved while the list was read, so that the fact was missing once, keeps the text', () => {
  type(listOf([fact('a', 10)]), 'a', 'mine')
  const { missed } = afterLoading(listOf([]), [])
  assert.deepEqual(missed, ['bot:fact:a'])
  const whole = afterLoading(listOf([fact('a2', 15)], [closed('a', 10, 'a2')]), missed)
  assert.deepEqual([whole.back.length, whole.missed, kept()], [1, [], ['mine']])
})

test('accepted: corrected elsewhere, and then the message of the old version deleted, the text goes though the newer version lives', () => {
  type(listOf([fact('a', 10)]), 'a', 'mine')
  const unlinked = listOf([fact('a2', 15)])
  afterLoading(unlinked, afterLoading(unlinked, []).missed)
  assert.deepEqual(kept(), [])
})

test('deleting a fact here takes its text along at once, and only its own', () => {
  const list = listOf([fact('a2', 15), fact('b', 11)], [closed('a', 10, 'a2')])
  type(list, 'a2', 'mine')
  type(list, 'b', 'other')
  forgetFact(['a', 'a2'])
  assert.deepEqual(kept(), ['other'])
})

test('deleting the conversation takes every kept correction along, and leaves the unsent message', () => {
  const list = listOf([fact('a', 10), fact('b', 11)])
  type(list, 'a', 'one')
  type(list, 'b', 'two')
  saveDraft('bot', 'a message')
  forgetEveryFact()
  assert.deepEqual(kept(), ['a message'])
})
