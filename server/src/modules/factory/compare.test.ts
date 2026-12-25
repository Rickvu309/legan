import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { applyChange } from './changes.ts'
import { diffItems } from './diff.ts'
import { changesBetween, type SpecText } from './suggestions.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const kept = (old: string) => old || 'fresh'
const text = (body: Block[]): SpecText => ({ title: 'Nhắc việc', body, criteria: [] })
const words = (body: readonly Block[]) => body.map(block => ('text' in block ? block.text : ''))

const BEFORE: Block[] = [
  p('intro', 'Khách hàng quên hạn nộp hồ sơ mỗi tháng.'),
  { id: 'head', type: 'h', text: 'How it works' },
  p('mail', 'A reminder goes out by email three days before the deadline.'),
  { id: 'plan', type: 'table', rows: [['Day', 'Message'], ['Monday', 'First reminder']] },
  p('empty', ''),
  p('end', 'Nothing else changes for the client.'),
]

test('a rewritten paragraph is matched with the one it shares most words with, of the same kind, and the rest is added or removed', () => {
  const after: Block[] = [
    p('n1', 'KHÁCH HÀNG quên hạn nộp hồ sơ, và gọi điện mỗi tháng.'),
    p('n2', 'A reminder goes out by text message three days before the deadline.'),
    { id: 'n3', type: 'table', rows: [['Day', 'Message'], ['Monday', 'Second reminder']] },
    p('n4', 'Something new that was never said.'),
    p('end', 'Nothing else changes for the client.'),
  ]
  assert.deepEqual(diffItems(BEFORE, after, kept).map(({ before, after: next, follows }) => [before?.id ?? null, next?.id ?? null, follows]), [
    ['head', null, null], ['empty', null, null], ['intro', 'intro', null], ['mail', 'mail', null], ['plan', 'plan', null], [null, 'n4', 'plan'],
  ])
})

test('a text that was pasted anew takes every change, and one that was pasted twice takes none', () => {
  const written = BEFORE.map(block => ('text' in block && block.text ? { ...block, text: `${block.text} Every time.` } : block)) as Block[]
  const changes = changesBetween(text(BEFORE), { title: 'Nhắc việc', body: written, criteria: null }, [])
  assert.equal(changes.length, 4)
  const pasted = BEFORE.map((block, i) => ({ ...block, id: `pasted-${i}` }))
  const applied = changes.reduce((now, change) => applyChange(now, change, changes).value, text(pasted))
  assert.deepEqual([words(applied.body), applied.body.map(block => block.id)], [words(written), pasted.map(block => block.id)])
  const twice = text([...pasted, ...pasted.map(block => ({ ...block, id: `${block.id}-again` }))])
  assert.deepEqual(changes.map(change => applyChange(twice, change, changes).fit), ['stale', 'stale', 'stale', 'stale'])
})

test('added paragraphs find their place through the ones they follow, whichever is accepted first', () => {
  const added = ['One.', 'Two.', 'Three.'].map((line, i) => p(`new-${i}`, line))
  const changes = changesBetween(text(BEFORE), { title: 'Nhắc việc', body: [...BEFORE.slice(0, 2), ...added, ...BEFORE.slice(2)], criteria: null }, [])
  const last = applyChange(text(BEFORE), changes[2]!, changes)
  assert.deepEqual([last.fit, words(last.value.body).slice(1, 4)], ['fits', ['How it works', 'Three.', 'A reminder goes out by email three days before the deadline.']])
  const without = text(BEFORE.filter(block => block.id !== 'head'))
  assert.deepEqual(changes.map(change => applyChange(without, change, changes).fit), ['stale', 'stale', 'stale'])
})
