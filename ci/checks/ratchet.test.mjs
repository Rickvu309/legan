import assert from 'node:assert/strict'
import test from 'node:test'
import { baselineGrowth, scaledGrowth, todoGrowth } from './ratchet.mjs'

test('outtrue baseline may shrink or stay equal, never grow', () => {
  const before = JSON.stringify({ 'src/a.jsx': { 'outtrue/x': 3, 'outtrue/y': 1 } })
  assert.deepEqual(baselineGrowth(before, JSON.stringify({ 'src/a.jsx': { 'outtrue/x': 2 } })), [])
  assert.deepEqual(baselineGrowth(before, JSON.stringify({ 'src/a.jsx': { 'outtrue/x': 4, 'outtrue/z': 1 }, 'src/b.jsx': { 'outtrue/x': 1 } })), [
    'app/lint/outtrue-baseline.json: src/a.jsx outtrue/x grew from 3 to 4',
    'app/lint/outtrue-baseline.json: src/a.jsx outtrue/z grew from 0 to 1',
    'app/lint/outtrue-baseline.json: added new file src/b.jsx',
  ])
})

test('motion-todo.txt may shrink, never gain lines or duplicates', () => {
  const before = 'rule-a | src/a.css | x\nrule-b | src/b.css | y\n'
  assert.deepEqual(todoGrowth(before, 'rule-a | src/a.css | x\n'), [])
  assert.deepEqual(todoGrowth(before, `${before}rule-c | src/c.css | z\nrule-a | src/a.css | x\n`), [
    'app/scripts/motion-todo.txt: "rule-a | src/a.css | x" count grew from 1 to 2',
    'app/scripts/motion-todo.txt: added "rule-c | src/c.css | z"',
  ])
})

test('SCALED_ALLOWED may shrink, never gain entries including attribute selectors or non-literals', () => {
  const before = "export const SCALED_ALLOWED = ['.old']\n"
  assert.deepEqual(scaledGrowth(before, 'export const SCALED_ALLOWED = []\n'), [])
  assert.deepEqual(scaledGrowth(before, "export const SCALED_ALLOWED = ['.old', '[role=option]']\n"), [
    'app/scripts/scaled-text.mjs: added "[role=option]" to SCALED_ALLOWED',
  ])
  assert.deepEqual(scaledGrowth(before, "export const SCALED_ALLOWED = ['.new'.trim()]\n"), [
    'app/scripts/scaled-text.mjs: SCALED_ALLOWED must contain only plain string literals',
  ])
})
