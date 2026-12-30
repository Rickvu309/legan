import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { LEASE_MS } from './store.ts'
import { setup } from './testing/setup.ts'

async function running(moveFirst = false) {
  const s = await setup({ router: moveFirst })
  const owner = await testSignIn(s.app, s.platform)
  const member = await testSignIn(s.app, s.platform)
  const workspace = owner.accountId
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: owner.headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const [created] = await s.records.mutate<string>(workspace, 'browser', [{
    collection: 'documents', id: 'source', mutationId: 'share', op: 'put',
    data: { title: 'Source', body: [], owner: workspace, visibility: 'Workspace', draft: false, access: [] },
  }])
  assert.equal(created?.status, 'applied')
  const revoke = async () => {
    const [changed] = await s.records.mutate<string>(workspace, 'browser', [{
      collection: 'documents', id: 'source', mutationId: 'restrict', op: 'patch', baseRev: created.record.rev, data: { visibility: 'Restricted' },
    }])
    assert.equal(changed?.status, 'applied')
  }
  const { token } = await s.pair(workspace, 'Laptop', 'Ubuntu', member.accountId)
  if (moveFirst) await s.poll(token)
  const headers = { ...member.headers, 'x-legan-workspace': workspace }
  const request = { requestId: 'read-source', sessionId: 'review', message: 'Read the source', sources: ['source'] }
  const start = () => s.request('POST', '/api/runs', { headers, body: request })
  const response = await start()
  assert.equal(response.status, 200)
  const { run } = await response.json() as { run: Awaited<ReturnType<typeof s.start>> }
  const stop = () => s.request('POST', `/api/runs/${run.id}/stop`, { headers })
  const move = () => s.request('POST', `/api/runs/${run.id}/rerun`, {
    headers, body: { requestId: 'move-source', pick: { source: run.choice?.source }, ifWaiting: true },
  })
  if (moveFirst) assert.equal((await move()).status, 200)
  const [spec] = await s.claim(token)
  assert.ok(spec)
  assert.equal(spec.id, run.id)
  const { leaseToken } = spec
  const report = (event: object) => s.report(token, run.id, leaseToken, [event])
  assert.equal((await report({ seq: 1, type: 'started' })).status, 200)
  const upload = () => {
    const body = new FormData()
    body.set('leaseToken', leaseToken)
    body.set('draft', '1')
    body.set('path', 'draft.txt')
    body.set('file', new Blob(['Draft']), 'draft.txt')
    return s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body })
  }
  const current = () => s.runs.get(workspace, run.id)
  const stopped = async () => {
    const result = await current()
    assert.ok(result)
    assert.equal(result.state, 'stopped')
    assert.equal(result.draft, null)
    assert.equal(result.text, null)
    assert.deepEqual(result.files, [])
  }
  const read = (suffix: string) => s.request('GET', `/api/runs/${run.id}${suffix}`, { headers })
  return { ...s, read, revoke, upload, report, current, stopped, repeat: start, stop, move }
}

for (const action of ['stop', 'repeat', 'move'] as const) {
  test(`F5 ${action} cannot return a completed answer after the starter loses the source`, async () => {
    const s = await running(action === 'move')
    const text = 'Private answer'
    assert.equal((await s.report({ seq: 2, type: 'done', text, files: [] })).status, 200)
    const before = await s[action]()
    assert.equal(before.status, 200)
    assert.equal((await before.json() as { run: { text: string } }).run.text, text)
    await s.revoke()
    const after = await s[action]()
    assert.equal(after.status, 404)
    assert.doesNotMatch(await after.text(), /Private answer/)
  })
}

test('F5 a runner cannot upload a draft after the starter loses the source', async () => {
  const s = await running()
  await s.revoke()
  assert.equal((await s.upload()).status, 404)
  assert.equal((await s.current())?.draft, null)
})

test('F5 an expired lease discards the earlier draft when the starter lost the source', async () => {
  const s = await running()
  assert.equal((await s.upload()).status, 200)
  assert.equal((await s.current())?.draft?.path, 'draft.txt')
  await s.revoke()
  s.platform.clock.advance(LEASE_MS + 1)
  await s.runs.sweep()
  await s.outbox()
  await s.stopped()
})

test('F5 a result reported after revocation is discarded before the next poll', async () => {
  const s = await running()
  await s.revoke()
  const response = await s.report({ seq: 2, type: 'done', text: 'Discard this result', files: [] })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { stop: true })
  await s.stopped()
})

test('a member can follow their run and its events until the source closes', async () => {
  const s = await running()
  for (const path of ['', '/events']) assert.equal((await s.read(path)).status, 200)
  await s.revoke()
  for (const path of ['', '/events']) assert.equal((await s.read(path)).status, 404)
})
