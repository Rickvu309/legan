import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { lintTargets } from './lint-scripts.mjs'

const ROOT = resolve(import.meta.dirname, '../..')

function withFixture(files, run) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-lint-scripts-'))
  try {
    mkdirSync(join(dir, 'app'), { recursive: true })
    symlinkSync(join(ROOT, 'app/node_modules'), join(dir, 'app/node_modules'))
    for (const [rel, body] of Object.entries(files)) {
      const full = join(dir, rel)
      mkdirSync(resolve(full, '..'), { recursive: true })
      writeFileSync(full, body)
    }
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('lint-scripts catches loose equality, missing radix, and dropped error cause in scripts', () => {
  const bad = withFixture({
    'ci/bad.mjs': `export function parse(x) {\n  if (x == 1) return parseInt(x)\n  try { return JSON.parse(x) } catch (err) { throw new Error('bad') }\n}\n`,
  }, dir => lintTargets(dir, ['ci'], join(ROOT, 'ci/oxlint-scripts.json')))
  assert.ok(bad.some(line => line.includes('eqeqeq')), bad.join('\n'))
  assert.ok(bad.some(line => line.includes('radix')), bad.join('\n'))
  assert.ok(bad.some(line => line.includes('preserve-caught-error')), bad.join('\n'))
})

test('lint-scripts allows smart null checks and clean error chaining', () => {
  const ok = withFixture({
    'ci/good.mjs': `export function parse(x) {\n  if (x == null) return 0\n  try { return parseInt(x, 10) } catch (err) { throw new Error('bad', { cause: err }) }\n}\n`,
  }, dir => lintTargets(dir, ['ci'], join(ROOT, 'ci/oxlint-scripts.json')))
  assert.deepEqual(ok, [])
})
