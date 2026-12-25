import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { proofOf } from './caseLinks.ts'

test('the server and the app read the proof and the criteria of a test case the same way', () => {
  const [app, server] = ['caseLinks.ts', '../../../../server/src/modules/factory/caseLinks.ts'].map(path => readFileSync(join(import.meta.dirname, path), 'utf8'))
  assert.equal(app, server)
})

test('only the exact word reads as a command, and everything unknown is for a person', () => {
  assert.deepEqual(['command', 'picture', 'person'].map(proof => proofOf({ proof })), ['command', 'picture', 'person'])
  for (const proof of [undefined, null, '', 'Command', 'command ', 7, ['command'], { command: true }]) assert.equal(proofOf({ proof }), 'person')
})
