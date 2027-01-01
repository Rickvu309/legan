import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { holdsKey } from './keyShapes.ts'

const samples = JSON.parse(readFileSync(new URL('../../../../runner/fixtures/key-samples.json', import.meta.url), 'utf8')) as { parts: string[]; flag: boolean }[]

test('the Factory recognizes the same key shapes as the runner', () => {
  for (const { parts, flag } of samples) assert.equal(holdsKey(parts.join('')), flag, JSON.stringify(parts))
})
