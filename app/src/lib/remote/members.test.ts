import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMembers } from './members.ts'
import { naming } from './workspaces.ts'

const page = { person: 'person', workspace: 'workspace' }
const address = 'colleague@example.test'
const path = '/api/members/invitations'

test('invitations name the workspace and account for each request', async () => {
  const calls: unknown[] = []
  const invitation = { id: 'a/b', address, role: 'Admin', inviter: null, sent: '2026-01-01', ends: '2026-01-15' }
  const replies = [{ invitations: [invitation] }, { status: 'sent' }, { status: 'withdrawn' }]
  const members = createMembers(naming(page, async (url, init) => {
    const headers = new Headers(init.headers)
    assert.equal(headers.get('x-legan-account'), page.person)
    assert.equal(headers.get('x-legan-workspace'), page.workspace)
    assert.equal(init.cache, 'no-store')
    assert.equal(init.credentials, 'same-origin')
    assert.equal(new Headers(init.headers).get('content-type'), init.method === 'GET' ? null : 'application/json')
    calls.push([init.method, url, init.body && JSON.parse(String(init.body))])
    return Response.json(replies.shift())
  }), assert.fail)
  assert.deepEqual(await members.pending(), [invitation])
  assert.deepEqual(await members.invite(address, 'Admin'), { status: 'sent' })
  await members.withdraw(invitation.id)
  assert.deepEqual(calls, [['GET', path, undefined], ['POST', path, { address, role: 'Admin' }], ['DELETE', path + '/a%2Fb', undefined]])
})

test('the wait for another invitation comes from the server', async () => {
  const members = createMembers(async () => Response.json({ error: { code: 'auth_rate_limited' } }, { status: 429, headers: { 'retry-after': '72' } }), assert.fail)
  assert.deepEqual(await members.invite(address, 'Member'), { status: 'wait', retryAfter: 72 })
})

test('listing and withdrawing invitations preserve the refusal status', async () => {
  for (const status of [403, 404]) {
    const members = createMembers(async () => Response.json({ error: { code: 'refused' } }, { status }), assert.fail)
    await assert.rejects(members.pending(), { status })
    await assert.rejects(members.withdraw('one'), { status })
  }
})

test('the first invitation sends the confirmed name and returns the server’s name guidance', async () => {
  const members = createMembers(async (url, init) => {
    assert.equal(url, path)
    assert.deepEqual(JSON.parse(String(init.body)), { address, role: 'Member', name: 'Studio Lead' })
    return Response.json({ error: { code: 'invalid_name', message: 'Check the name.' } }, { status: 400 })
  }, assert.fail)
  assert.deepEqual(await members.invite(address, 'Member', 'Studio Lead'), { status: 'invalid_name', message: 'Check the name.' })
})
