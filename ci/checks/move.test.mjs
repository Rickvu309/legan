import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { check } from './move.mjs'

test('TASK_MOVE or NEXT_ADDRESS in site/wrangler.jsonc is a problem, and its absence is not', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-move-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'site'))
  const write = vars => writeFileSync(join(root, 'site/wrangler.jsonc'), JSON.stringify({ vars }))
  write({ TASK_ORIGIN: 'https://task.legan.app' })
  assert.deepEqual(check({ root }), [])
  write({ TASK_ORIGIN: 'https://task.legan.app', TASK_MOVE: 'off' })
  assert.deepEqual(check({ root }), ['site/wrangler.jsonc names TASK_MOVE.'])
  write({ NEXT_ADDRESS: 'on' })
  assert.deepEqual(check({ root }), ['site/wrangler.jsonc names NEXT_ADDRESS.'])
})
