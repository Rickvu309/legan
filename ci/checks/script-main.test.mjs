import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './script-main.mjs'

test('flags exporting scripts that invoke main() or process.exit() unguarded at top level', () => {
  const bad = `
    export function helper() { return 1 }
    async function main() {}
    main().catch(err => { console.error(err); process.exit(1) })
  `
  const hits = scanSource('ci/tool.mjs', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /script-top-level-side-effect/)
})

test('allows guarded entrypoints and non-exporting standalone scripts', () => {
  const guarded = `
    export function helper() { return 1 }
    if (import.meta.main) main()
  `
  const standalone = `
    async function main() {}
    main()
  `
  assert.deepEqual(scanSource('ci/tool.mjs', guarded), [])
  assert.deepEqual(scanSource('ci/tool.mjs', standalone), [])
})
