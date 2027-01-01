import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block, ParagraphBlock } from '../../../../../shared/index.ts'
import { changeCount, diffBlocks, diffWords, movedAt, restoreEffect } from './docDiff.ts'
import { blockRuns, sliceRuns } from './richText.ts'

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
  assert.deepEqual(restoreEffect(after, before), { takesOut: 1, bringsBack: 0, rewrites: 1, moves: 0 })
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

const kinds = (before: Block[], after: Block[]) => diffBlocks(before, after).map(e => e.kind)
const rich = (id: string, html: string): Block => ({ id, type: 'p', text: 'Send the email today.', html })

test('a block whose words stay is a change when its heading level, its marks or the address of a link differ', () => {
  const level = (id: string, n: 1 | 2 | 3): Block => ({ id, type: 'h', level: n, text: 'Goal' })
  const link = (id: string, href: string) => rich(id, `Send <a href="${href}">the email</a> today.`)
  assert.deepEqual(kinds([level('a', 1), p('b', 'One.')], [level('c', 3), p('d', 'One.')]), ['changed', 'same'])
  assert.deepEqual(kinds([p('a', 'Send the email today.')], [rich('b', 'Send <b>the email</b> today.')]), ['changed'])
  assert.deepEqual(kinds([rich('a', 'Send <b>the email</b> today.')], [p('b', 'Send the email today.')]), ['changed'])
  assert.deepEqual(kinds([link('a', 'https://one.example')], [link('b', 'https://two.example')]), ['changed'])
  const [entry] = diffBlocks([p('a', 'Send the email today.')], [rich('b', 'Send <b>the email</b> today.')])
  assert.deepEqual(entry, { kind: 'changed', block: rich('b', 'Send <b>the email</b> today.'), parts: [{ kind: 'same', text: 'Send the email today.' }] })
  assert.deepEqual(restoreEffect([level('a', 1)], [level('b', 2)]), { takesOut: 0, bringsBack: 0, rewrites: 1, moves: 0 })
})

test('bold in a table cell is a change of the table', () => {
  const table = (id: string, cellHtml?: (string | null)[][]): Block => ({ id, type: 'table', rows: [['Item', 'Price'], ['Tea', '20']], ...(cellHtml && { cellHtml }) })
  assert.deepEqual(kinds([table('a')], [table('b', [[null, null], ['<b>Tea</b>', null]])]), ['changed'])
  assert.deepEqual(kinds([table('a')], [table('b', [[null, null], [null, null]])]), ['same'])
})

test('formatting that looks the same is no change, however it was written', () => {
  assert.deepEqual(kinds([rich('a', 'Send <strong>the email</strong> today.')], [rich('b', 'Send <b>the</b><b> email</b> today.')]), ['same'])
  assert.deepEqual(kinds([h('a', 'Goal')], [{ id: 'b', type: 'h', level: 2, text: 'Goal' }]), ['same'])
  assert.deepEqual(kinds([p('a', 'Send the email today.')], [rich('b', 'Send the email today.')]), ['same'])
})

test('new formatting leaves every block matched with its own words', () => {
  const lines = ['Orders', 'Ship today.', 'Call Pat.', 'Invoices']
  const before = lines.map((text, i) => p(`a${i}`, text))
  const bold = lines.map((text, i): Block => ({ id: `b${i}`, type: 'p', text, html: `<b>${text}</b>` }))
  const after = [bold[0]!, p('new', 'Check stock.'), ...bold.slice(1)]
  const entries = diffBlocks(before, after)
  assert.deepEqual(entries.map(e => e.kind), ['changed', 'added', 'changed', 'changed', 'changed'])
  entries.forEach((entry, i) => assert.equal(entry.block, after[i]))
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
  assert.deepEqual(restoreEffect(current, chosen), { takesOut: 1, bringsBack: 0, rewrites: 2, moves: 0 })
  assert.deepEqual(restoreEffect([h('a', 'Goal'), p('b', 'One.'), p('c', 'Two.')], [h('x', 'Goal')]), { takesOut: 2, bringsBack: 0, rewrites: 0, moves: 0 })
  assert.deepEqual(restoreEffect([h('a', 'Goal')], [h('x', 'Goal'), p('y', 'Back.')]), { takesOut: 0, bringsBack: 1, rewrites: 0, moves: 0 })
  assert.deepEqual(restoreEffect(current, current), { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 0 })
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

test('one new amount in a table is one change, and the table is not taken out and brought back', () => {
  const costs = (chairs: string): Block => ({ id: 't', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', chairs], ['Đèn', '900.000 đ']] })
  const now = [h('h1', 'Chi phí'), costs('8.200.000 đ'), p('p1', 'Đã gồm thuế.')], older = [h('h1', 'Chi phí'), costs('7.500.000 đ'), p('p1', 'Đã gồm thuế.')]
  assert.deepEqual(restoreEffect(now, older), { takesOut: 0, bringsBack: 0, rewrites: 1, moves: 0 })
})

test('a table replaced by another one is still taken out, and one filled in later is the same table', () => {
  const table = (id: string, rows: string[][]): Block => ({ id, type: 'table', rows })
  const costs = [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ']], staff = [['Name', 'Phone'], ['Lan', '0900 000 001']]
  assert.deepEqual(kinds([table('a', costs)], [table('b', staff)]), ['removed', 'added'])
  assert.deepEqual(kinds([table('a', [['', ''], ['', '']])], [table('a', costs)]), ['changed'])
  const [entry] = diffBlocks([table('a', costs)], [table('b', [...costs, ['Ghế', '8.200.000 đ']])])
  assert.ok(entry?.kind === 'changed')
  assert.deepEqual(entry.was, table('a', costs))
})

test('a chapter that only moved is told as moved, not as taken out and brought back', () => {
  const costs = [h('h1', 'Chi phí'), p('p1', 'Tổng cộng 12.400.000 đ.'), p('p2', 'Trả trong hai lần.')]
  const plan = [h('h2', 'Lịch làm việc'), p('p3', 'Bắt đầu ngày 05/01/2027.'), p('p4', 'Người phụ trách: Lan.'), p('p5', 'Xong trước Tết.')]
  assert.deepEqual(kinds([...plan, ...costs], [...costs, ...plan]), ['moved', 'moved', 'moved', 'same', 'same', 'same', 'same'])
  assert.deepEqual(restoreEffect([...plan, ...costs], [...costs, ...plan]), { takesOut: 0, bringsBack: 0, rewrites: 0, moves: 3 })
})

test('a block that moved and changed still shows its change, also with a new id', () => {
  const plan = [h('h2', 'Lịch làm việc'), p('p3', 'Bắt đầu ngày 05/01/2027.'), p('p4', 'Người phụ trách: Lan.')]
  const before = [p('a', 'Tổng cộng 12.400.000 đ cho phòng họp mới.'), ...plan]
  const after = [...plan, p('md1', 'Tổng cộng 12.900.000 đ cho phòng họp mới.')]
  const entries = diffBlocks(before, after)
  assert.deepEqual([0, 1].map(movedAt(entries)), [true, false])
  const last = entries.at(-1)
  assert.ok(last?.kind === 'changed')
  assert.equal(last.moved, true)
  assert.deepEqual(last.parts.filter(part => part.kind !== 'same').map(part => part.text), ['12.400.000', '12.900.000'])
  assert.deepEqual(restoreEffect(after, before), { takesOut: 0, bringsBack: 0, rewrites: 1, moves: 1 })
})

test('a moved table keeps its changed cell, and a moved block with new formatting counts as changed', () => {
  const plan = [h('h2', 'Lịch làm việc'), p('p3', 'Bắt đầu ngày 05/01/2027.'), p('p4', 'Người phụ trách: Lan.')]
  const costs = (price: string): Block => ({ id: 't', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', price], ['Đèn', '900.000 đ']] })
  const table = diffBlocks([costs('4.200.000 đ'), ...plan], [...plan, costs('4.500.000 đ')]).at(-1)
  assert.ok(table?.kind === 'changed')
  assert.deepEqual([table.moved, table.was], [true, costs('4.200.000 đ')])
  const bold = diffBlocks([p('a', 'Send the email today.'), ...plan], [...plan, rich('a', 'Send <b>the email</b> today.')]).at(-1)
  assert.deepEqual([bold?.kind, bold && 'moved' in bold], ['changed', true])
})

test('text taken out in one place and other text written in another place is no move', () => {
  const plan = [h('h2', 'Lịch làm việc'), p('p3', 'Bắt đầu ngày 05/01/2027.')]
  assert.deepEqual(kinds([p('a', 'Trả ngày 05/01.'), ...plan], [...plan, p('b', 'Trả tiền cho Lan.')]), ['removed', 'same', 'same', 'added'])
  assert.deepEqual(kinds([p('a', ''), ...plan], [...plan, p('b', '')]), ['removed', 'same', 'same', 'added'])
})

test('two versions of a document keep every block exactly once, whatever moved', () => {
  const words = ['Bàn', 'Ghế', 'Đèn', 'Tủ', 'Lan', 'Minh', 'giá', 'trả', 'ngày', 'tuần']
  let seed = 7
  const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
  const line = (id: string) => p(id, Array.from({ length: 1 + next(5) }, () => words[next(words.length)]).join(' '))
  for (let round = 0; round < 400; round++) {
    const before = Array.from({ length: next(9) }, (_, i) => line(`a${i}`))
    const after = [...before.filter(() => next(4)), ...Array.from({ length: next(4) }, (_, i) => line(`b${i}`))].map(block => [next(1000), block] as const).toSorted((x, y) => (round % 2 ? x[0] - y[0] : 0)).map(([, block]) => block)
    const entries = diffBlocks(before, after)
    assert.deepEqual(entries.filter(entry => entry.kind !== 'removed').map(entry => entry.block), after)
    const { takesOut, bringsBack } = restoreEffect(before, after)
    assert.equal(before.length - takesOut, after.length - bringsBack)
  }
})

test('Vietnamese edits preserve the stored words and the emphasis of the removed word in either direction', () => {
  const first = 'Cửa hàng bán', last = 'chiếc ghế.'
  for (const form of ['NFD', 'NFC']) {
    const before = (first + ' bốn ' + last).normalize(form)
    const after = (first + ' sáu ' + last).normalize(form === 'NFC' ? 'NFD' : 'NFC')
    const parts = diffWords(before, after)
    assert.deepEqual(parts.filter(p => p.kind !== 'same').map(p => p.text), ['bốn'.normalize(form), after.split(' ')[3]])
    assert.equal(parts.filter(p => p.kind !== 'del').map(p => p.text).join(''), after)
    assert.equal(parts.filter(p => p.kind !== 'ins').map(p => p.kind === 'same' ? p.before ?? p.text : p.text).join(''), before)
    const prefix = parts[0]!
    assert.ok(prefix.kind === 'same')
    const start = (prefix.before ?? prefix.text).length
    const runs = blockRuns({ text: before, html: (first + ' <b>bốn</b> ' + last).normalize(form) })
    assert.deepEqual(sliceRuns(runs, start, start + parts[1]!.text.length), [{ text: 'bốn'.normalize(form), b: 1 }])
  }
})

test('canonical equivalents keep the original blocks and count only substantive edits', () => {
  const blocks = (text: string): Block[] => [p('a', text), { type: 'p', id: 'b', text, html: '<b>' + text + '</b>' }, { type: 'table', id: 'c', rows: [[text]], cellHtml: [['<b>' + text + '</b>']] }]
  const old = blocks('Ghế'.normalize('NFD')), next = blocks('Ghế')
  assert.equal(changeCount(diffBlocks(old, next)), 0)
  assert.deepEqual(diffBlocks(next, old).map(e => e.block), old)
  for (const [a, b] of [['Đỗ', 'Do'], ['ma', 'má'], ['\u2460', '1']] as const) assert.equal(changeCount(diffBlocks([p('a', a)], [p('a', b)])), 1)
  const code = (text: string): Block => ({ type: 'code', id: 'c', text })
  assert.deepEqual(kinds([code('ế')], [code('ế'.normalize('NFD'))]), ['removed', 'added'])
})

test('shared words retain both spellings between edits and across a formatting change', () => {
  const text = 'chiếc ghế', before = text.normalize('NFD')
  assert.deepEqual(diffWords('Một ' + before + ' cũ', 'Hai ' + text + ' mới')[2], { kind: 'same', text: ' chiếc ghế ', before: ' ' + before + ' ' })
  const [entry] = diffBlocks([p('a', before)], [{ id: 'a', type: 'p', text, html: '<b>' + text + '</b>' }])
  assert.ok(entry?.kind === 'changed')
  assert.deepEqual(entry.parts, [{ kind: 'same', text, before }])
})
