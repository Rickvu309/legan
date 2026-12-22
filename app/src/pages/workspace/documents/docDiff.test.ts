import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block, ParagraphBlock } from '../../../../../shared/index.ts'
import { changeCount, diffBlocks, diffWords, restoreEffect } from './docDiff.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const h = (id: string, text: string): Block => ({ id, type: 'h', text })

test('word diff marks removed then inserted words and keeps the shared text', () => {
  const parts = diffWords('Email everyone on the list.', 'Email the active list.')
  const text = (kinds: string[]) => parts.filter(part => kinds.includes(part.kind)).map(part => part.text).join('')
  assert.equal(text(['same', 'del']), 'Email everyone on the list.')
  assert.equal(text(['same', 'ins']), 'Email the active list.')
  assert.equal(text(['del']).trim(), 'everyone on')
  assert.equal(text(['ins']).trim(), 'active')
  assert.equal(parts[0]!.kind, 'same')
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
  assert.equal(entries[1]!.block.id, 'b2')
  assert.ok((entries[1] as { parts: ReturnType<typeof diffWords> }).parts.some(part => part.kind === 'ins' && part.text.includes('launch')))
  assert.equal((entries[2]!.block as ParagraphBlock).text, 'Old note.')
  assert.equal(changeCount(entries), 3)
})

test('a block that grew right after a removed one is a rewrite, not a removal and a new block', () => {
  const callout = (id: string, text: string): Block => ({ id, type: 'callout', text })
  const before = [p('a1', 'Nên lùi kênh siêu thị sang quý ba.'), callout('a2', 'Số liệu lấy từ khảo sát người tiêu dùng.')]
  const grown = diffBlocks(before, [callout('b2', 'Số liệu lấy từ khảo sát người tiêu dùng. Sai số khoảng 5%.')])
  assert.deepEqual(grown.map(e => e.kind), ['removed', 'changed'])
  const same = diffBlocks([p('a1', 'Nên lùi kênh siêu thị sang quý ba.'), p('a2', 'Giá bán lẻ là 22.000 đồng.')], [p('b2', 'Giá bán lẻ là 24.000 đồng.')])
  assert.deepEqual(same.map(e => e.kind), ['removed', 'changed'])
})

test('the first revision compares with nothing', () => {
  assert.deepEqual(diffBlocks([], [p('x', 'Hello')]).map(e => e.kind), ['added'])
})

test('text added to the end of a long paragraph is one insertion after the shared start', () => {
  const long = 'Kiểm tra bản in. '.repeat(1500)
  assert.deepEqual(diffWords(long, long + 'End of document'), [
    { kind: 'same', text: long },
    { kind: 'ins', text: 'End of document' },
  ])
})

test('a rewrite too long to compare word by word reads as one removed and one added passage', () => {
  const passage = (word: string, times: number) => Array(times).fill(word).join(' keep ')
  const rewrite = (times: number) => diffWords(`Start ${passage('alpha', times)} keep end.`, `Start ${passage('beta', times)} keep end.`)
  assert.deepEqual(rewrite(1100), [
    { kind: 'same', text: 'Start ' },
    { kind: 'del', text: passage('alpha', 1100) },
    { kind: 'ins', text: passage('beta', 1100) },
    { kind: 'same', text: ' keep end.' },
  ])
  assert.ok(rewrite(10).some(part => part.kind === 'same' && part.text === ' keep '))
})

test('restoring a version takes out the blocks only the current text has and brings back the ones only that version has', () => {
  const current = [h('c1', 'Goal'), p('c2', 'Send the launch email.'), p('c3', 'Added by Legan.'), p('c4', 'Added in another tab.')]
  const chosen = [h('v1', 'Goal'), p('v2', 'Send the email.'), p('v3', 'Old note.')]
  assert.deepEqual(restoreEffect(current, chosen), { takesOut: 1, bringsBack: 0, rewrites: 2 })
  assert.deepEqual(restoreEffect([h('a', 'Goal'), p('b', 'One.'), p('c', 'Two.')], [h('x', 'Goal')]), { takesOut: 2, bringsBack: 0, rewrites: 0 })
  assert.deepEqual(restoreEffect([h('a', 'Goal')], [h('x', 'Goal'), p('y', 'Back.')]), { takesOut: 0, bringsBack: 1, rewrites: 0 })
  assert.deepEqual(restoreEffect(current, current), { takesOut: 0, bringsBack: 0, rewrites: 0 })
})
