import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { readableAccounts } from './accounts.ts'
import { machines } from './index.ts'
import { accountsKey, sourceKey } from './sources.ts'

const MARK = 'c'.repeat(64)
const OTHER = 'd'.repeat(64)
const signIn = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: MARK, address: null, expiresAt: null }
const gateway = { ...signIn, method: 'oauth_token', plan: null, label: 'anything', fingerprint: null, address: { host: 'ai.example.net', custom: true } }
const read = (value: object) => {
  const account = readableAccounts([value])?.[0]
  if (!account) throw new Error('The account was not read.')
  return account
}
const sourceOn = (id: string, value: object, version = 1) => sourceKey({ id, version, agent: 'claude', mark: read(value).mark })

test('the same account or address on two computers is one source, and two addresses that look the same are two', () => {
  assert.equal(sourceOn('agac_1', signIn), sourceOn('agac_2', { ...signIn, fingerprint: 'b'.repeat(64) }))
  assert.equal(sourceOn('agac_1', gateway), sourceOn('agac_2', gateway))
  assert.notEqual(sourceOn('agac_1', signIn), sourceOn('agac_2', { ...signIn, mark: OTHER }))
  assert.equal(read(signIn).label, read({ ...signIn, mark: OTHER }).label)
})

test('a key, a token without an address, an unread mark and a sign-in from an old runner never match another computer', () => {
  const { mark: _mark, address: _address, ...old } = signIn
  for (const value of [old, { ...signIn, mark: null }, { ...signIn, mark: 'short' }, { ...gateway, address: null }, { ...gateway, address: { host: 'ai.example.net', custom: false } }, { ...gateway, method: 'api_key', address: null }, { ...gateway, method: 'third_party' }, { ...gateway, mark: null }]) {
    assert.equal(sourceOn('agac_1', value), 'agac_1/1', JSON.stringify(value))
    assert.notEqual(sourceOn('agac_1', value), sourceOn('agac_2', value))
  }
  assert.notEqual(sourceOn('agac_1', old), sourceOn('agac_1', old, 2))
})

test('a custom address is named as one, and an address without a token leaves the sign-in its own name', () => {
  assert.deepEqual([read(gateway).label, read(gateway).address], ['Custom address', { host: 'ai.example.net', custom: true }])
  const through = read({ ...signIn, address: { host: 'ai.example.net', custom: false } })
  assert.deepEqual([through.label, through.mark, through.address], ['m•••@e•••.com', MARK, { host: 'ai.example.net', custom: false }])
  assert.equal(read({ ...signIn, address: { host: 'ai.example.net/path?key=1', custom: false } }).address, null)
  for (const host of ['my_proxy:4000', '[fd00::1]:4000', 'mô-hình.example.net']) assert.equal(read({ ...gateway, address: { host, custom: true } }).address?.host, host)
  assert.equal(read({ ...signIn, address: { host: 'ai.example.net', custom: true } }).address?.custom, false)
})

test('every workspace has one random key of its own, also when two computers ask at once', async t => {
  const { platform } = await testApp([identity, workspace, machines])
  t.after(() => platform.close())
  const [mine, theirs] = [newId('acct'), newId('acct')]
  const asked = await Promise.all([accountsKey(platform.db, mine), accountsKey(platform.db, mine), accountsKey(platform.db, theirs)])
  assert.match(asked[0], /^[0-9a-f]{64}$/)
  assert.equal(asked[0], asked[1])
  assert.notEqual(asked[0], asked[2])
  assert.equal(await accountsKey(platform.db, mine), asked[0])
})
