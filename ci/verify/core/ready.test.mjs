import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notReady } from './ready.mjs'

const server = ({ enabled = true, mayBuild = true, on = true, hubs = true, status = 200 } = {}) => async path => {
  if (path === '/factory') return { status, data: { enabled, mayBuild } }
  if (path === '/bot/state') return { status, data: { on } }
  assert.match(path, /^\/machines\/mach_0+\/hub\/usage\?from=/)
  return hubs ? { status: 404, data: { error: { code: 'computer_not_found' } } } : { status: 403, data: { error: { code: 'hub_closed' } } }
}

test('an account with everything on is ready', async () => {
  assert.deepEqual(await notReady(server()), [])
})

test('each thing that is off is named, all at once', async () => {
  assert.deepEqual(await notReady(server({ enabled: false })), ['the Factory is off in its settings'])
  assert.deepEqual(await notReady(server({ enabled: false, mayBuild: false, on: false, hubs: false })), ['the Factory is off in its settings', 'builds are not open for it', 'Bot is not open for it', 'hubs are not open for it'])
})

test('a signed-out page is an error of its own', async () => {
  await assert.rejects(notReady(server({ status: 401 })), /answered 401 to \/factory; is the page signed in/)
})
