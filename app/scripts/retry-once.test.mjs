import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { noteShaky, onceMore } from './retry-once.mjs'

const counted = outcomes => {
  let calls = 0
  return { attempt: async () => outcomes[calls++], calls: () => calls }
}
const failed = r => !r.ok
const on = { LEGAN_SHAKY_FILE: '/tmp/never-written.jsonl' }

test('a pass runs once and is not shaky', async () => {
  const run = counted([{ ok: true }])
  assert.deepEqual(await onceMore(run.attempt, failed, on), { result: { ok: true }, shaky: null })
  assert.equal(run.calls(), 1)
})

test('a failure then a pass is shaky and keeps the first failure', async () => {
  const run = counted([{ ok: false, error: 'first' }, { ok: true }])
  assert.deepEqual(await onceMore(run.attempt, failed, on), { result: { ok: true }, shaky: { ok: false, error: 'first' } })
})

test('two failures stay a failure, with the first failure shown', async () => {
  const run = counted([{ ok: false, error: 'first' }, { ok: false, error: 'second' }])
  assert.deepEqual(await onceMore(run.attempt, failed, on), { result: { ok: false, error: 'first' }, shaky: null })
  assert.equal(run.calls(), 2)
})

test('a first attempt left to another lane never hides a failure the second attempt found', async () => {
  const run = counted([{ owned: 'play failed' }, { ok: false, error: 'image-alt' }])
  assert.deepEqual(await onceMore(run.attempt, r => r.owned || !r.ok, on), { result: { ok: false, error: 'image-alt' }, shaky: null })
})

test('outside the ci workflow nothing runs twice', async () => {
  const run = counted([{ ok: false }, { ok: true }])
  assert.deepEqual(await onceMore(run.attempt, failed, {}), { result: { ok: false }, shaky: null })
  assert.equal(run.calls(), 1)
})

test('a shaky entry is written as one line with its first failing line', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'shaky-')), 'deep', 'shaky.jsonl')
  noteShaky({ lane: 'a11y', name: 'pages--work', files: ['app/src/pages/Work.stories.jsx'], error: 'color-contrast (1)\n  more' }, { LEGAN_SHAKY_FILE: file })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { lane: 'a11y', name: 'pages--work', files: ['app/src/pages/Work.stories.jsx'], error: 'color-contrast (1)' })
})
