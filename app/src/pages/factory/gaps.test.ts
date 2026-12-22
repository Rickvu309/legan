import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

test('the app works out what is not proved exactly as the server does', () => {
  const [app, server] = ['gaps.ts', '../../../../server/src/modules/factory/gaps.ts'].map(path => readFileSync(join(import.meta.dirname, path), 'utf8'))
  assert.equal(app, server)
})
