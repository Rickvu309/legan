import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

test('the page, the sidebar and the agent work out one state of a blueprint', () => {
  const [app, server] = ['approval.ts', '../../../../server/src/modules/factory/approval.ts'].map(path => readFileSync(join(import.meta.dirname, path), 'utf8'))
  assert.equal(app, server)
})
