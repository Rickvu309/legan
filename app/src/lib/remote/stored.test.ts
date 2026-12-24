import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const loads = (file: string) => [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/^(?:import|export) (?!type ).*? from '([^']+)'/gm)].map(([, from]) => from)

test('reading what is stored loads nothing of sync', () => {
  assert.deepEqual(loads('./stored.ts'), ['./device.ts'])
  assert.deepEqual(loads('./device.ts'), [])
})
