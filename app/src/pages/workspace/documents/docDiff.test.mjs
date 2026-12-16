import assert from 'node:assert/strict'
import test from 'node:test'
import { changeCount, diffBlocks, diffWords } from './docDiff.js'

const p = (id, text) => ({ id, type: 'p', text })
const h = (id, text) => ({ id, type: 'h', text })

test('word diff marks removed then inserted words and keeps the shared text', () => {
  const parts = diffWords('Email everyone on the list.', 'Email the active list.')
  const text = kinds => parts.filter(part => kinds.includes(part.kind)).map(part => part.text).join('')
  assert.equal(text(['same', 'del']), 'Email everyone on the list.')
  assert.equal(text(['same', 'ins']), 'Email the active list.')
  assert.equal(text(['del']).trim(), 'everyone on')
  assert.equal(text(['ins']).trim(), 'active')
  assert.equal(parts[0].kind, 'same')
})

test('replaced words that only a space separates read as one removed and one added phrase', () => {
  const before = 'Email everyone on the list.', after = '260 contacts on the list.'
  const parts = diffWords(before, after)
  assert.deepEqual(parts, [
    { kind: 'del', text: 'Email everyone' },
    { kind: 'ins', text: '260 contacts' },
    { kind: 'same', text: ' on the list.' },
  ])
})

test('blocks match by content, so new block ids are not changes', () => {
  const before = [h('a1', 'Goal'), p('a2', 'Send the email.'), p('a3', 'Old note.')]
  const after = [h('b1', 'Goal'), p('b2', 'Send the launch email.'), h('b3', 'Audience')]
  const entries = diffBlocks(before, after)
  assert.deepEqual(entries.map(e => e.kind), ['same', 'changed', 'removed', 'added'])
  assert.equal(entries[1].block.id, 'b2')
  assert.ok(entries[1].parts.some(part => part.kind === 'ins' && part.text.includes('launch')))
  assert.equal(entries[2].block.text, 'Old note.')
  assert.equal(changeCount(entries), 3)
})

test('the first revision compares with nothing and a long paragraph stays fast', () => {
  assert.deepEqual(diffBlocks([], [p('x', 'Hello')]).map(e => e.kind), ['added'])
  const long = 'Kiểm tra bản in. '.repeat(1500)
  const started = Date.now()
  const parts = diffWords(long, long + 'End of document')
  assert.ok(Date.now() - started < 500)
  assert.deepEqual(parts.map(part => part.kind), ['same', 'ins'])
})
