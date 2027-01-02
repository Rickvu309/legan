import { test } from 'node:test'
import assert from 'node:assert/strict'
import { databaseChanges, serverSettings, startOptions } from './legan.mjs'

const through = options => startOptions(JSON.parse(JSON.stringify(options)))

test('a stack with invitations opens them and giving members the software factory for everyone and lifts the one-member rule', () => {
  assert.equal(serverSettings(through({ invitations: true })).INVITES_OPEN_FOR, 'all')
  assert.equal(serverSettings(through({ invitations: true })).FACTORY_MEMBERS_FOR, 'all')
  const [change, ...more] = databaseChanges({ invitations: true })
  assert.deepEqual(more, [])
  assert.match(change, /drop constraint if exists identity_members_one_per_workspace$/)
})

test('every other stack keeps invitations and the software factory for members closed and the database as migrated', () => {
  for (const options of [{}, { invitations: false }, { twoAddresses: true }, { switches: ['bot', 'hub', 'grok'] }]) {
    assert.ok(!Object.hasOwn(serverSettings(through(options)), 'INVITES_OPEN_FOR'), JSON.stringify(options))
    assert.ok(!Object.hasOwn(serverSettings(through(options)), 'FACTORY_MEMBERS_FOR'), JSON.stringify(options))
    assert.deepEqual(databaseChanges(options), [])
  }
})

test('the other options of a stack reach the server as before', () => {
  assert.deepEqual(through({ port: 4100, twoAddresses: true, invitations: true, switches: ['hub'] }), { sitePort: 4100, twoAddresses: true, invitations: true, switches: ['hub'] })
  assert.deepEqual(serverSettings({ builders: 'acct_a', bots: 'acct_b', switches: ['hub'] }), { FACTORY_BUILDERS: 'acct_a', BOT_THREAD: 'list', BOT_THREAD_ACCOUNTS: 'acct_b', HUB: 'on', LEGAN_LOOPBACK_PROXIES: 'on' })
  assert.equal(serverSettings({ switches: ['office-closed'] }).OFFICE, 'off')
  assert.equal(serverSettings({ apps: { task: 'https://task.legan.localhost' } }).LEGAN_LOOPBACK_PROXIES, 'off')
})
