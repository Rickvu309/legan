import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { noteShaky, onceMore, onceMoreEach } from './retry-once.mjs'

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

const parts = { stories: r => r.stories, a11y: r => r.a11y }

test('each part of one render passes, fails or is shaky on its own, under its own lane', async () => {
  const run = counted([{ stories: '', a11y: 'color-contrast' }, { stories: 'console error', a11y: '' }])
  assert.deepEqual(await onceMoreEach(run.attempt, parts, on), { stories: { problem: '', shaky: null }, a11y: { problem: '', shaky: 'color-contrast' } })
  const twice = counted([{ stories: 'overflow', a11y: 'label' }, { stories: 'overflow 2', a11y: 'label 2' }])
  assert.deepEqual(await onceMoreEach(twice.attempt, parts, on), { stories: { problem: 'overflow', shaky: null }, a11y: { problem: 'label', shaky: null } })
  const once = counted([{ stories: '', a11y: '' }])
  assert.deepEqual(await onceMoreEach(once.attempt, parts, on), { stories: { problem: '', shaky: null }, a11y: { problem: '', shaky: null } })
  assert.equal(once.calls(), 1)
})

test('a part the first render never reached takes the second render, and stays unrun when neither reached it', async () => {
  const later = counted([{ stories: 'timed out' }, { stories: '', a11y: 'image-alt' }])
  assert.deepEqual(await onceMoreEach(later.attempt, parts, on), { stories: { problem: '', shaky: 'timed out' }, a11y: { problem: 'image-alt', shaky: null } })
  const never = counted([{ stories: 'play failed' }, { stories: 'play failed' }])
  assert.deepEqual(await onceMoreEach(never.attempt, parts, on), { stories: { problem: 'play failed', shaky: null }, a11y: { problem: undefined, shaky: null } })
  const alone = counted([{ a11y: undefined }, { a11y: 'label' }])
  assert.deepEqual(await onceMoreEach(alone.attempt, { a11y: parts.a11y }, on), { a11y: { problem: 'label', shaky: null } })
})

test('a failed part keeps its failure when the second render could not reach it, and nothing runs twice outside ci', async () => {
  const lost = counted([{ stories: '', a11y: 'label' }, { stories: 'play failed' }])
  assert.deepEqual(await onceMoreEach(lost.attempt, parts, on), { stories: { problem: '', shaky: null }, a11y: { problem: 'label', shaky: null } })
  const local = counted([{ stories: 'x', a11y: '' }, { stories: '', a11y: '' }])
  assert.deepEqual(await onceMoreEach(local.attempt, parts, {}), { stories: { problem: 'x', shaky: null }, a11y: { problem: '', shaky: null } })
  assert.equal(local.calls(), 1)
})
