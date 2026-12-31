import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePlace } from '../../../../shared/index.ts'
import { costsMoney } from './costs.ts'

const place = (more: Partial<SourcePlace>): SourcePlace => ({ source: 'claude/mark/m', own: 'acct_1/1', agent: 'claude', label: 'Claude account', machine: 'desk', machineName: 'Desk', owner: 'acct_1', state: 'ready', on: true, shares: false, ...more })
const signIn = (method: string | null, id = 'acct_1', elsewhere: string | null = null) => ({ id, version: 1, expects: method && { method }, elsewhere }) as never
const custom = (kind: 'key' | 'local') => place({ custom: { kind, model: null } })
const hub = (more: Partial<SourcePlace> = {}) => place({ hub: 'Desktop', ...more })

const CASES: [string, SourcePlace, never[], boolean][] = [
  ['an account with a plan', place({}), [signIn('claude.ai')], false],
  ['a token of a plan', place({}), [signIn('oauth_token')], false],
  ['a token of a plan that sends its work to another address', place({}), [signIn('oauth_token', 'acct_1', 'ai.example.net')], true],
  ['an account with a plan that sends its work to another address', place({}), [signIn('chatgpt', 'acct_1', 'ai.example.net')], true],
  ['an API key as the sign-in', place({}), [signIn('api_key')], true],
  ['an API key after another account with a plan', place({}), [signIn('claude.ai', 'acct_2'), signIn('api_key')], true],
  ['an account that can’t be read', place({}), [signIn(null)], true],
  ['an account that isn’t known', place({}), [], true],
  ['an address with a key', custom('key'), [], true],
  ['an address on the person’s own computer', custom('local'), [], false],
  ['the own hub with a key', hub({ hubRuns: 'key' }), [], true],
  ['the own hub with an AI on the own computer', hub({ hubRuns: 'local' }), [], false],
  ['the own hub before anything is known of it', hub(), [], true],
  ['a local AI chosen on the own hub, which also has a key', hub({ hubRuns: 'key', custom: { kind: 'local', model: null } }), [], false],
  ['a key chosen on the own hub, which also has a local AI', hub({ hubRuns: 'local', custom: { kind: 'key', model: null } }), [], true],
  ['the hub of another person', hub({ hubRuns: 'local', guest: true }), [], true],
]
for (const [name, at, signIns, pays] of CASES) test(`${name} ${pays ? 'costs money' : 'costs nothing'}`, () => assert.equal(costsMoney(at, signIns), pays))
