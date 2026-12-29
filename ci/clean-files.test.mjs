import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { repo } from './checks/fixtures/repo.mjs'
import { check } from './checks/safe-browser.mjs'
import { localScans, scanCache } from './clean-files.mjs'

const enabled = { LEGAN_REUSE_SCANS: '1' }

test('only an identical clean file at the same path under the same rule can skip a local scan', t => {
  const files = repo({ 'rule.mjs': 'first' })
  t.after(files.cleanup)
  const rule = join(files.root, 'rule.mjs')
  const path = '.git/legan-scans.json'
  let calls = 0
  function visit(file, source) {
    calls++
    return source === 'bad' ? [file] : []
  }
  function another(file, source) {
    return visit(file, source)
  }
  const run = (file, source, scan = visit) => {
    const cache = localScans(files.root, enabled)
    const result = cache.wrap(rule, scan)(file, source)
    cache.save()
    return result
  }
  assert.deepEqual(run('a.ts', 'good'), [])
  assert.deepEqual(run('a.ts', 'good'), [])
  assert.equal(calls, 1)
  const saved = readFileSync(join(files.root, path), 'utf8')
  assert.doesNotMatch(saved, /a\.ts|good/)
  assert.deepEqual(run('b.ts', 'good'), [])
  assert.deepEqual(run('b.ts', 'good', another), [])
  files.write('rule.mjs', 'second')
  assert.deepEqual(run('b.ts', 'good', another), [])
  assert.equal(calls, 4)
  assert.deepEqual(run('b.ts', 'bad', another), ['b.ts'])
  assert.deepEqual(run('b.ts', 'bad', another), ['b.ts'])
  assert.equal(calls, 6)
  assert.deepEqual(JSON.parse(readFileSync(join(files.root, path), 'utf8')).clean, [])
  files.write('rule.mjs', 'first')
  files.write(path, JSON.stringify({ ...JSON.parse(saved), checksum: 'damaged' }))
  assert.deepEqual(run('a.ts', 'good'), [])
  files.write(path, '{')
  assert.deepEqual(run('a.ts', 'good'), [])
  assert.equal(calls, 8)
})

test('CI and fresh checks bypass reuse, and editing an unchanged path reruns the browser check', t => {
  const file = 'app/src/a.ts'
  const files = repo({ [file]: 'export const n = 1' })
  t.after(files.cleanup)
  for (const env of [{}, { LEGAN_REUSE_SCANS: '0' }, { ...enabled, CI: '1' }]) assert.equal(localScans(files.root, env), null)
  const run = () => {
    const cache = localScans(files.root, enabled)
    const result = check({ root: files.root, cache })
    cache.save()
    return result
  }
  assert.deepEqual(run(), [])
  assert.deepEqual(run(), [])
  files.write(file, "localStorage.setItem('a', 'b')")
  const expected = check({ root: files.root })
  assert.equal(expected.length, 1)
  assert.deepEqual(run(), expected)
  assert.deepEqual(run(), expected)
  files.write(file, 'export const n = 2')
  assert.deepEqual(run(), [])
})

test('separate cache files, extra version inputs, and worker scanCache merging stay isolated', t => {
  const files = repo({ 'rule.mjs': 'v1' })
  t.after(files.cleanup)
  const rule = join(files.root, 'rule.mjs')
  let calls = 0
  function visit() {
    calls++
    return []
  }
  const first = localScans(files.root, enabled, { name: 'legan-custom.json', extra: ['v1'] })
  const worker = scanCache(first.previous)
  worker.wrap(rule, visit)('a.ts', 'ok')
  for (const key of worker.clean) first.clean.add(key)
  first.save()
  const second = localScans(files.root, enabled, { name: 'legan-custom.json', extra: ['v1'] })
  second.wrap(rule, visit)('a.ts', 'ok')
  assert.equal(calls, 1)
  const changedExtra = localScans(files.root, enabled, { name: 'legan-custom.json', extra: ['v2'] })
  changedExtra.wrap(rule, visit)('a.ts', 'ok')
  assert.equal(calls, 2)
})
