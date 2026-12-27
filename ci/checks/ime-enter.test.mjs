import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './ime-enter.mjs'

test('flags e.isComposing directly on React JSX onKeyDown SyntheticEvent', () => {
  const bad = `export const Box = () => <input onKeyDown={e => { if (e.isComposing) return; if (e.key === 'Enter') save() }} />`
  const hits = scanSource('app/src/Box.tsx', bad)
  assert.ok(hits.some(hit => hit.includes('synth-is-composing')))
})

test('flags raw input and container-with-input onKeyDown Enter without IME guard', () => {
  const bad = `
    export const A = () => <input onKeyDown={e => { if (e.key === 'Enter') save() }} />
    export const B = () => <div onKeyDown={e => { if (e.key === 'Enter') submit() }}><Input /></div>
  `
  const hits = scanSource('app/src/Form.tsx', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /ime-enter-guard/)
  assert.match(hits[1], /ime-enter-guard/)
})

test('allows guarded onKeyDown and non-input container Enter handlers', () => {
  const good = `
    export const A = () => <input onKeyDown={e => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') save() }} />
    export const B = () => <div onKeyDown={e => { if (e.key === 'Enter') open() }}><button>Open</button></div>
    export const C = () => <div onKeyDown={e => { if (e.target === e.currentTarget && e.key === 'Enter') open() }}><Input /></div>
  `
  assert.deepEqual(scanSource('app/src/Good.tsx', good), [])
})
