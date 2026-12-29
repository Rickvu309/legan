import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import { setup, startWork } from './testing/documents.ts'

const twoPart = (text: string) => text.normalize('NFD')
const BOOK: DocumentBody = [
  { id: 'c1', type: 'h', text: twoPart('Kế hoạch tháng 1') },
  { id: 'c1p', type: 'p', text: twoPart('Nguyễn Thị Ánh đặt bàn ghế.'), html: twoPart('<b>Nguyễn Thị Ánh</b> đặt bàn ghế.'), by: 'lan' },
  { id: 'c1t', type: 'table', rows: [[twoPart('Mục'), twoPart('Số tiền')], [twoPart('Ghế'), '8.200.000 đ']] },
  { id: 'c1k', type: 'code', text: twoPart('tổng = 1') },
  { id: 'c2', type: 'h', text: 'Chi phí' },
  { id: 'c2p', type: 'p', text: 'Chưa có số.' },
]
const ANSWER = 'Tổng cộng 12.400.000 đ.'

test('chapters whose letters are stored in two parts keep their id, author and text when Legan changes another chapter', () => {
  const read = markdownToBlocks(blocksToMarkdown(BOOK).replace('Chưa có số.', ANSWER), { previous: BOOK, by: 'legan' })
  assert.ok(read.ok)
  assert.deepEqual(read.value.slice(0, -1), BOOK.slice(0, -1))
  assert.deepEqual(read.value.at(-1), { id: 'md1', type: 'p', text: ANSWER, by: 'legan' })
})

test('two equal lines, one stored in one part and one in two parts, both keep their place and their text', () => {
  const body: DocumentBody = [{ id: 'a', type: 'p', text: 'Đã trả tiền.'.normalize('NFC') }, { id: 'b', type: 'p', text: twoPart('Đã trả tiền.') }]
  const read = markdownToBlocks(blocksToMarkdown(body), { previous: body, by: 'legan' })
  assert.ok(read.ok)
  assert.deepEqual(read.value, body)
})

test('from saving to the end of the work, only the chapter Legan changed is marked as Legan’s', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'book', { type: 'doc', title: 'Sổ tay', body: [] })
  const { rev } = await s.doc(browser.accountId, 'book')
  await s.save(browser, 'book', { requestId: 'book-1', baseRev: rev, body: BOOK })
  const before = (await s.doc(browser.accountId, 'book')).data['body'] as DocumentBody
  assert.deepEqual(before.map(block => ('text' in block ? block.text : '')), BOOK.map(block => ('text' in block ? block.text : '')), 'saving keeps the letters as they came')

  await startWork(s, browser, { sessionId: 'ses-book', documentId: 'book', message: 'Viết phần chi phí.' })
  const spec = await runner.claim()
  await runner.finish(spec, { 'report.md': (await runner.input(spec, 'report.md')).replace('Chưa có số.', ANSWER) })
  const after = (await s.doc(browser.accountId, 'book')).data['body'] as DocumentBody
  assert.deepEqual(after.slice(0, -1), before.slice(0, -1))
  const last = after.at(-1)
  assert.ok(last?.type === 'p')
  assert.deepEqual([last.text, last.by], [ANSWER, 'legan'])
})

test('a stored paragraph with a leftover list number keeps its id, author and text when Legan changes another paragraph', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const left = { id: 'a', type: 'p', text: 'Tưới cây mỗi sáng.', html: '<b>Tưới cây</b> mỗi sáng.', by: 'lan' }
  await s.newDocument(browser, 'rules', { type: 'doc', title: 'Nội quy', body: [{ ...left, start: 2 }, { id: 'b', type: 'p', text: 'Chưa có số.' }] })
  const stored = (await s.doc(browser.accountId, 'rules')).data['body'] as Record<string, unknown>[]
  assert.equal(stored[0]!['start'], 2, 'the number is in the stored document')

  await startWork(s, browser, { sessionId: 'ses-rules', documentId: 'rules', message: 'Viết phần chi phí.' })
  const spec = await runner.claim()
  await runner.finish(spec, { 'report.md': (await runner.input(spec, 'report.md')).replace('Chưa có số.', ANSWER) })
  const [first, last] = (await s.doc(browser.accountId, 'rules')).data['body'] as Record<string, unknown>[]
  assert.deepEqual(first, left)
  assert.deepEqual([last!['text'], last!['by']], [ANSWER, 'legan'])
})
