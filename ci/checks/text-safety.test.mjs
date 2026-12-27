import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './text-safety.mjs'

test('flags NFD/NFKD mark stripping that forgets Vietnamese đ/Đ', () => {
  const bad = `export const plain = (s: string) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase()`
  const hits = scanSource('app/src/example.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /nfd-folds-d/)
})

test('allows NFD/NFKD mark stripping when đ/Đ is folded', () => {
  const good = `export const plain = (s: string) => s.normalize('NFD').replace(/\\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()`
  assert.deepEqual(scanSource('app/src/example.ts', good), [])
})

test('flags raw UTF-16 slice before ellipsis in + and template literals', () => {
  const bad = `
    export const a = (text: string) => text.slice(0, 40).trimEnd() + '…'
    export const b = (text: string) => \`\${text.substring(0, 20)}...\`
  `
  const hits = scanSource('app/src/example.ts', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /surrogate-safe-slice/)
  assert.match(hits[1], /surrogate-safe-slice/)
})

test('allows surrogate-safe truncation via toWellFormed, spread arrays, space index, or cutText', () => {
  const good = `
    export const a = (text: string) => text.slice(0, 40).toWellFormed().trimEnd() + '…'
    export const b = (text: string) => [...text].slice(0, 40).join('') + '…'
    export const c = (text: string) => cutText(text, 40)
    export const d = (text: string) => { const space = text.lastIndexOf(' '); return text.slice(0, space) + '…' }
  `
  assert.deepEqual(scanSource('app/src/example.ts', good), [])
})
