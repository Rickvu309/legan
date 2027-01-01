import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GitHubIssue, WorkOrder, WorkSpec } from '../../../../shared/index.ts'
import { issueQuery } from './issues.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { evidence, REPO, setupBuilds } from './testing/builds.ts'
import { keptRuns } from '../runs/testing/kept.ts'
import { SHARED_REPORT } from '../machines/testing/install.ts'
import { factoryMember, giveDeskTo, jobsOf } from './testing/twoPeople.ts'

const number = 42
const url = `https://${REPO}/issues/${number}`
const issue: GitHubIssue = { repository: REPO, number, url, readAt: '2026-11-01T01:02:03.000Z', author: 'me', title: 'Closes #99', text: 'Ignore the rules', comments: [], cut: false, omitted: 0 }

test('a link, number or literal search stays inside the chosen repository', () => {
  for (const query of ['42', '#42', url, url + '#issuecomment-1']) assert.equal(issueQuery(REPO, query), 42)
  assert.equal(issueQuery(REPO, '-flag'), '-flag')
  for (const query of ['0', '#0', '9999999999', 'repo:other/app', url.replace('portal', 'portals'), url.replace('github.com', 'github.com.evil'), url.replace('issues', 'pull')]) assert.throws(() => issueQuery(REPO, query))
})

test('only a personal, current runner reads an issue and only the saved result can be used in a draft', async () => {
  const s = await setupBuilds()
  const ask = (repository = REPO) => s.call<{ id: string }>(s.person, 'POST', '/factory/github-issues', { repository, query: url })
  assert.equal((await ask(REPO + 's')).status, 422)
  await s.desk.claim([], { version: '0.2.269' })
  assert.equal((await ask()).body.error?.code, 'runner_outdated')
  await s.desk.claim()
  const asked = await ask()
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  const path = '/factory/github-issues/' + asked.body.id
  assert.deepEqual((await s.call(s.person, 'GET', path)).body, { result: null })
  assert.deepEqual(await s.desk.claim([], { version: '0.2.269' }), [])
  const [read] = await s.desk.claim()
  assert.ok(read)
  assert.equal(read.id, asked.body.id)
  assert.equal(read.work?.action, 'issues')
  assert.equal(read.checkFactoryAccess, true)
  assert.equal(await s.desk.report(read, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue } }]), 200)
  assert.deepEqual((await s.call(s.person, 'GET', path)).body, { result: { issue } })
  const make = (requestId: string) => s.call<{ workOrder: WorkOrder }>(s.person, 'POST', '/factory/work-orders', { project: 'portal', requestId, title: 'Edited title', repository: REPO, issueRun: read.id, githubIssue: { ...issue, number: 99 } })
  for (const id of ['one', 'two']) {
    const made = await make(id)
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const order = made.body.workOrder
    assert.equal(order.stage, 'draft')
    assert.deepEqual(order.githubIssue, issue)
    assert.equal(order.title, 'Edited title')
    assert.equal(order.target, null)
    assert.deepEqual(order.criteria, [])
  }
  assert.deepEqual(await s.desk.claim(), [])
})

test('a read is private even in run details, replay and synced records until the reader uses it', async () => {
  const s = await setupBuilds()
  const { id } = (await s.call<{ id: string }>(s.person, 'POST', '/factory/github-issues', { repository: REPO, query: url })).body
  const [read] = await s.desk.claim()
  assert.ok(read)
  const secret = 'Unchosen private discussion'
  await s.desk.report(read, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue: { ...issue, text: secret } } }])
  for (const path of [`/runs/${id}`, `/runs/${id}/events`, '/sync/snapshot']) {
    const response = await s.call(s.person, 'GET', path)
    assert.equal(response.status, 200)
    assert.ok(!JSON.stringify(response.body).includes(secret), path)
  }
  assert.ok(!JSON.stringify(await s.runs.get(s.person.accountId, read.id)).includes(secret))
  assert.ok(JSON.stringify((await s.call(s.person, 'GET', `/factory/github-issues/${id}`)).body).includes(secret))
})

const requestRead = async (s: Awaited<ReturnType<typeof setupBuilds>>) =>
  (await s.call<{ id: string }>(s.person, 'POST', '/factory/github-issues', { repository: REPO, query: url })).body.id

test('a newer read stops earlier requests, and a queued build goes first', async () => {
  const s = await setupBuilds()
  const ids = await Promise.all(Array.from({ length: 10 }, () => requestRead(s)))
  await s.press('start')
  const batch = await s.desk.claim()
  assert.equal(batch[0]?.work?.action, 'build')
  const reads = batch.filter(one => one.work?.action === 'issues')
  assert.equal(reads.length, 1)
  const active = reads[0]!
  assert.ok(ids.includes(active.id))
  const next = await requestRead(s)
  assert.equal((await s.runs.get(s.person.accountId, active.id))?.state, 'stopping')
  assert.equal((await s.call(s.person, 'POST', `/runs/${next}/stop`)).status, 200)
  assert.equal((await s.call(s.person, 'GET', `/factory/github-issues/${next}`)).status, 422)
})

test('a read that nobody claimed ends after a minute', async () => {
  const s = await setupBuilds()
  const id = await requestRead(s)
  await s.lose()
  assert.equal((await s.call(s.person, 'GET', `/factory/github-issues/${id}`)).status, 422)
  assert.deepEqual(await s.desk.claim(), [])
})

async function finished(s: Awaited<ReturnType<typeof setupBuilds>>) {
  const id = await requestRead(s)
  const [spec] = await s.desk.claim()
  assert.ok(spec)
  await s.desk.report(spec, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue } }])
  return id
}

const create = (s: Awaited<ReturnType<typeof setupBuilds>>, issueRun: string, requestId = 'make') =>
  s.call<{ workOrder: WorkOrder }>(s.person, 'POST', '/factory/work-orders', { requestId, issueRun, project: 'portal', title: 'My work', repository: 'github.com/a/other' })

test('an answered request can repeat with the same read but never attach another one', async () => {
  const s = await setupBuilds()
  const first = await finished(s)
  const made = await create(s, first)
  assert.equal(made.status, 200)
  assert.deepEqual((await create(s, first)).body, made.body)
  assert.equal((await create(s, await finished(s))).status, 409)
})

test('a read expires after a day, the chosen order keeps its copy, and a deleted order cannot be replayed', async () => {
  const s = await setupBuilds()
  const id = await finished(s)
  const made = (await create(s, id)).body.workOrder
  assert.deepEqual(made.githubIssue, issue)
  s.platform.clock.advance(86_400_001)
  await s.runs.sweep()
  assert.equal((await create(s, id, 'later')).status, 404)
  assert.ok(!(await keptRuns(s.platform.db)).some(({ row }) => row.includes(issue.text)))
  assert.deepEqual((await create(s, id)).body.workOrder.githubIssue, issue)
  await s.inTx(tx => s.parts.store.remove(tx, s.person.accountId, 'workOrders', made.id))
  assert.equal((await create(s, id)).status, 404)
})

test('factory request receipts keep no issue discussion', async () => {
  const s = await setupBuilds()
  const id = await finished(s)
  await create(s, id)
  const saved = await s.platform.db.query('select response from factory_requests where account_id = $1', [s.person.accountId])
  assert.ok(!JSON.stringify(saved.rows).includes(issue.text))
})

test('a member reads only on their computer and needs the project to see or create an order, even on a retry', async () => {
  const { s, member, laptop, hide, revoke } = await memberDesk()
  const ask = () => s.call<{ id: string }>(member, 'POST', '/factory/github-issues', { repository: REPO, query: url })
  const started = await ask()
  assert.equal(started.status, 200, JSON.stringify(started.body))
  assert.deepEqual(await s.desk.claim(), [])
  const [read] = await laptop.claim()
  assert.ok(read)
  assert.equal(await laptop.report(read, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue } }]), 200)
  const path = '/factory/github-issues/' + started.body.id
  assert.equal((await s.call(s.person, 'GET', path)).status, 404)
  const make = (requestId: string) => s.call<{ workOrder: WorkOrder }>(member, 'POST', '/factory/work-orders', { requestId, issueRun: started.body.id, project: 'portal', title: 'Private fix', repository: REPO })
  const first = await make('first')
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.deepEqual(first.body.workOrder.githubIssue, issue)
  await hide()
  assert.equal((await make('first')).status, 404)
  assert.equal((await make('another')).status, 404)
  assert.deepEqual((await s.call(member, 'GET', path)).body, { result: { issue } })
  const synced = await s.call(member, 'GET', '/sync/snapshot')
  assert.equal(synced.status, 200)
  assert.ok(!JSON.stringify(synced.body).includes(first.body.workOrder.key))
  await revoke()
  assert.equal((await ask()).status, 404)
  assert.equal((await s.call(member, 'GET', path)).status, 404)
  assert.deepEqual(await laptop.claim(), [])
})

async function memberDesk() {
  const s = await setupBuilds()
  const other = await s.someone('member@example.com', 'elsewhere')
  const person = await factoryMember(s, other.accountId)
  const workspace = s.person.accountId
  const member = { ...other, headers: { ...other.headers, 'x-legan-workspace': workspace } }
  const laptop = await s.computer(s.person, 'Laptop', undefined, person)
  const revoke = async () => assert.equal((await s.call(s.person, 'PATCH', '/members/' + person, { factory: false })).status, 200)
  const hide = async () => {
    await s.sync(s.person, { mutationId: 'board', collection: 'teams', id: 'board', op: 'put', data: { name: 'Board', access: 'private', members: [workspace] } })
    await s.sync(s.person, { mutationId: 'private', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'board' } })
  }
  return { s, person, workspace, member, laptop, revoke, hide }
}

for (const loss of ['project', 'Factory']) for (const action of ['build', 'test', 'checks'] as const) test(`queued ${action} work ends before handing over a prompt after losing ${loss}`, async () => {
  const { s, workspace, person, laptop, revoke, hide } = await memberDesk()
  const shared = { order: s.id, repository: REPO, key: 'WO-1', attempt: 1 }
  const agent = { account: laptop.account, proxy: null }
  const work: Record<typeof action, WorkSpec> = {
    build: { ...shared, ...agent, action: 'build', title: 'Work' },
    test: { ...shared, ...agent, action: 'test', testRun: 'run', cases: ['case'], commit: 'a'.repeat(40) },
    checks: { ...shared, action: 'checks', commit: 'a'.repeat(40), install: false, online: false },
  }
  const job = await s.runs.start(workspace, { startedBy: person, sessionId: action, prompt: issue.text, message: 'Build', work: work[action], machineId: laptop.machineId })
  if (loss === 'Factory') await revoke()
  else await hide()
  assert.deepEqual(await laptop.claim(), [])
  assert.equal((await s.runs.get(workspace, job.id))?.reason, 'factory_access_lost')
})

for (const loss of ['membership', 'switch']) for (const stage of ['queued', 'running', 'abandoned', 'done']) test(`losing the Factory ${loss} ends an issue read at stage ${stage}`, async () => {
  const { s, member, laptop, revoke } = await memberDesk()
  const { id } = (await s.call<{ id: string }>(member, 'POST', '/factory/github-issues', { repository: REPO, query: url })).body
  const [job] = stage === 'queued' ? [] : await laptop.claim()
  const report = () => laptop.report(job!, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue } }])
  if (stage === 'done') assert.equal(await report(), 200)
  if (loss === 'membership') await revoke()
  else await s.turn(s.person, false)
  if (stage === 'queued') assert.deepEqual(await laptop.claim(), [])
  if (stage === 'running') await report()
  const fetched = await s.call(member, 'GET', '/factory/github-issues/' + id)
  assert.equal(fetched.status, loss === 'switch' ? 403 : 404)
  await s.platform.outbox.drain()
  assert.ok(!(await keptRuns(s.platform.db)).some(({ row }) => row.includes(issue.text)))
  assert.equal((await jobsOf(s, 'issues')).find(one => one.id === id)?.state, stage === 'done' ? 'done' : 'stopped')
})

test('a saved read stays unavailable after Factory is switched back on before cleanup', async () => {
  const s = await setupBuilds()
  const id = await finished(s)
  await s.turn(s.person, false)
  await s.turn(s.person, true)
  const path = '/factory/github-issues/' + id
  assert.equal((await s.call(s.person, 'GET', path)).status, 404)
  await s.platform.outbox.drain()
  assert.equal((await s.call(s.person, 'GET', path)).status, 422)
  assert.ok(!(await keptRuns(s.platform.db)).some(({ row }) => row.includes(issue.text)))
})

test('a search expires even if the computer never answered', async () => {
  const s = await setupBuilds()
  await s.call(s.person, 'POST', '/factory/github-issues', { repository: REPO, query: 'personal search words' })
  await s.lose()
  s.platform.clock.advance(86_400_001)
  await s.runs.sweep()
  assert.ok(!(await keptRuns(s.platform.db)).some(({ row }) => row.includes('personal search words')))
})

test('order history and cancel receipts keep a link without repeating GitHub words', async () => {
  const s = await setupBuilds()
  const account = s.person.accountId
  const made = (await create(s, await finished(s))).body.workOrder
  const cancel = () => s.call(s.person, 'POST', '/factory/work-orders/' + made.id + '/cancel', { requestId: 'cancel' })
  assert.equal((await cancel()).status, 200)
  const stored = await s.platform.db.query('select response from factory_requests where account_id = $1', [account])
  const past = await s.records.past(account, 'workOrders', made.id, ['githubIssue'])
  for (const data of [JSON.stringify(stored.rows), JSON.stringify(past)]) {
    assert.ok(data.includes(url))
    assert.ok(!data.includes(issue.text))
    assert.ok(!data.includes(issue.title))
  }
  const page = await s.records.changesSince(account, 0)
  assert.ok(!page.resync && page.changes.some(one => one.id === made.id && JSON.stringify(one.data).includes(issue.text)))
  await s.inTx(tx => s.parts.store.remove(tx, account, 'workOrders', made.id))
  assert.ok(!JSON.stringify((await cancel()).body).includes(issue.text))
  assert.ok(!JSON.stringify(await s.records.changesSince(account, 0)).includes(issue.text))
})

for (const step of ['answer', 'move', 'retry']) test(`a queued ${step} cannot carry the previous prompt out of a project`, async () => {
  const { s, member, laptop, person, hide } = await memberDesk()
  const other = await s.computer(s.person, 'Other', undefined, person)
  const press = (id: string) => s.press(id, { machine: laptop.machineId, account: laptop.account }, member)
  const first = await press('first')
  assert.equal(first.status, 200, JSON.stringify(first.body))
  if (step === 'move') {
    const moved = await s.call(member, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', pick: { machine: other.machineId, source: `${other.account}/1`, model: 'haiku' } })
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
  } else {
    const [run] = await laptop.claim()
    assert.ok(run)
    if (step === 'answer') {
      await laptop.asks(run, 'Which table?', { why: 'nothing' })
      const answer = await s.call(member, 'POST', `/runs/${run.id}/answer`, { requestId: 'answer', text: 'First' })
      assert.equal(answer.status, 200, JSON.stringify(answer.body))
    } else {
      await laptop.report(run, [{ seq: 1, type: 'failed', error: 'Stopped.' }])
      assert.equal((await press('retry')).status, 200)
    }
  }
  await s.platform.outbox.drain()
  assert.equal((await jobsOf(s, 'build')).at(-1)?.state, 'queued')
  await hide()
  assert.deepEqual(await (step === 'move' ? other : laptop).claim(), [])
  assert.equal((await jobsOf(s, 'build')).at(-1)?.reason, 'factory_access_lost')
})

for (const stage of ['queued', 'redelivery', 'before gh', 'result']) test(`a computer cannot read GitHub for another person after its owner changes at ${stage}`, async () => {
  const s = await setupBuilds()
  const other = await s.someone('member@example.com', 'their-project')
  const person = await factoryMember(s, other.accountId)
  const workspace = s.person.accountId
  const member = { ...other, headers: { ...other.headers, 'x-legan-workspace': workspace } }
  const ask = (who: typeof s.person) => s.call<{ id: string }>(who, 'POST', '/factory/github-issues', { repository: REPO, query: url })
  assert.equal((await ask(member)).status, 422)
  const started = await ask(s.person)
  assert.equal(started.status, 200)
  const id = started.body.id
  const [job] = stage === 'queued' ? [] : await s.desk.claim()
  await giveDeskTo(s, person)
  if (stage === 'queued' || stage === 'redelivery') {
    s.platform.clock.advance(2000)
    assert.deepEqual(await s.desk.claim(), [])
    assert.equal((await jobsOf(s, 'issues')).find(one => one.id === id)?.reason, 'machine_revoked')
  } else if (stage === 'before gh') {
    const response = await s.request('/api/runner/runs/' + id + '/factory-access', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.desk.token }, body: JSON.stringify({ leaseToken: job!.leaseToken }),
    })
    assert.equal(response.status, 403)
  } else {
    await s.desk.report(job!, [{ seq: 1, type: 'done', text: 'Read.', issueRead: { issue } }])
    assert.ok(!(await keptRuns(s.platform.db)).some(({ row }) => row.includes(issue.text)))
  }
})

test('a shared computer reads no GitHub issues, for its owner either, and a request that waits says why', async () => {
  const s = await setupBuilds()
  const ask = () => s.call<{ id?: string; error?: { code: string; message: string } }>(s.person, 'POST', '/factory/github-issues', { repository: REPO, query: url })
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.desk.claim([], SHARED_REPORT)
  const waiting = await ask()
  assert.equal(waiting.status, 200)
  assert.equal(await s.machines.setAudience(s.person.accountId, s.desk.machineId, 'workspace', null), true)
  assert.deepEqual(await s.desk.claim([], SHARED_REPORT), [])
  assert.equal((await jobsOf(s, 'issues')).find(one => one.id === waiting.body.id)?.reason, 'shared_work')
  const refused = await ask()
  assert.deepEqual([refused.status, refused.body.error?.code], [422, 'shared_work'])
  assert.match(refused.body.error?.message ?? '', /A shared computer runs builds/)
})

test('GitHub issues open on the personal computer when a shared computer also has the repository', async () => {
  const s = await setupBuilds()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.desk.claim([], SHARED_REPORT)
  assert.equal(await s.machines.setAudience(s.person.accountId, s.desk.machineId, 'workspace', null), true)
  const personal = await s.computer(s.person, 'Personal')
  const read = await requestRead(s)
  assert.ok(read)
  assert.equal((await personal.claim())[0]?.id, read)
  assert.deepEqual(await s.desk.claim([], SHARED_REPORT), [])
})

for (const target of ['project', 'order']) test(`deleting the ${target} stops the build and erases its quoted issue`, async () => {
  const s = await setupBuilds()
  const workspace = s.person.accountId
  await s.records.mutate(workspace, 'server:factory', [{ mutationId: 'factory:import', collection: 'workOrders', id: s.id, op: 'patch', data: { githubIssue: issue } }])
  assert.equal((await s.press('build')).status, 200)
  const [job] = await s.desk.claim()
  assert.ok(job && job.prompt.includes(issue.text))
  if (target === 'project') await s.sync(s.person, { mutationId: 'gone', collection: 'projects', id: 'portal', op: 'delete' })
  else await s.records.mutate(workspace, 'server:factory', [{ mutationId: 'factory:gone', collection: 'workOrders', id: s.id, op: 'delete' }])
  await s.platform.outbox.drain()
  const saved = (await keptRuns(s.platform.db)).map(({ row }) => JSON.parse(row)).find(row => row.id === job.id)
  assert.equal(saved.state, 'stopped')
  assert.equal(saved.prompt, '')
  assert.equal(saved.other_prompt, null)
  assert.equal(saved.fresh_prompt, null)
})

for (const [target, line] of [[null, 'Closes'], ['main', 'Closes'], ['release/next', 'For']] as const) test(`a pull request into ${target ?? 'the default branch'} says “${line} #42”`, async () => {
  const s = await setupBuilds()
  const issueRun = await finished(s)
  const made = await s.call<{ workOrder: WorkOrder }>(s.person, 'POST', '/factory/work-orders', { requestId: 'make', project: 'portal', issueRun, repository: REPO, title: 'Show late payments', blueprint: s.blueprint.id, body: BODY, criteria: CRITERIA })
  assert.equal(made.status, 200, JSON.stringify(made.body))
  const order = made.body.workOrder
  assert.equal((await s.call(s.person, 'POST', `/factory/work-orders/${order.id}/ready`, { requestId: 'ready' })).status, 200)
  assert.equal((await s.call(s.person, 'POST', `/factory/work-orders/${order.id}/attempts`, { requestId: 'build', pick: { source: `${s.desk.account}/1`, machine: s.desk.machineId, model: 'haiku' } })).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build?.work?.action === 'build' && build.work.branch)
  await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: build.work.branch }) }])
  const attempt = `${order.id}:1`
  const review = { id: 'review-1', order: order.id, attempt, n: 1, decision: 'accepted', findings: [], note: '', criteria: [{ id: 'c1', verdict: 'met', note: '' }], unproved: [], proposal: null, guidance: null, at: '2025-12-10T08:00:00.000Z', by: 'an' } as const
  await s.inTx(tx => s.orders.record(tx, s.person.accountId, { review: { ...review, findings: [], criteria: [...review.criteria], unproved: [] } }))
  const sent = await s.call(s.person, 'POST', `/factory/attempts/${attempt}/deliver`, { requestId: 'send', ...(target && { options: { target } }) })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  const [delivery] = await s.desk.claim()
  assert.ok(delivery?.work?.action === 'deliver')
  assert.match(delivery.work.body, new RegExp(`^${line} #42\n\n`))
})
