import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCommands, keepFound, startAt } from './search.ts'

const rows = (...labels: string[]) => labels.map(label => ({ label }))
const found = (labels: string[], query: string) => findCommands(rows(...labels), query).map(item => item.label)
const start = (labels: string[], query: string) => {
  const list = findCommands(rows(...labels), query)
  return list[startAt(list, query)]?.label
}

test('a picker finds a Vietnamese name without its accents, however the name is stored or typed', () => {
  for (const form of ['NFC', 'NFD']) {
    const [letter, name] = ['Công văn'.normalize(form), 'Đỗ'.normalize(form)]
    assert.deepEqual(found([letter, name, 'Lê'], 'cong van'), [letter], form)
    assert.deepEqual(found([letter, name, 'Lê'], 'do'), [name], form)
    for (const typed of ['NFC', 'NFD']) assert.deepEqual(found([letter, name, 'Lê'], 'đỗ'.normalize(typed)), [name], `${form}, ${typed}`)
  }
})

test('the group and the keywords are searched without accents too', () => {
  const items = [{ label: 'One', group: 'Tài liệu' }, { label: 'Two', keywords: ['Báo giá'] }, { label: 'Three' }]
  assert.deepEqual(findCommands(items, 'tai lieu'), [items[0]])
  assert.deepEqual(findCommands(items, 'bao gia'), [items[1]])
})

test('an empty search keeps every row, and a word or a lone accent that occurs nowhere finds none', () => {
  assert.deepEqual(found(['Do', 'Đỗ'], ''), ['Do', 'Đỗ'])
  assert.deepEqual(found(['Do', 'Đỗ'], 'cong ty'), [])
  assert.deepEqual(found(['Do', 'Đỗ'], '\u0301'), [])
})

test('the highlight starts on the first row with the letters as typed, else on the first found', () => {
  assert.equal(start(['Do', 'Đỗ'], 'Đỗ'), 'Đỗ')
  assert.equal(start(['Do', 'Đỗ'.normalize('NFD')], 'Đỗ'), 'Đỗ'.normalize('NFD'))
  assert.equal(start(['Đỗ', 'Do'], 'do'), 'Do')
  assert.equal(start(['Đỗ', 'Đo'], 'do'), 'Đỗ')
  assert.equal(startAt(rows('Do', 'Đỗ'), ''), 0)
  assert.equal(startAt([], 'do'), 0)
})

test('a row its page found for the search keeps the highlight over the row that repeats the search', () => {
  const list = findCommands([{ label: 'Công văn', keywords: ['cong van'] }, { label: 'See all results for “cong van”' }], 'cong van')
  assert.equal(startAt(list, 'cong van'), 0)
})

const highlighted = (items: { label: string; keywords?: string[] }[], query: string) => {
  const kept = keepFound(items, query)
  const list = findCommands([...kept, { label: `See all results for “${query}”` }], query)
  assert.equal(list.length, items.length + 1, `every row its page found stays for ${query}`)
  assert.deepEqual(kept.flatMap((row, i) => row.starts ? [i] : []), [startAt(list, query)], `the marked row is the highlighted one for ${query}`)
  return list[startAt(list, query)]?.label
}

test('among the rows a page found itself, the highlight starts on the first with the letters as typed', () => {
  for (const form of ['NFC', 'NFD']) assert.equal(highlighted(rows('Do', 'Đỗ', 'Đỗ Lê'), 'Đỗ'.normalize(form)), 'Đỗ', form)
  assert.equal(highlighted([{ label: 'Do', keywords: ['Requirement'] }, { label: 'One', keywords: ['Báo giá Đỗ'] }], 'Đỗ'), 'One')
})

test('rows a page found itself stay in the list, and the first is highlighted when none has the letters as typed', () => {
  assert.equal(highlighted(rows('Do', 'Export'), 'Đỗ'), 'Do')
  for (const typed of ['do', 'Do']) assert.equal(highlighted(rows('Đỗ', 'Do'), typed), 'Đỗ', typed)
  assert.equal(highlighted(rows('Export', 'Reminder'), 'REQ 1'), 'Export')
})
