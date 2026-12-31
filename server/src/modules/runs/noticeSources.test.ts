import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { Snapshot } from '../workspace/index.ts'
import { setup } from './testing/setup.ts'

async function studio() {
  const s = await setup()
  const owner = await testSignIn(s.app, s.platform)
  const member = await testSignIn(s.app, s.platform)
  const workspace = owner.accountId
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: owner.headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  const join = () => members.join(member.accountId, 'Member')
  const complete = async (who: TestSignIn, sources: string[] = []) => {
    const { token } = await s.pair(workspace, 'Laptop', 'Ubuntu', who.accountId)
    const run = await s.start(workspace, { startedBy: who.accountId, sources })
    const [spec] = await s.claim(token)
    assert.ok(spec)
    assert.equal((await s.report(token, run.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done' }])).status, 200)
    return run
  }
  const inbox = async (who: TestSignIn) => {
    const response = await s.request('GET', '/api/sync/snapshot', { headers: { ...who.headers, 'x-legan-workspace': workspace } })
    assert.equal(response.status, 200)
    return (await response.json() as Snapshot).records.filter(row => row.collection === 'inbox')
  }
  return { ...s, owner, member, join, complete, inbox, workspace }
}

test('H13 a notice disappears when its document closes and returns on reopening', async () => {
  const { records, owner, member, join, complete, inbox, workspace } = await studio()
  await join()
  const document = async (visibility: string) => {
    const base = await records.get(workspace, 'documents', 'source')
    const [result] = await records.mutate<string>(workspace, 'browser', [{
      collection: 'documents', id: 'source', mutationId: 'share-' + (base?.rev ?? 0),
      ...(base ? { op: 'patch', baseRev: base.rev, data: { visibility } }
        : { op: 'put', data: { title: 'Source', body: [], owner: workspace, visibility, draft: false, access: [] } }),
    }])
    assert.equal(result?.status, 'applied')
  }
  await document('Workspace')
  const run = await complete(member, ['source'])
  const seen = async () => (await inbox(member)).map(row => row.data?.['run'])
  assert.deepEqual(await seen(), [run.id])
  assert.deepEqual(await inbox(owner), [])
  const mark = () => records.mutate<string>({ workspace, person: member.accountId }, 'browser', [
    { mutationId: 'read', collection: 'inbox', id: run.sessionId, op: 'patch', data: { read: true } },
  ])
  assert.equal((await mark())[0]?.status, 'applied')
  await document('Restricted')
  assert.deepEqual(await seen(), [])
  const [repeat] = await mark()
  assert.equal(repeat?.status, 'refused')
  assert.equal(repeat.reason, 'not_found')
  assert.equal(repeat.record, undefined)
  await document('Workspace')
  assert.deepEqual(await seen(), [run.id])
})

test('H13 the Owner retains notices after a member joins', async () => {
  const { owner, member, join, complete, inbox } = await studio()
  const run = await complete(owner)
  const before = await inbox(owner)
  assert.deepEqual(before.map(row => row.data?.['run']), [run.id])
  await join()
  assert.deepEqual(await inbox(owner), before)
  assert.deepEqual(await inbox(member), [])
})

test('H13 the Owner keeps a notice for an issue cited as a source after a member joins', async () => {
  const { owner, join, complete, inbox, records, workspace } = await studio()
  const results = await records.mutate<string>(workspace, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'issue', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Plan', team: 'all', project: null } },
  ])
  assert.deepEqual(results.map(result => result.status), ['applied', 'applied'])
  const run = await complete(owner, ['ISS-1'])
  const before = await inbox(owner)
  assert.deepEqual(before.map(row => row.data?.['run']), [run.id])
  await join()
  assert.deepEqual(await inbox(owner), before)
})

test('H13 marking a visible notice read returns the notice on success, repeat and conflict', async () => {
  const { member, join, complete, inbox, records, workspace } = await studio()
  await join()
  const run = await complete(member)
  const [before] = await inbox(member)
  assert.ok(before)
  assert.equal(before.data?.['read'], false)
  const mark = async (mutationId: string) => {
    const [result] = await records.mutate<string>({ workspace, person: member.accountId }, 'browser', [
      { mutationId, collection: 'inbox', id: run.sessionId, op: 'patch', baseRev: before.rev, data: { read: true } },
    ])
    return result
  }
  const applied = await mark('read')
  const after = { ...before, rev: before.rev + 1, data: { ...before.data, read: true } }
  assert.deepEqual(await inbox(member), [after])
  assert.equal(applied?.status, 'applied')
  assert.deepEqual(applied.record, after)
  const repeated = await mark('read')
  assert.equal(repeated?.status, 'duplicate')
  assert.deepEqual(repeated.first.record, after)
  const conflict = await mark('late')
  assert.equal(conflict?.status, 'conflict')
  assert.deepEqual(conflict.record, after)
})

test('H13 a notice needs a stored run in its own session for its recipient', async () => {
  const { owner, member, join, complete, inbox, records, workspace } = await studio()
  await join()
  const run = await complete(member)
  for (const [recipient, session, id] of [[owner, run.sessionId, run.id], [member, 'wrong', run.id], [member, 'absent', 'unknown']] as const) {
    const result = await records.notify(workspace, 'server:runs', {
      person: recipient.accountId, mutationId: `runs:${session}:test`, id: session,
      notice: { outcome: 'done', session, issue: null, run: id, at: '2026-12-01T00:00:00Z' },
    })
    assert.equal(result?.status, 'applied')
  }
  assert.deepEqual(await inbox(owner), [])
  assert.deepEqual((await inbox(member)).map(row => row.id), [run.sessionId])
})
