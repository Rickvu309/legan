import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMembers } from './members.ts'
import { naming } from './workspaces.ts'

test('changing a role, removing and leaving use the selected workspace', async () => {
  const calls: unknown[] = []
  const page = { person: 'me', workspace: 'place' }
  const members = createMembers(naming(page, async (url, init) => {
    assert.equal(new Headers(init.headers).get('x-legan-workspace'), 'place')
    assert.equal(new Headers(init.headers).get('x-legan-account'), 'me')
    assert.equal(new Headers(init.headers).get('content-type'), init.method === 'GET' ? null : 'application/json')
    calls.push([init.method, url, init.body])
    return Response.json({ ok: true })
  }), assert.fail)
  await members.setRole('a/b', 'Admin')
  await members.remove('a/b')
  await members.remove('me')
  assert.deepEqual(calls, [
    ['PATCH', '/api/members/a%2Fb', JSON.stringify({ role: 'Admin' })],
    ['DELETE', '/api/members/a%2Fb', undefined],
    ['DELETE', '/api/members/me', undefined],
  ])
})

test('membership changes require confirmation and preserve each refusal', async () => {
  for (const status of [403, 404, 503]) {
    const members = createMembers(async () => Response.json({ error: { code: 'refused' } }, { status }), assert.fail)
    await assert.rejects(members.setRole('other', 'Member'), { status })
    await assert.rejects(members.remove('other'), { status })
  }
  const members = createMembers(async () => Response.json({ ok: false }), assert.fail)
  await assert.rejects(members.remove('me'))
})
