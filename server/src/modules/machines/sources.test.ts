import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { readableAccounts } from './accounts.ts'
import { machines } from './index.ts'
import { MARKS_FROM } from './install.ts'
import { accountsKey, sourceFacts, sourceKey, type SignInFacts } from './sources.ts'
import type { Computer } from './store.ts'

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
  assert.equal(read({ ...signIn, address: { host: 'ai.example.net/path?key=1', custom: false } }).address, undefined, 'an address that can’t be read is not known')
  assert.equal(read({ ...signIn, address: null }).address, null)
  for (const host of ['my_proxy:4000', '[fd00::1]:4000', 'mô-hình.example.net']) assert.equal(read({ ...gateway, address: { host, custom: true } }).address?.host, host)
  assert.equal(read({ ...signIn, address: { host: 'ai.example.net', custom: true } }).address?.custom, false)
})

const computer = (over: Partial<Computer> = {}): Computer => ({ id: newId('mach'), name: 'Desk', status: 'online', agents: [{ id: 'claude', version: '2.1.347', problem: null }], ...over }) as Computer
const facts = (over: Partial<SignInFacts> = {}): SignInFacts => ({ id: 'agac_1', version: 2, machine: '', agent: 'claude', mark: MARK, label: 'm•••@e•••.com', on: true, refusal: null, buildRefusal: null, ...over })
const stateOf = (on: Computer, over: Partial<SignInFacts> = {}) => sourceFacts([on], [facts({ machine: on.id, ...over })]).places[0]?.state

test('a place says the first thing that stops work there, from the computer to the program to the sign-in', () => {
  const agent = (problem: string | null) => computer({ agents: [{ id: 'claude', version: '2.1.347', problem }] } as Partial<Computer>)
  assert.equal(stateOf(computer()), 'ready')
  assert.equal(stateOf(computer({ status: 'offline' }), { refusal: 'account_expired' }), 'offline')
  assert.equal(stateOf(computer({ pausedAt: '2026-12-24T00:00:00.000Z' })), 'paused')
  assert.equal(stateOf(computer({ agents: [] })), 'agent_missing')
  assert.equal(stateOf(agent('outdated'), { refusal: 'account_expired' }), 'agent_outdated')
  assert.equal(stateOf(agent('sandbox')), 'agent_not_ready')
  assert.equal(stateOf(agent('signed_out')), 'signed_out')
  assert.equal(stateOf(agent('signed_out'), { refusal: 'account_disconnected' }), 'disconnected')
  assert.equal(stateOf(computer(), { refusal: 'account_expired' }), 'expired')
  assert.equal(stateOf(computer(), { refusal: 'account_changed' }), 'changed')
})

test('an account that was refused once stops builds only', () => {
  const on = computer()
  const [place] = sourceFacts([on], [facts({ machine: on.id, buildRefusal: 'account_expired' })]).places
  assert.deepEqual([place?.state, place?.buildState], ['ready', 'expired'])
})

const unmarked = (runnerVersion: string | null, over: Partial<SignInFacts> = {}) => {
  const on = computer({ runnerVersion })
  return sourceFacts([on], [facts({ machine: on.id, mark: null, ...over })]).places[0]?.unmarked ?? false
}

test('a masked sign-in without a mark counts as unmarked only while its runner is too old to send one', () => {
  assert.equal(MARKS_FROM, '0.2.41')
  assert.deepEqual([unmarked('0.2.10'), unmarked(null), unmarked(MARKS_FROM)], [true, true, false])
  assert.equal(unmarked('0.2.10', { mark: MARK }), false)
  assert.equal(unmarked('0.2.10', { label: 'API key' }), false)
})

test('places come in the order of the computers, whatever order the sign-ins are read in', () => {
  const [desk, laptop] = [computer(), computer()]
  const signIns = [facts({ id: 'agac_a', machine: laptop.id }), facts({ id: 'agac_b', machine: desk.id })]
  for (const order of [signIns, signIns.toReversed()]) assert.deepEqual(sourceFacts([desk, laptop], order).places.map(p => p.own), ['agac_b/2', 'agac_a/2'])
})

test('places carry both keys, and a sign-in on a computer that is gone is no place', () => {
  const on = computer({ repos: [{ key: 'a/b' }, { key: 'c/d', problem: 'missing' }] } as Partial<Computer>)
  const { places, computers } = sourceFacts([on], [facts({ machine: on.id }), facts({ id: 'agac_2', machine: 'mach_gone' })])
  assert.deepEqual(places.map(p => [p.source, p.own, p.machineName]), [[`claude/mark/${MARK}`, 'agac_1/2', 'Desk']])
  assert.deepEqual(computers.map(c => c.repositories), [['a/b']])
})

const checks = (...agents: object[]) => sourceFacts([computer({ id: 'mach_1', owner: 'acct_1', agents } as unknown as Partial<Computer>)], []).computers

test('a computer says which agents it still checks, and nothing at all when it checks none', () => {
  const [claude, codex, grok] = ['claude', 'codex', 'grok'].map(id => (problem: string | null) => ({ id, version: '1.0.0', problem }))
  const plain = { id: 'mach_1', name: 'Desk', owner: 'acct_1', state: 'ready', repositories: [] }
  assert.deepEqual(checks(claude!('unchecked'), codex!(null), grok!('unchecked')), [{ ...plain, checking: ['claude', 'grok'] }])
  for (const problem of [null, 'missing', 'outdated', 'sandbox']) assert.equal(JSON.stringify(checks(claude!(null), grok!(problem))), JSON.stringify([plain]), String(problem))
})

test('a computer says which agents it reported as signed out, and nothing at all when it reported none', () => {
  const [claude, codex, grok] = ['claude', 'codex', 'grok'].map(id => (problem: string | null) => ({ id, version: '1.0.0', problem }))
  assert.deepEqual(checks(claude!('signed_out'), codex!(null), grok!('signed_out'))[0]?.signedOut, ['claude', 'grok'])
  for (const problem of [null, 'missing', 'unchecked', 'outdated', 'sandbox']) assert.equal(checks(claude!(null), grok!(problem))[0]?.signedOut, undefined, String(problem))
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
