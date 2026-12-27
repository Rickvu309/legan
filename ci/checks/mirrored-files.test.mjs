import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { comparePairs } from './mirrored-files.mjs'

test('passes when mirrored pairs match byte-for-byte and flags drift or missing half', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirrors-'))
  try {
    mkdirSync(join(dir, 'a'), { recursive: true })
    mkdirSync(join(dir, 'b'), { recursive: true })
    writeFileSync(join(dir, 'a/one.ts'), 'export const x = 1\n')
    writeFileSync(join(dir, 'b/one.ts'), 'export const x = 1\n')
    assert.deepEqual(comparePairs(dir, [['a/one.ts', 'b/one.ts']]), [])

    writeFileSync(join(dir, 'b/one.ts'), 'export const x = 2\n')
    const drift = comparePairs(dir, [['a/one.ts', 'b/one.ts']])
    assert.equal(drift.length, 1)
    assert.match(drift[0], /mirror-drift/)

    const missing = comparePairs(dir, [['a/one.ts', 'b/missing.ts']])
    assert.equal(missing.length, 1)
    assert.match(missing[0], /mirror-missing/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
