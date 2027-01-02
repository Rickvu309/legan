import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decision } from './join/decision.ts'
import { checkInvitations } from './join/notice.ts'
import { createAuthApi } from '../lib/remote/auth.ts'

const invitation = { id: 'open', workspace: 'Studio', role: 'Member', inviter: null, ends: '2027-01-01' }
const other = { ...invitation, id: 'other', workspace: 'Library', role: 'Admin', inviter: 'Sam' }
const inbox = (invitations: unknown[], name: string | null = null) => ({ name, invitations })

function server(status: number, data?: unknown) {
  const calls: unknown[] = []
  const api = createAuthApi({ base: '', fetch: async (url, init) => {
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
    assert.deepEqual(calls, [['GET', '/auth/invitations', 'acct_1', undefined, undefined]])
  }
})

test('setup can continue when invitations are closed or unreachable', async () => {
  assert.deepEqual(await server(404).api.list(), inbox([]))
  for (const status of [0, 503, 200]) assert.equal(await server(status).api.list(), null)
})

test('joining and declining name the invitation and signed-in person', async () => {
  const join = server(200, { status: 'accepted', workspace: { slug: 'studio' } })
  assert.deepEqual(await join.api.answer('open', { accept: true, name: 'Jo' }), { status: 'accepted', slug: 'studio' })
  assert.deepEqual(join.calls, [['POST', '/auth/invitations/open', 'acct_1', undefined, '{"accept":true,"name":"Jo"}']])
  const decline = server(200, { status: 'declined' })
  assert.deepEqual(await decline.api.answer('other', { accept: false }), { status: 'declined' })
  assert.deepEqual(decline.calls, [['POST', '/auth/invitations/other', 'acct_1', undefined, '{"accept":false}']])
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

test('the name is required, checked and cleaned before sending one decision', async () => {
  const { api, calls } = server(200, { status: 'accepted', workspace: { slug: 'studio' } })
  const send = decision(api.answer)
  for (const name of ['   ', 'a@b', 'x'.repeat(65)]) {
    const result = send('open', true, name)
    assert.ok(result && 'message' in result && result.message)
  }
  assert.equal(calls.length, 0)
  const first = send('open', true, '  Jo    Tran ')
  assert.equal(send('open', true, 'Jo'), undefined)
  assert.equal(send('open', false, ''), undefined)
  assert.deepEqual(await first, { status: 'accepted', slug: 'studio' })
  assert.equal(send('open', true, 'Jo'), undefined)
  assert.deepEqual(calls, [['POST', '/auth/invitations/open', 'acct_1', undefined, '{"accept":true,"name":"Jo Tran"}']])
})

test('the name limit applies to the same normalized text the workspace stores', async () => {
  const { api, calls } = server(200, { status: 'accepted', workspace: { slug: 'studio' } })
  const name = 'L'.repeat(63) + 'ê'
  const send = decision(api.answer)
  assert.deepEqual(await send('open', true, name.normalize('NFD')), { status: 'accepted', slug: 'studio' })
  assert.equal(calls.length, 1)
  assert.equal((calls[0] as string[])[4], JSON.stringify({ accept: true, name }))
})

test('declining needs no name and leaves the next invitation available', async () => {
  const { api, calls } = server(200, { status: 'declined' })
  const send = decision(api.answer)
  for (const id of ['open', 'other']) assert.deepEqual(await send(id, false, ''), { status: 'declined' })
  assert.equal(calls.length, 2)
})

test('only an accepted invitation with a workspace address can open a page', async () => {
  for (const slug of ['', '/other', 'bad/path']) {
    const { api } = server(200, { status: 'accepted', workspace: { slug } })
    assert.deepEqual(await api.answer('open', { accept: true, name: 'Jo' }), { status: 'failed' })
  }
})

test('only a session with an invitation asks once and shows one notice per start', async () => {
  const { api, calls } = server(200, inbox([invitation, other]))
  const notices: string[] = []
  const show = (message: string) => notices.push(message)
  await checkInvitations({}, api.list, show)
  assert.deepEqual([calls.length, notices], [0, []])
  await checkInvitations({ invited: true }, api.list, show)
  assert.deepEqual([calls.length, notices], [1, ['You have 2 invitations']])
  notices.pop()
  await checkInvitations({ invited: true }, api.list, show)
  assert.deepEqual([calls.length, notices], [2, ['You have 2 invitations']])
  notices.pop()
  await checkInvitations({ invited: true }, server(200, inbox([invitation])).api.list, show)
  assert.deepEqual(notices, [`You’re invited to ${invitation.workspace}`])
})

test('a busy workspace allows the same name to be submitted again', async () => {
  const { api, calls } = server(503, { error: { code: 'membership_busy' } })
  const send = decision(api.answer)
  assert.deepEqual(await send('open', true, 'Jo'), { status: 'busy' })
  assert.deepEqual(await send('open', true, 'Jo'), { status: 'busy' })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  assert.deepEqual(await send('open', false, ''), { status: 'failed' })
  assert.deepEqual(await server(503).api.answer('open', { accept: true, name: 'Jo' }), { status: 'failed' })
})
