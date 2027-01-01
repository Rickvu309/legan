import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { bench } from './testing/router.ts'

async function studio() {
  const s = await bench({ router: true })
  const workspace = s.person.accountId
  const member = await testSignIn(s.app, s.platform)
  assert.equal((await s.post('/api/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const desk = await s.computer('Desk')
  const laptop = await s.computer('Laptop', undefined, undefined, member.accountId)
  let n = 0
  const post = (who: typeof member) => async (path: string, body: object = {}) => {
    const headers = { ...who.headers, 'x-legan-workspace': workspace }
    const response = await s.request('POST', '/api/runs' + path, { headers, body: { requestId: 'action-' + ++n, ...body } })
    return { status: response.status, ...await response.json() as { run: Awaited<ReturnType<typeof s.run>>; error?: { code: string } } }
  }
  return { s, workspace, member, desk, laptop, owner: post(s.person), colleague: post(member) }
}

test('only the starter stops a run in a named workspace', async () => {
  const { s, owner, colleague } = await studio()
  const { run } = await colleague('', { sessionId: 'plan', message: 'Plan' })
  const stop = '/' + run.id + '/stop'
  assert.equal((await owner(stop)).status, 404)
  assert.equal((await s.run(run.id)).state, 'queued')
  assert.equal((await colleague(stop)).run.state, 'stopped')
})

test('a colleague cannot continue or retry a personal conversation', async () => {
  const { s, desk, owner, colleague } = await studio()
  const body = { sessionId: 'plan', message: 'Plan' }
  const { run } = await owner('', body)
  const [job] = await s.claim(desk)
  await s.finish(desk, run.id, job!.leaseToken)
  assert.equal((await colleague('/' + run.id + '/rerun')).error?.code, 'issue_required')
  assert.equal((await colleague('', body)).status, 404)
  assert.equal((await owner('', body)).status, 200)
})

test('a shared issue permits a separate retry while only the starter answers', async () => {
  const { s, workspace, member, desk, owner, colleague } = await studio()
  await s.records.mutate<string>(workspace, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'issue', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Plan', team: 'all', project: null } },
  ])
  const { run } = await owner('', { sessionId: 'plan', issueId: 'ISS-1', message: 'Plan' })
  const [job] = await s.claim(desk)
  await s.finish(desk, run.id, job!.leaseToken, { type: 'question', text: 'Which floor?' })
  const answer = '/' + run.id + '/answer'
  assert.equal((await colleague(answer, { text: 'Third' })).error?.code, 'starter_answers')
  assert.equal((await colleague('', { sessionId: 'plan', message: 'Third' })).error?.code, 'starter_answers')
  const retry = await colleague('/' + run.id + '/rerun')
  assert.equal(retry.status, 200)
  assert.notEqual(retry.run.sessionId, run.sessionId)
  assert.ok(await s.runs.startedBy(workspace, retry.run.id, member.accountId))
  assert.equal((await owner(answer, { text: 'Second' })).status, 200)
})

test('a retry on work with a restricted source looks like a missing run', async () => {
  const { s, workspace, desk, owner, colleague } = await studio()
  await s.records.mutate(workspace, 'browser', [{ mutationId: 'create', collection: 'documents', id: 'notes', op: 'put', data: { title: 'Notes', owner: workspace, visibility: 'Restricted', body: [] } }])
  const { run } = await owner('', { sessionId: 'plan', sources: ['notes'], message: 'Plan' })
  const [job] = await s.claim(desk)
  await s.finish(desk, run.id, job!.leaseToken)
  assert.equal((await colleague('/' + run.id + '/rerun')).status, 404)
  assert.equal((await owner('/' + run.id + '/rerun')).status, 200)
})

test('a retry cannot start work from another team’s private issue', async () => {
  const { s, workspace, desk, owner, colleague } = await studio()
  await s.records.mutate<string>(workspace, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'quiet', op: 'put', data: { id: 'quiet', name: 'Quiet', access: 'invite', members: [workspace] } },
    { mutationId: 'issue', collection: 'issues', id: 'ISS-2', op: 'put', data: { title: 'Private plan', team: 'quiet', project: null } },
  ])
  const { run } = await owner('', { sessionId: 'plan', issueId: 'ISS-2', message: 'Plan' })
  const [job] = await s.claim(desk)
  await s.finish(desk, run.id, job!.leaseToken)
  assert.equal((await colleague('/' + run.id + '/rerun')).status, 404)
})

test('a member answers and continues their own conversation in the named workspace', async () => {
  const { s, workspace, member, laptop, owner, colleague } = await studio()
  const body = { sessionId: 'planning', message: 'Plan' }
  const { run } = await colleague('', body)
  const [job] = await s.claim(laptop)
  await s.finish(laptop, run.id, job!.leaseToken, { type: 'question', text: 'Which floor?' })
  const path = '/' + run.id + '/answer'
  assert.equal((await owner(path, { text: 'Third' })).error?.code, 'starter_answers')
  const answer = await colleague(path, { text: 'Second' })
  const [next] = await s.claim(laptop)
  await s.finish(laptop, answer.run.id, next!.leaseToken)
  assert.equal((await owner('', body)).status, 404)
  const continued = await colleague('', body)
  assert.ok(await s.runs.startedBy(workspace, continued.run.id, member.accountId))
})

test('start and resolve check every source in the named workspace', async () => {
  const { s, workspace, member, laptop, owner, colleague } = await studio()
  const person = member.accountId
  const made = await s.records.mutate<string>(workspace, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'quiet', op: 'put', data: { name: 'Quiet', access: 'invite', members: [person] } },
    { mutationId: 'project', collection: 'projects', id: 'launch', op: 'put', data: { name: 'Launch', team: 'quiet', members: [person] } },
    { mutationId: 'issue', collection: 'issues', id: 'plan', op: 'put', data: { title: 'Private plan', team: 'quiet', project: 'launch' } },
    { mutationId: 'page', collection: 'documents', id: 'page', op: 'put', data: { title: 'Personal notes', owner: person, visibility: 'Restricted', body: [] } },
  ])
  assert.ok(made.every(row => row.status === 'applied'))
  const file = await s.files.put(workspace, { name: 'budget.txt', body: new TextEncoder().encode('Costs'), source: 'upload', uploader: person })
  const cases = [
    [{ issueId: 'plan' }, { issueId: 'missing' }],
    [{ projectId: 'launch' }, { projectId: 'missing' }],
    [{ quote: [{ document: 'page' }] }, { quote: [{ document: 'missing' }] }],
    [{ files: [{ fileId: file.id }] }, { files: [{ fileId: newId('file') }] }],
  ] as const
  const stranger = await testSignIn(s.app, s.platform)
  await membersFor(s.platform.db, workspace).join(stranger.accountId, 'Member')
  const headers = { ...stranger.headers, 'x-legan-workspace': workspace }
  for (const [present, missing] of cases) {
    for (const path of ['', '/resolve']) {
      const ask = async (input: object) => {
        const body = { requestId: 'try-source', sessionId: 'trial', kind: 'chat', message: 'Read', ...input }
        const response = await s.request('POST', '/api/runs' + path, { headers, body })
        return [response.status, await response.text()]
      }
      const denied = await ask(present)
      assert.equal(denied[0], 404, JSON.stringify(present))
      assert.deepEqual(denied, await ask(missing))
    }
  }
  assert.deepEqual((await s.platform.db.query('select id from runs_runs where account_id = $1', [workspace])).rows, [])
  const inputs = { issueId: 'plan', documentId: 'page', projectId: 'launch', sources: ['page'], files: [{ fileId: file.id }] }
  assert.equal((await colleague('/resolve', { kind: 'chat', ...inputs })).status, 200)
  const body = { requestId: 'allowed', sessionId: 'allowed', message: 'Read', ...inputs }
  const { run } = await colleague('', body)
  const [job] = await s.claim(laptop)
  assert.equal(job?.id, run.id)
  assert.match(job!.prompt, /Private plan/)
  assert.match(job!.prompt, /Personal notes/)
  assert.match(job!.prompt, /Launch/)
  assert.ok(job!.inputs.some(input => input.fileId === file.id))
  assert.equal((await colleague('', { ...body, projectId: 'missing' })).run.id, run.id)
  assert.equal((await owner('', { ...body, documentId: 'missing' })).status, 404)
})

test('a document closed while preparing the prompt cannot enter the queue', async () => {
  const { s, workspace, colleague, laptop } = await studio()
  const page = { collection: 'documents', id: 'page' }
  await s.records.mutate(workspace, 'browser', [{ ...page, mutationId: 'share', op: 'put', data: { owner: workspace, title: 'Plans', visibility: 'Workspace', body: [] } }])
  let closed = false
  s.runs.promptRules(async () => {
    const [result] = await s.records.mutate(workspace, 'browser', [{ ...page, mutationId: 'close', op: 'patch', data: { visibility: 'Restricted' } }])
    closed = result?.status === 'applied'
    return null
  })
  const denied = await colleague('', { sessionId: 'planning', message: 'Read', sources: ['page'] })
  assert.ok(closed)
  assert.equal(denied.status, 404)
  assert.deepEqual(await s.claim(laptop), [])
})

test('the Owner cannot read a member’s private run or its events', async () => {
  const { s, workspace, member, colleague, laptop } = await studio()
  const headers = { ...s.person.headers, 'x-legan-workspace': workspace }
  await s.records.mutate(workspace, 'browser', [{
    mutationId: 'private', collection: 'documents', id: 'private', op: 'put',
    data: { title: 'Private', owner: member.accountId, visibility: 'Restricted', body: [] },
  }])
  const { run } = await colleague('', { sessionId: 'private', message: 'Review', sources: ['private'] })
  const [job] = await s.claim(laptop)
  assert.equal(job?.id, run.id)
  await s.finish(laptop, run.id, job!.leaseToken, { type: 'question', text: 'Which company?' })
  for (const path of ['', '/events']) {
    const read = (id: string) => s.request('GET', '/api/runs/' + id + path, { headers })
    const result = await read(run.id)
    assert.equal(result.status, 404)
    assert.deepEqual(await result.json(), await (await read(newId('run'))).json())
  }
})

test('web access applies only to work started by the person who allowed it', async () => {
  const { s, workspace, member, owner, colleague, desk, laptop } = await studio()
  await s.records.mutate<string>(workspace, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'issue', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Plan', team: 'all', project: null, outside: true } },
  ])
  for (const grantor of [member, s.person]) {
    const granted = await s.request('POST', '/api/issues/ISS-1/web', {
      headers: { ...grantor.headers, 'x-legan-workspace': workspace }, body: { requestId: 'allow-' + grantor.accountId, allowed: true },
    })
    assert.equal(granted.status, 200)
    for (const [who, start, computer] of [[s.person, owner, desk], [member, colleague, laptop]] as const) {
      const snapshot = await s.request('GET', '/api/sync/snapshot', { headers: { ...who.headers, 'x-legan-workspace': workspace } })
      assert.equal(snapshot.status, 200)
      const { records } = await snapshot.json() as { records: { id: string; data: { web?: unknown } }[] }
      const issue = records.find(row => row.id === 'ISS-1')
      assert.ok(issue)
      assert.equal(!!issue.data.web, who === grantor)
      const { status, run } = await start('', { sessionId: 'session-' + grantor.accountId + who.accountId, issueId: 'ISS-1', message: 'Plan', agent: 'claude' })
      assert.equal(status, 200)
      const [job] = await s.claim(computer)
      assert.ok(job)
      assert.equal(job.id, run.id)
      assert.deepEqual([job.mode, job.web], ['outside', who === grantor])
      await s.finish(computer, run.id, job.leaseToken)
    }
  }
})
