import test from 'node:test'
import assert from 'node:assert/strict'
import { addressOf, isPlain, paneAt } from './pane.ts'

test('every pane has an address that opens it again, and any other address opens none', () => {
  for (const pane of [null, 'work', 'settings', 'search'] as const) assert.equal(paneAt(Object.fromEntries(new URL(addressOf(pane), 'http://a').searchParams)), pane)
  assert.equal(paneAt({ open: 'chats' }), null)
})

test('only the bare address of Bot is plain', () => {
  const at = (path: string, query = {}) => isPlain({ path, query })
  assert.equal(at('/bot'), true)
  assert.deepEqual([at('/bot', { open: 'work' }), at('/bot', { open: 'chats' }), at('/bot', { entry: 'ent_1' }), at('/bot/email'), at('/bot/telegram')], [false, false, false, false, false])
})
