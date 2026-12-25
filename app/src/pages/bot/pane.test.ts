import test from 'node:test'
import assert from 'node:assert/strict'
import { addressOf, paneAt } from './pane.ts'

test('every pane has an address that opens it again, and any other address opens none', () => {
  for (const pane of [null, 'work', 'settings', 'search'] as const) assert.equal(paneAt(Object.fromEntries(new URL(addressOf(pane), 'http://a').searchParams)), pane)
  assert.equal(paneAt({ open: 'chats' }), null)
})
