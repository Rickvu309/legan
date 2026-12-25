import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelName } from './model-name.ts'

test('a model name has parts divided by a slash, up to 100 characters, and never starts with a dash', () => {
  const good = ['opus', 'gpt-6.2-sol', 'claude-opus-5-6', 'open-models/big-model:free', 'accounts/some/models/big-v3p1-405b', 'a'.repeat(100)]
  const bad = ['', '-m', '--yolo', '/etc/passwd', 'a//b', 'a/', '../a', 'a/../b', 'a/-b', 'a b', 'a\nb', 'a\\b', 'a'.repeat(101), 'opus\n']
  for (const name of good) assert.equal(modelName.safeParse(name).success, true, name)
  for (const name of bad) assert.equal(modelName.safeParse(name).success, false, JSON.stringify(name))
})
