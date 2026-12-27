import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './safe-browser.mjs'

test('flags unguarded localStorage writes and allows try/catch or tryOr', () => {
  const bad = `export const save = (v: string) => localStorage.setItem('k', v)`
  const hits = scanSource('app/src/example.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /unguarded-storage/)

  const good = `
    export const a = (v: string) => { try { localStorage.setItem('k', v) } catch {} }
    export const b = (v: string) => tryOr(() => sessionStorage.removeItem(v))
  `
  assert.deepEqual(scanSource('app/src/example.ts', good), [])
})

test('flags unvetted dangerouslySetInnerHTML and innerHTML outside vetted sanitizers', () => {
  const bad = `
    export const A = ({ s }: { s: string }) => <div dangerouslySetInnerHTML={{ __html: s }} />
    export const B = (el: HTMLElement, s: string) => { el.innerHTML = s }
  `
  const hits = scanSource('app/src/pages/other.tsx', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /unvetted-html/)
  assert.match(hits[1], /unvetted-html/)
  assert.deepEqual(scanSource('app/src/design-system/icons/Icon.tsx', bad), [])
})

test('flags raw Date.parse subtraction inside sort comparators and allows || 0 fallback', () => {
  const bad = `export const order = (xs: { at: string }[]) => xs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))`
  const hits = scanSource('app/src/example.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /nan-date-sort/)

  const good = `export const order = (xs: { at: string }[]) => xs.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))`
  assert.deepEqual(scanSource('app/src/example.ts', good), [])
})
