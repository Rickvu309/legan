import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costsMoney } from './costs.ts'

const own = 'agac_one/1'
type Place = Parameters<typeof costsMoney>[0]
type Expects = Parameters<typeof costsMoney>[1][number]['expects']
const signIn = (method: string, address?: string | null): Expects => ({ method, fingerprint: null, mark: null, ...(address !== undefined && { address }) })
const hub = 'Desktop'

for (const [name, place, expects, costs] of [
  ['a key', { own, custom: { kind: 'key', model: null } }, undefined, true],
  ['a local model', { own, custom: { kind: 'local', model: 'qwen' } }, undefined, false],
  ['a teammate’s hub', { own, hub, guest: true }, undefined, true],
  ['an own hub when nobody says which account', { own, hub }, undefined, true],
  ['a key of the own hub', { own, hub, custom: { kind: 'key', model: null } }, undefined, true],
  ['a local model of the own hub', { own, hub, custom: { kind: 'local', model: null } }, undefined, false],
  ['a sign-in with a plan', { own }, signIn('claude.ai'), false],
  ['a sign-in with a plan at its usual address', { own }, signIn('claude.ai', null), false],
  ['a token of a plan', { own }, signIn('oauth_token'), false],
  ['a sign-in with an API key', { own }, signIn('api_key'), true],
  ['a sign-in that goes to another address', { own }, signIn('oauth_token', 'ai.example.net'), true],
  ['an account that can’t be read', { own }, undefined, true],
  ['an account that isn’t known', { own: 'agac_two/1' }, signIn('claude.ai'), true],
] as [string, Place, Expects, boolean][]) {
  test(`${name} ${costs ? 'costs' : 'doesn’t cost'} money`, () => assert.equal(costsMoney(place, [{ id: 'agac_one', version: 1, expects }]), costs))
}
