import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, ComputerAudienceFacts } from '../../../../shared/index.ts'
import { credentialKind, mayUseComputerCredential, type CredentialKind } from './credential.ts'

test('a plan follows its person and a key or local model follows the computer audience', () => {
  const audience: ComputerAudienceFacts = {
    kind: 'team', workspace: 'owner', roles: { owner: 'Owner', teammate: 'Member', colleague: 'Member', guest: 'Guest' },
    team: { access: 'invite', members: ['mv', 'teammate', 'guest'] },
  }
  const computer = { owner: 'owner', audience }
  const cases: readonly [AgentId, string | null, CredentialKind | undefined, CredentialKind][] = [
    ['claude', 'claude.ai', undefined, 'personal'],
    ['codex', 'chatgpt', undefined, 'personal'],
    ['claude', 'unread', undefined, 'personal'],
    ['claude', 'oauth_token', undefined, 'personal'],
    ['claude', 'third_party', undefined, 'personal'],
    ['codex', 'own_provider', undefined, 'personal'],
    ['codex', null, undefined, 'personal'],
    ['claude', 'api_key', undefined, 'key'],
    ['claude', 'api_key_helper', undefined, 'key'],
    ['codex', null, 'local', 'local'],
    ['grok', 'grok.com', undefined, 'personal'],
    ['grok', 'api_key', undefined, 'personal'],
  ]
  for (const [agent, method, source, expected] of cases) {
    const kind = credentialKind(agent, method === null ? null : { method }, source)
    assert.equal(kind, expected)
    const allowed = ['owner', 'teammate', 'colleague', 'guest', 'stranger'].filter(person => mayUseComputerCredential(computer, person, kind))
    assert.deepEqual(allowed, kind === 'personal' ? ['owner'] : ['owner', 'teammate'])
  }
  assert.equal(credentialKind('claude', { method: 'api_key', unreported: true }), 'personal')
})

test('the Owner can use a kept computer’s key after its plan holder leaves', () => {
  const audience: ComputerAudienceFacts = { kind: 'workspace', workspace: 'owner', team: null, roles: { owner: 'Owner', teammate: 'Member' } }
  const computer = { owner: 'owner', planPerson: 'departed', audience }
  assert.equal(mayUseComputerCredential(computer, 'owner', 'key'), true)
  for (const person of ['owner', 'teammate', 'departed']) {
    assert.equal(mayUseComputerCredential(computer, person, 'personal'), false)
  }
})
