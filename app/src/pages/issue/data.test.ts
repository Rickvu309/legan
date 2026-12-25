import assert from 'node:assert/strict'
import { test } from 'node:test'

test('a page hears of files another tab sent from its start, before a comment box opens', async t => {
  const opened: string[] = []
  const own = globalThis.BroadcastChannel
  t.after(() => { globalThis.BroadcastChannel = own })
  globalThis.BroadcastChannel = class { constructor(name: string) { opened.push(name) } postMessage() {} } as unknown as typeof BroadcastChannel
  await import('./data.ts')
  assert.deepEqual(opened, ['legan.files'])
})
