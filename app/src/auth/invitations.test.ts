import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAuthApi } from '../lib/remote/auth.ts'

const invitation = { id: 'open', workspace: 'Studio', role: 'Member', inviter: null, ends: '2027-01-01' }
const other = { ...invitation, id: 'other', workspace: 'Library', role: 'Admin', inviter: 'Sam' }
const inbox = (invitations: unknown[], name: string | null = null) => ({ name, invitations })

function server(status: number, data?: unknown) {
  const calls: unknown[] = []
  const api = createAuthApi({ fetch: async (url, init) => {
    calls.push([init.method, url, init.headers['x-legan-account'], init.headers['x-legan-workspace'], init.body])
    if (!status) throw new Error()
    return { status, ok: status === 200, json: async () => data, headers: { get: () => null } }
  } })
  return { calls, api: api.invitations('acct_1') }
}

test('setup reads no invitations, one or several for the signed-in person', async () => {
  for (const data of [inbox([]), inbox([invitation]), inbox([invitation, other], 'Jo')]) {
    const { calls, api } = server(200, data)
    assert.deepEqual(await api.list(), data)
    assert.deepEqual(calls, [['GET', '/api/auth/invitations', 'acct_1', undefined, undefined]])
  }
})

test('setup can continue when invitations are closed or unreachable', async () => {
  assert.deepEqual(await server(404).api.list(), inbox([]))
  for (const status of [0, 503, 200]) assert.equal(await server(status).api.list(), null)
})

test('joining and declining name the invitation and signed-in person', async () => {
  const join = server(200, { status: 'accepted', workspace: { slug: 'studio' } })
  assert.deepEqual(await join.api.answer('open', { accept: true, name: 'Jo' }), { status: 'accepted', slug: 'studio' })
  assert.deepEqual(join.calls, [['POST', '/api/auth/invitations/open', 'acct_1', undefined, '{"accept":true,"name":"Jo"}']])
  const decline = server(200, { status: 'declined' })
  assert.deepEqual(await decline.api.answer('other', { accept: false }), { status: 'declined' })
  assert.deepEqual(decline.calls, [['POST', '/api/auth/invitations/other', 'acct_1', undefined, '{"accept":false}']])
})

test('an ended invitation has one answer and a name refusal keeps its message', async () => {
  const join = { accept: true, name: 'Jo' } as const
  const ended = server(404).api
  for (const decision of [join, { accept: false }] as const) assert.deepEqual(await ended.answer('open', decision), { status: 'ended' })
  const refused = server(400, { error: { code: 'invalid_name', message: 'Choose a name.' } })
  assert.deepEqual(await refused.api.answer('open', join), { status: 'invalid', message: 'Choose a name.' })
  assert.deepEqual(await server(0).api.answer('open', join), { status: 'failed' })
})

test('sign-in can resume when the session ends during an invitation', async () => {
  const { api } = server(401)
  assert.equal(await api.list(), 'expired')
  assert.deepEqual(await api.answer('open', { accept: false }), { status: 'expired' })
})
