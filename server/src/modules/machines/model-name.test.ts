import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelName } from './model-name.ts'

const { MODEL } = await import(new URL('../../../../runner/agents.mjs', import.meta.url).href) as { MODEL: RegExp }

test('the server and the runner agree on what a model name is', () => {
  const good = ['opus', 'gpt-6.2-sol', 'claude-opus-5-6', 'open-models/big-model:free', 'accounts/some/models/big-v3p1-405b', 'a'.repeat(100)]
  const bad = ['', '-m', '--yolo', '/etc/passwd', 'a//b', 'a/', '../a', 'a/../b', 'a/-b', 'a b', 'a\nb', 'a\\b', 'a'.repeat(101), 'opus\n']
  for (const name of good) assert.deepEqual([modelName.safeParse(name).success, MODEL.test(name)], [true, true], name)
  for (const name of bad) assert.deepEqual([modelName.safeParse(name).success, MODEL.test(name)], [false, false], JSON.stringify(name))
})
