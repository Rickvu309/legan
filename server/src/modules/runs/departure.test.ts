import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { setStarter } from './testing/kept.ts'
import { bench, REPO, SHARED } from './testing/router.ts'

async function studio() {
  const s = await bench()
  const workspace = s.person.accountId
  s.platform.config.invitesOpenFor = new Set([workspace])
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: s.person.headers, body: { name: 'Studio' } })).status, 201)
  const member = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const desk = await s.computer('Member desk', undefined, undefined, member.accountId)
  const mine = await s.computer('Owner desk')
  const start = () => s.start({ startedBy: member.accountId, pick: { source: SHARED, machine: desk.machineId } })
  const leave = (actor = member) => s.request('DELETE', '/api/members/' + member.accountId, { headers: { ...actor.headers, 'x-legan-workspace': workspace } })
  return { ...s, workspace, member, desk, mine, startMember: start, leave }
}

for (const by of ['member', 'owner']) test(by + ' ends membership, stops only the departing member’s runs and disconnects their computer', async () => {
  const s = await studio()
  const control = await s.start({ pick: { source: SHARED, machine: s.mine.machineId } })
  const [other] = await s.claim(s.mine)
  assert.equal(other?.id, control.id)
  const first = await s.startMember()
  const [job] = await s.claim(s.desk)
  assert.equal(job?.id, first.id)
  assert.equal((await s.report(s.desk.token, first.id, job!.leaseToken, [{ type: 'started', seq: 1, sessionId: 'started' }])).status, 200)
  const queued = await s.startMember()
  const res = await s.leave(by === 'owner' ? s.person : s.member)
  assert.equal(res.status, 200, await res.text())
  for (const id of [first.id, queued.id]) {
    const run = await s.run(id)
    assert.deepEqual([run.state, run.reason], ['stopped', 'starter_left'])
  }
  assert.equal((await s.report(s.desk.token, first.id, job!.leaseToken, [{ type: 'done', seq: 2, text: 'Too late' }])).status, 401)
  assert.equal((await s.run(control.id)).state, 'running')
  await s.finish(s.mine, control.id, other!.leaseToken)
})

test('a question ends when its starter leaves and a completed answer stays intact', async () => {
  const s = await studio()
  const first = await s.startMember()
  const [job] = await s.claim(s.desk)
  await s.finish(s.desk, first.id, job!.leaseToken)
  const done = await s.run(first.id)
  const next = await s.startMember()
  const [ask] = await s.claim(s.desk)
  await s.finish(s.desk, next.id, ask!.leaseToken, { type: 'question', text: 'Which?' })
  assert.equal((await s.leave()).status, 200)
  assert.deepEqual(await s.run(first.id), done)
  assert.equal((await s.run(next.id)).state, 'stopped')
})

test('a colleague’s active run on the departing computer ends without naming it', async () => {
  const s = await studio()
  const first = await s.startMember()
  const [job] = await s.claim(s.desk)
  assert.equal((await s.report(s.desk.token, first.id, job!.leaseToken, [{ type: 'started', seq: 1, sessionId: 'started' }])).status, 200)
  await setStarter(s.platform.db, s.workspace, s.workspace, { id: first.id })
  assert.equal((await s.leave()).status, 200)
  const run = await s.run(first.id)
  assert.deepEqual([run.state, run.reason], ['failed', 'computer_left'])
  assert.doesNotMatch(run.error ?? '', /Member desk/)
})

test('work that waits for a hub on the departing computer no longer names it, whichever agent it is for', async () => {
  const s = await studio()
  const ids = await Promise.all(['claude', 'codex'].map(async agent => {
    const { id } = await s.start({ pick: { source: SHARED, machine: s.mine.machineId } })
    await s.platform.db.query('update runs_runs set source = $2, source_label = $3 where id = $1', [id, `${agent}/hub/${s.desk.machineId}`, 'the hub on Member desk'])
    return id
  }))
  assert.equal((await s.leave()).status, 200)
  const { rows } = await s.platform.db.query<{ source_label: string | null }>('select source_label from runs_runs where id = any($1)', [ids])
  assert.deepEqual(rows, [{ source_label: null }, { source_label: null }])
})

test('a failed removal rolls back the stop and the computer can still finish its work', async t => {
  const s = await studio()
  const run = await s.startMember()
  const [job] = await s.claim(s.desk)
  const { removeOwn } = s.machines.departure
  t.mock.method(s.machines.departure, 'removeOwn', async (...args: Parameters<typeof removeOwn>) => {
    await removeOwn(...args)
    throw new Error('Removal interrupted')
  })
  assert.equal((await s.leave(s.person)).status, 500)
  assert.equal((await s.run(run.id)).state, 'running')
  await s.finish(s.desk, run.id, job!.leaseToken)
  assert.equal((await s.run(run.id)).state, 'done')
})

test('a request made before removal cannot queue new work after removal', async t => {
  const s = await studio()
  const { holdsStill } = s.machines
  t.mock.method(s.machines, 'holdsStill', async (...args: Parameters<typeof holdsStill>) => {
    assert.equal((await s.leave()).status, 200)
    return holdsStill(...args)
  }, { times: 1 })
  await assert.rejects(s.start({ startedBy: s.member.accountId }), { status: 404 })
})

test('leaving stops a queued build and keeps the same person’s other workspace running', async () => {
  const s = await studio()
  const { accountId } = s.member
  const home = await s.pair(accountId, 'Home')
  await s.poll(home)
  const personal = await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-home', requestId: 'req-home', message: 'Continue' })
  const [job] = await s.claim(home)
  assert.equal(job?.id, personal.id)
  const { id } = (await s.machines.signIns(s.platform.db, s.workspace, s.mine.machineId)).find(one => one.agent === 'claude')!
  const build = await s.start({
    startedBy: s.workspace, machineId: s.mine.machineId, pick: { source: SHARED, machine: s.mine.machineId },
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: id, proxy: null },
  })
  await setStarter(s.platform.db, s.workspace, accountId, { id: build.id })
  assert.equal((await s.leave()).status, 200)
  assert.equal((await s.run(build.id)).state, 'stopped')
  await s.finish(home, personal.id, job!.leaseToken)
  assert.equal((await s.runs.get(accountId, personal.id))?.state, 'done')
})
