import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MenuItem } from '../Menu.tsx'
import { findItems, firstMatch, isNamed, startingWith } from './search.ts'

const rows = (...labels: string[]): MenuItem[] => labels.map(label => ({ label }))
const found = (labels: string[], query: string) => findItems(rows(...labels), query).map(item => item.label)
const first = (labels: string[], query: string) => firstMatch(findItems(rows(...labels), query), query)?.label

test('a menu search without accents finds the Vietnamese name', () => {
  assert.deepEqual(found(['Công văn', 'Biên bản'], 'cong van'), ['Công văn'])
  assert.deepEqual(found(['Đỗ', 'Lê'], 'do'), ['Đỗ'])
  assert.deepEqual(found(['Đỗ', 'Lê'], 'DO'), ['Đỗ'])
})

test('a menu search with accents still finds the name', () => {
  assert.deepEqual(found(['Công văn', 'Biên bản'], 'công văn'), ['Công văn'])
  assert.deepEqual(found(['Đỗ', 'Lê'], 'đỗ'), ['Đỗ'])
})

test('a name is found however its accents are stored or typed', () => {
  for (const stored of ['NFC', 'NFD']) {
    const name = 'Công văn Đỗ'.normalize(stored)
    for (const query of ['cong van do', 'công văn đỗ'.normalize('NFC'), 'công văn đỗ'.normalize('NFD')]) {
      assert.deepEqual(found([name, 'Lê'], query), [name], `${stored}, ${JSON.stringify(query)}`)
    }
  }
})

test('a word that does not occur finds nothing', () => {
  assert.deepEqual(found(['Công văn', 'Đỗ'], 'cong ty'), [])
  assert.deepEqual(found(['Công văn', 'Đỗ'], 'to'), [])
})

test('the search reads searchText before the label, and leaves out headings and dividers', () => {
  const items: MenuItem[] = [{ header: 'Công văn' }, { separator: true }, { label: 'LEG', searchText: 'Công văn' }, { label: 'Công văn', searchText: 'LEG' }]
  assert.deepEqual(findItems(items, 'cong van'), [items[2]])
})

test('a lone accent finds nothing', () => {
  assert.deepEqual(found(['Công văn'.normalize('NFD'), 'Do'], '\u0301'), [])
})

test('the first letters jump to a name without its accents, and to the letters as typed first', () => {
  const jump = (labels: string[], letters: string) => startingWith(rows(...labels), letters)?.label
  assert.equal(jump(['Lê', 'Công văn'.normalize('NFD')], 'co'), 'Công văn'.normalize('NFD'))
  assert.equal(jump(['Lê', 'Đỗ'], 'd'), 'Đỗ')
  assert.equal(jump(['Đỗ', 'Do'], 'd'), 'Do')
  assert.equal(jump(['Do', 'Đỗ'], 'đ'), 'Đỗ')
  assert.equal(jump(['Do', 'Đỗ'], '\u0301'), undefined)
  assert.equal(jump(['Công văn'], 'van'), undefined)
})

test('found rows keep the order of the menu', () => {
  assert.deepEqual(found(['Đơn', 'Lê', 'Don', 'Đón'], 'đon'), ['Đơn', 'Don', 'Đón'])
})

test('the first row that holds the letters as typed is highlighted, else the first found', () => {
  assert.equal(first(['Do', 'Đỗ'], 'Đỗ'), 'Đỗ')
  assert.equal(first(['Do', 'Đỗ'.normalize('NFD')], 'Đỗ'.normalize('NFC')), 'Đỗ'.normalize('NFD'))
  assert.equal(first(['Đỗ', 'Do'], 'do'), 'Do')
  assert.equal(first(['Đỗ', 'Đo'], 'do'), 'Đỗ')
  assert.equal(firstMatch([{ label: 'Do', disabled: true }, { label: 'Đỗ' }], 'do')?.label, 'Đỗ')
  assert.equal(firstMatch([{ label: 'Do', disabled: true }], 'do'), undefined)
})

test('a new name that differs only by accents can still be created, the same name cannot', () => {
  const [name] = rows('Đỗ'.normalize('NFD'))
  assert.equal(isNamed(name!, 'do'), false)
  assert.equal(isNamed(name!, 'đỗ'.normalize('NFC')), true)
})
