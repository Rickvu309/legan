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

test('a comparison keeps the right blocks around insertions and edits between unchanged sections', () => {
  const before = [h('a1', 'Orders'), p('a2', 'Ship today.'), p('a3', 'Call Pat.'), h('a4', 'Invoices')]
  const after = [h('b1', 'Orders'), p('b2', 'Check stock.'), p('b3', 'Ship today.'), p('b4', 'Call Kim.'), h('b5', 'Invoices')]
  const entries = diffBlocks(before, after)
  assert.deepEqual(entries.map(e => e.kind), ['same', 'added', 'same', 'changed', 'same'])
  entries.forEach((entry, i) => assert.equal(entry.block, after[i]))
  assert.deepEqual(restoreEffect(after, before), { takesOut: 1, bringsBack: 0, rewrites: 1 })
})

test('a repeated ending can match earlier in the new text', () => {
  const before = [h('a1', 'Orders'), p('a2', 'Confirm delivery.')]
  const after = [h('b1', 'Orders'), p('b2', 'Check stock.'), p('b3', 'Confirm delivery.'), p('b4', 'Check dates.'), p('b5', 'Confirm delivery.')]
  assert.deepEqual(diffBlocks(before, after).map(e => e.kind), ['same', 'added', 'same', 'added', 'added'])
  const tail = [h('a3', 'Returns'), p('a4', 'Confirm delivery.'), h('a5', 'Invoices')]
  const extended = [...after, ...tail.map(block => ({ ...block, id: 'next-' + block.id }))]
  const entries = diffBlocks([...before, ...tail], extended)
  assert.deepEqual(entries.map(e => e.kind), ['same', 'added', 'same', 'added', 'added', 'same', 'same', 'same'])
  entries.forEach((entry, i) => assert.equal(entry.block, extended[i]))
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

test('a large document with edits at both ends still keeps every unchanged block in between', () => {
  const before = Array.from({ length: 2500 }, (_, i) => p(`a${i}`, `Paragraph ${i}.`))
  const after = before.map((block, i) => i === 0 ? p('b0', 'Changed opening.') : i === 2499 ? p('b2499', 'Changed ending.') : { ...block, id: `b${i}` })
  const entries = diffBlocks(before, after)
  assert.equal(entries.length, 2500)
  assert.equal(entries[0]!.kind, 'changed')
  assert.equal(entries[2499]!.kind, 'changed')
  assert.equal(changeCount(entries), 2)
})

test('a large duplicate-heavy document still aligns unique anchors without quadratic blowup', () => {
  const make = (prefix: string, first: string, last: string) => [
    h(`${prefix}0`, first),
    ...Array.from({ length: 2100 }, (_, i) => i === 1050 ? h(`${prefix}mid`, 'Middle anchor') : p(`${prefix}${i + 1}`, 'Repeated line.')),
    h(`${prefix}end`, last),
  ]
  const entries = diffBlocks(make('a', 'Old start', 'Old end'), make('b', 'New start', 'New end'))
  assert.ok(entries.some(e => e.kind === 'same' && e.block.type === 'h' && e.block.text === 'Middle anchor'))
})

test('another chart kind counts as a change in the history', () => {
  const chart = (chartKind: 'bar' | 'line', value = '1'): Block => ({ id: 'c', type: 'table', chartKind, rows: [['', 'Net'], ['Q1', value]] })
  assert.equal(changeCount(diffBlocks([chart('bar')], [chart('bar')])), 0)
  assert.notEqual(changeCount(diffBlocks([chart('bar')], [chart('line')])), 0)
  assert.notEqual(changeCount(diffBlocks([chart('bar')], [chart('bar', '2')])), 0)
})

test('a list that only starts at another number is a change, and the same start is none', () => {
  const step = (start?: number): Block => ({ id: 'a', type: 'ol', ...(start && { start }), text: 'Water the plants' })
  assert.deepEqual(diffBlocks([step()], [step(2)]).map(e => e.kind), ['changed'])
  assert.equal(changeCount(diffBlocks([step(2)], [step(2)])), 0)
})
