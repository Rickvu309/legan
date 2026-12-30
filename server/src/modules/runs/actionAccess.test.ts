import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { bench } from './testing/router.ts'

const QUESTION = { type: 'question', text: 'Which floor?' }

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
  const ask = async (who: typeof member, path: string, body: object = {}) => {
    const headers = { ...who.headers, 'x-legan-workspace': workspace }
    const response = await s.request('POST', '/api/runs' + path, { headers, body: { requestId: 'access-' + ++n, ...body } })
    return { status: response.status, body: await response.json() as { run?: { id: string }; error?: { code: string } } }
  }
  const put = async (collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await s.records.mutate<string>(workspace, 'browser', [{ mutationId: 'put-' + ++n, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  const patch = async (collection: string, id: string, data: Record<string, unknown>) => {
    const { rev } = (await s.records.get(workspace, collection, id))!
    const [result] = await s.records.mutate<string>(workspace, 'browser', [{ mutationId: 'patch-' + ++n, collection, id, op: 'patch', baseRev: rev, data }])
    assert.equal(result?.status, 'applied')
  }
  await put('teams', 'quiet', { name: 'Quiet', access: 'invite', members: [workspace, member.accountId] })
  await put('issues', 'closing', { title: 'Plan', team: 'quiet', project: null })
  await put('issues', 'open', { title: 'Open plan', team: null, project: null })
  await put('documents', 'page', { owner: workspace, title: 'Budget', team: 'quiet', visibility: 'Quiet', body: [{ id: 'words', type: 'p', text: 'Costs' }] })
  await put('documents', 'notes', { owner: workspace, title: 'Budget', visibility: 'Workspace', body: [{ id: 'words', type: 'p', text: 'Costs' }] })
  await put('projects', 'launch', { name: 'Launch', team: 'quiet', members: [] })
  return { s, workspace, member, desk, laptop, ask, patch, close: () => patch('teams', 'quiet', { members: [workspace] }) }
}

const ACTIONS = [
  ['rerun', {}],
  ['rerun', { pick: { source: 'claude/mark/x' } }],
  ['rerun', { pick: { source: 'claude/mark/x' }, ifWaiting: true }],
  ['answer', { text: 'Third' }],
] as const

const ABOUT = {
  'an issue': { issueId: 'closing' },
  'a document': { documentId: 'page' },
  'a source': { sources: ['page'] },
  'a project': { projectId: 'launch' },
  'an open issue and a source': { issueId: 'open', sources: ['page'] },
}

for (const [name, about] of Object.entries(ABOUT)) {
  for (const state of ['queued', 'running', 'waiting_input', 'done'] as const) {
    for (const starter of ['owner', 'member'] as const) {
      test(`a ${state} run of the ${starter} about ${name} closed to a member answers them like a missing run`, async () => {
        const { s, member, desk, laptop, ask, close } = await studio()
        const [who, computer] = starter === 'owner' ? [s.person, desk] as const : [member, laptop] as const
        const started = await ask(who, '', { sessionId: 'plan', message: 'Plan', ...about })
        const id = started.body.run!.id
        if (state !== 'queued') {
          const [job] = await s.claim(computer)
          assert.equal(job?.id, id)
          if (state !== 'running') await s.finish(computer, job.id, job.leaseToken, state === 'done' ? undefined : QUESTION)
        }
        const seen = await ask(member, `/${id}/${starter === 'owner' ? 'answer' : 'rerun'}`, starter === 'owner' ? { text: 'Third' } : { pick: { source: 'claude/mark/x' } })
        assert.ok(seen.body.error && seen.body.error.code !== 'not_found')
        await close()
        const found: string[] = []
        for (const [action, body] of ACTIONS) {
          const [theirs, none] = [await ask(member, `/${id}/${action}`, body), await ask(member, `/${newId('run')}/${action}`, body)]
          if (JSON.stringify(theirs) !== JSON.stringify(none)) found.push(`${action} ${JSON.stringify(body)}: ${theirs.status} ${theirs.body.error?.code} not ${none.status}`)
        }
        assert.deepEqual(found, [])
        assert.equal((await s.platform.db.query('select id from runs_runs')).rowCount, 1)
      })
    }
  }
}

test('a run with a file that only its starter can open answers a colleague like a missing run', async () => {
  const { s, workspace, member, desk, ask } = await studio()
  const file = await s.files.put(workspace, { name: 'budget.txt', body: new TextEncoder().encode('Costs'), source: 'upload', uploader: workspace })
  const started = await ask(s.person, '', { sessionId: 'plan', message: 'Plan', issueId: 'open', files: [{ fileId: file.id }] })
  const id = started.body.run!.id
  const [job] = await s.claim(desk)
  await s.finish(desk, id, job!.leaseToken)
  assert.deepEqual(await ask(member, `/${id}/rerun`), await ask(member, `/${newId('run')}/rerun`))
  assert.equal((await ask(s.person, `/${id}/rerun`)).status, 200)
})

test('a source closed while a colleague’s retry is prepared leaves nothing in the queue', async () => {
  const { s, member, desk, laptop, ask, close } = await studio()
  const started = await ask(s.person, '', { sessionId: 'plan', message: 'Plan', ...ABOUT['an open issue and a source'] })
  const id = started.body.run!.id
  const [job] = await s.claim(desk)
  await s.finish(desk, id, job!.leaseToken)
  let closed = false
  s.runs.promptRules(async () => {
    if (!closed) await close()
    closed = true
    return null
  })
  const refused = await ask(member, `/${id}/rerun`)
  assert.ok(closed)
  assert.deepEqual(refused, await ask(member, `/${newId('run')}/rerun`))
  assert.deepEqual(await s.claim(laptop), [])
})

for (const end of [QUESTION, undefined]) {
  test(`a new message after ${end ? 'a question' : 'a result'} about a closed source starts fresh, and answers and retries work once it is open again`, async () => {
    const { s, member, laptop, ask, patch } = await studio()
    const act = end ? ['answer', { text: 'Third' }] as const : ['rerun', {}] as const
    const run = async (sessionId: string) => {
      const started = await ask(member, '', { sessionId, message: 'Plan', sources: ['notes'] })
      const [job] = await s.claim(laptop)
      assert.equal(job?.id, started.body.run?.id)
      assert.match(JSON.stringify(job), /Budget/)
      await s.finish(laptop, job!.id, job!.leaseToken, end)
      return job!
    }
    const [first, second] = [await run('fresh'), await run('kept')]
    await patch('documents', 'notes', { visibility: 'Restricted' })
    for (const { id } of [first, second]) assert.equal((await ask(member, `/${id}/${act[0]}`, act[1])).status, 404)
    assert.equal((await ask(member, '', { sessionId: 'fresh', message: 'Go on' })).status, 200)
    const [next] = await s.claim(laptop)
    assert.deepEqual([next!.resumeSessionId ?? null, next!.folder === first.folder, next!.inputs], [null, false, []])
    assert.doesNotMatch(JSON.stringify(next), /Budget|Costs/)
    await s.finish(laptop, next!.id, next!.leaseToken)

    await patch('documents', 'notes', { visibility: 'Workspace' })
    assert.equal((await ask(member, `/${second.id}/${act[0]}`, act[1])).status, 200)
    const [again] = await s.claim(laptop)
    assert.equal(again!.folder, second.folder)
  })
}
