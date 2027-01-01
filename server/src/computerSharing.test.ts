import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseId } from './platform/index.ts'
import { LATEST_RUNNER_VERSION } from './modules/machines/index.ts'
<<<<<<< HEAD
=======
import { waitFor } from './platform/testing/index.ts'
>>>>>>> origin/leg-1132-manage-computers
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, SHARED_REPORT, standInComputer } from './testing/standInComputer.ts'

type Computer = {
  id: string
  audience?: { kind: string; team: string | null; teamName: string | null }
  connectedBy?: string | null
  shareRequest?: { kind: string; team: string | null; teamName: string | null; requestedAt: string } | null
  shareBlock?: { code: string; text: string } | null
  shareSources?: { agent: string; kind: string; ready: boolean }[]
  may?: Record<'share' | 'pause' | 'limit' | 'remove' | 'answer', boolean>
}

const EVIDENCE = {
  repository: REPO, base: 'a'.repeat(40), head: 'b'.repeat(40), branch: 'legan/wo-1-attempt-1',
  files: [], patch: null, patchTruncated: false, redacted: false, checks: [],
}

async function setup(repoProblem = '/home/member/private-project') {
  const place = await invitedWorkspace()
  const { admin, colleague, member, named, owner } = place
  for (const who of [admin, colleague, member]) Object.assign(who.headers, named(who))
  const team = 'team-workbench'
  await owner.put('teams', team, { name: 'Workbench', access: 'invite', members: ['mv', member.accountId] })
  const desk = await standInComputer(place, member, 'Workbench', {
    ...SHARED_REPORT,
    proxy: { address: '100.64.0.9' },
    repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [], ...(repoProblem && { problem: repoProblem }) }],
    sources: [{ ...SHARED_REPORT.sources[0], kind: 'key', name: 'Member account', host: 'private.example.test' }],
  })
  const path = '/machines/' + desk.machineId
  const copy = async (who: typeof owner) => (await who.ok<{ computers: Computer[] }>('GET', '/machines')).computers.find(one => one.id === desk.machineId)
  const set = (who: typeof owner, body: object) => who.ask('PUT', { path: path + '/audience', body })
  const answer = (who: typeof owner, requestedAt: string, yes: boolean) => who.ask('POST', { path: path + '/audience/answer', body: { requestedAt, yes } })
  const current = async () => {
    const row = await copy(member)
    assert.ok(row?.shareRequest)
    return row.shareRequest
  }
  return { ...place, desk, team, path, copy, set, answer, current }
}

<<<<<<< HEAD
=======
test('a computer’s connector sees team details only while they can read that team', async () => {
  const { owner, member, team, desk, copy, set, answer, current } = await setup()
  await owner.put('teams', 'secret-plans', { name: 'Secret Plans', access: 'private', members: ['mv'] })
  assert.equal((await set(member, { kind: 'team', team })).status, 200)
  const request = await current()
  await owner.patch('teams', team, { members: ['mv'] })
  const record = async () => (await member.all('computers')).find(one => one.id === desk.machineId)?.data
  const hidden = { ...request, team: null, teamName: null }
  assert.deepEqual((await copy(member))?.shareRequest, hidden)
  assert.deepEqual((await record())?.['shareRequest'], hidden)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  assert.equal((await set(owner, { kind: 'team', team: 'secret-plans' })).status, 200)
  assert.ok(!(await member.all('teams')).some(one => one.id === 'secret-plans'))
  const audience = { kind: 'team', team: null, teamName: null }
  assert.deepEqual((await copy(member))?.audience, audience)
  assert.deepEqual((await record())?.['audience'], audience)
  assert.deepEqual((await copy(owner))?.audience, { kind: 'team', team: 'secret-plans', teamName: 'Secret Plans' })
})

test('a Member gets the same answer for a closed team and a missing team', async () => {
  const { owner, member, set } = await setup()
  await owner.put('teams', 'secret-plans', { name: 'Secret Plans', access: 'private', members: ['mv'] })
  const closed = await set(member, { kind: 'team', team: 'secret-plans' })
  const missing = await set(member, { kind: 'team', team: 'missing-team' })
  assert.equal(closed.status, 422)
  assert.equal(missing.status, 422)
  assert.equal(closed.text, missing.text)
  assert.match(closed.text, /team_not_yours/)
})

test('pairing a live computer again keeps its open sharing request', async () => {
  const { owner, member, desk, set, answer, current, send } = await setup()
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  const asked = await current()
  const { code } = await member.ok<{ code: string }>('POST', '/machines/pairing')
  const paired = await send('POST', { path: '/runner/pair', body: { code, name: 'Workbench again', os: 'Ubuntu 24.04', previousToken: desk.token } })
  assert.equal(paired.status, 200, paired.text)
  const { machineId } = JSON.parse(paired.text) as { machineId: string }
  const { computers } = await owner.ok<{ computers: Computer[] }>('GET', '/machines')
  assert.ok(!computers.some(computer => computer.id === desk.machineId))
  assert.deepEqual(computers.find(computer => computer.id === machineId)?.shareRequest, asked)
  assert.equal((await answer(owner, asked.requestedAt, true)).status, 404)
})

>>>>>>> origin/leg-1132-manage-computers
test('a sharing request can be replaced, declined, withdrawn, or approved once', async () => {
  const { owner, admin, colleague, member, team, desk, path, copy, set, answer, current } = await setup()
  assert.equal(await copy(admin), undefined)
  assert.equal((await set(admin, { kind: 'workspace' })).status, 404)
  assert.equal((await set(member, { kind: 'team', team: 'another-team' })).status, 422)
  assert.equal((await set(member, { kind: 'team', team })).status, 200)
  const first = await current()
  assert.deepEqual(first, { kind: 'team', team, teamName: 'Workbench', requestedAt: first.requestedAt })
  const seen = await copy(admin)
  assert.deepEqual(seen?.shareRequest, first)
  assert.equal(seen?.connectedBy, member.accountId)
  assert.deepEqual(seen?.may, { share: false, pause: false, limit: false, remove: false, answer: true })
  assert.doesNotMatch(JSON.stringify(seen), /private-project|private.example.test|100\.64\.0\.9|m•••@e•••\.com/)
  assert.deepEqual((await admin.all('computers')).find(one => one.id === desk.machineId)?.data['shareRequest'], first)
  assert.ok(!(await admin.all('agentAccounts')).some(one => one.data['machine'] === desk.machineId))
  assert.deepEqual(seen?.shareSources, [{ agent: 'codex', kind: 'key', ready: true }])
  assert.equal(await copy(colleague), undefined)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  const another = await current()
  assert.notEqual(another.requestedAt, first.requestedAt)
  assert.equal((await answer(owner, first.requestedAt, true)).status, 409)
  assert.equal((await answer(owner, another.requestedAt, false)).status, 200)
  assert.equal(await copy(admin), undefined)
  assert.equal((await set(member, { kind: 'team', team })).status, 200)
  assert.equal((await set(member, { kind: 'person' })).status, 200)
  assert.equal(await copy(admin), undefined)
  assert.equal((await set(member, { kind: 'team', team })).status, 200)
  const final = await current()
  const replies = await Promise.all([answer(owner, final.requestedAt, true), answer(admin, final.requestedAt, true)])
  assert.equal(replies.filter(reply => reply.status === 200).length, 1)
  assert.deepEqual((await copy(admin))?.audience, { kind: 'team', team, teamName: 'Workbench' })
  assert.equal((await copy(admin))?.shareRequest, null)
  assert.equal((await copy(admin))?.may?.limit, true)
  const outsiderTargets = await admin.ok('GET', '/machines/targets?repository=' + REPO)
  assert.doesNotMatch(JSON.stringify(outsiderTargets), new RegExp(desk.machineId))
  const ownerTargets = await owner.ok('GET', '/machines/targets?repository=' + REPO)
  assert.match(JSON.stringify(ownerTargets), new RegExp(desk.machineId))
  assert.doesNotMatch(JSON.stringify(ownerTargets), /private-project|private.example.test|100\.64\.0\.9|m•••@e•••\.com/)
  assert.equal(await copy(colleague), undefined)
  assert.equal((await member.ask('PUT', { path: path + '/at-once', body: { atOnce: 1 } })).status, 404)
  assert.equal((await admin.ask('PUT', { path: path + '/at-once', body: { atOnce: 1 } })).status, 200)
  assert.equal((await member.ask('PUT', { path: path + '/paused', body: { paused: true } })).status, 200)
  assert.equal((await set(member, { kind: 'person' })).status, 200)
  assert.equal(await copy(admin), undefined)
})

test('an Admin can share their computer and waiting chats and documents say where to run', async () => {
  const place = await invitedWorkspace()
  const { admin, named, fresh, owner, platform, runs } = place
  Object.assign(admin.headers, named(admin))
  const desk = await standInComputer(place, admin, 'Admin desk', SHARED_REPORT)
  const machine = parseId('mach', desk.machineId)
  assert.ok(machine)
  const source = (await admin.all('aiSources')).find(one => one.data['machine'] === machine)?.data['source']
  assert.equal(typeof source, 'string')
  const waiting = []
  for (const kind of ['chat', 'document'] as const) {
    const run = await runs.start(owner.accountId, {
      startedBy: admin.accountId, sessionId: fresh(), requestId: fresh(), machineId: machine, kind, message: 'Draft a message',
      pick: { machine, source: String(source) },
    })
    assert.equal(run.state, 'queued')
    assert.equal(run.requestedMachineId, machine)
    waiting.push(run.id)
  }
<<<<<<< HEAD
  await admin.ok('PUT', '/machines/' + machine + '/audience', { kind: 'workspace' })
=======
  const path = '/machines/' + machine + '/audience'
  await admin.ok('PUT', path, { kind: 'workspace' })
  await admin.ok('PUT', path, { kind: 'person' })
  await platform.outbox.drain()
  for (const id of waiting) assert.equal((await runs.get(owner.accountId, id))?.state, 'queued')
  await admin.ok('PUT', path, { kind: 'workspace' })
>>>>>>> origin/leg-1132-manage-computers
  await platform.outbox.drain()
  const { computers } = await owner.ok<{ computers: Computer[] }>('GET', '/machines')
  const shown = computers.find(computer => computer.id === machine)
  assert.deepEqual(shown?.audience, { kind: 'workspace', team: null, teamName: null })
  assert.equal(shown?.shareRequest, null)
  for (const id of waiting) {
    const ended = await runs.get(owner.accountId, id)
    assert.deepEqual([ended?.state, ended?.reason], ['stopped', 'shared_work'])
    assert.match(ended?.error ?? '', /Choose your own computer/)
  }
})

test('a sharing approval checks the connector’s team and the computer’s readiness again', async () => {
  const { owner, member, team, desk, copy, set, answer, current } = await setup()
  assert.equal((await set(member, { kind: 'team', team })).status, 200)
  const request = await current()
  await owner.patch('teams', team, { members: ['mv'] })
  assert.equal((await answer(owner, request.requestedAt, true)).status, 422)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  const replacement = await current()
  await desk.tell('/runner/poll', { ...SHARED_REPORT, version: LATEST_RUNNER_VERSION, running: [], commands: false })
  const refusal = await answer(owner, replacement.requestedAt, true)
  assert.equal(refusal.status, 422)
  assert.match(refusal.text, /shared_sandbox/)
  assert.equal((await copy(owner))?.shareBlock?.code, 'shared_sandbox')
  assert.equal((await owner.ask('DELETE', { path: '/members/' + member.accountId })).status, 200)
  assert.equal((await answer(owner, replacement.requestedAt, true)).status, 404)
})

<<<<<<< HEAD
=======
for (const retained of [false, true]) test(`a removed ${retained ? 'retained' : 'shared'} computer connects again for one person`, async () => {
  const { owner, member, admin, desk, send, path, set, answer, current } = await setup()
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  if (retained) await owner.ok('DELETE', '/members/' + member.accountId)
  await admin.ok('DELETE', path)

  const connector = retained ? owner : member
  const { code } = await connector.ok<{ code: string }>('POST', '/machines/pairing')
  const paired = await send('POST', { path: '/runner/pair', body: { code, name: 'Workbench again', os: 'Ubuntu 24.04', previousToken: desk.token } })
  assert.equal(paired.status, 200, paired.text)
  const { machineId } = JSON.parse(paired.text) as { machineId: string }
  const list = (who: typeof owner) => who.ok<{ computers: Computer[] }>('GET', '/machines')
  const { computers } = await list(connector)
  const personal = computers.find(computer => computer.id === machineId)
  assert.equal(personal?.audience?.kind, 'person')
  assert.equal(personal?.shareRequest, null)
  assert.equal(personal?.connectedBy, connector.accountId)
  assert.ok(!(await list(admin)).computers.some(computer => computer.id === machineId))
})

>>>>>>> origin/leg-1132-manage-computers
async function buildsAt(place: Awaited<ReturnType<typeof setup>>) {
  const { owner, member, colleague, desk, platform, fresh, runs } = place
  const workspace = owner.accountId
  platform.config.factoryMembersFor = new Set([workspace])
  await owner.ok('PATCH', '/members/' + member.accountId, { factory: true })
  await owner.ok('PATCH', '/members/' + colleague.accountId, { factory: true })
  const address = (await member.all('aiSources')).find(one => one.data['machine'] === desk.machineId)
  assert.ok(address)
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await owner.put('teams', 'team-portal', { name: 'Portal', access: 'open', members: ['mv'] })
  await owner.put('projects', 'portal', { name: 'Portal', team: 'team-portal' })
  const machine = parseId('mach', desk.machineId)
  assert.ok(machine)
  return (who = owner) => runs.start(workspace, {
    startedBy: who.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(), machineId: machine,
    message: 'Release note', prompt: 'Add a release note', pick: { source: String(address.data['source']), machine },
    work: { action: 'build', order: 'order', key: 'WO-1', attempt: 1, title: 'Release note', repository: REPO, account: address.id, proxy: null },
  })
}

<<<<<<< HEAD
=======
test('a build keeps waiting if access returns before the stop is sent', async () => {
  const place = await setup('')
  const { owner, admin, member, team, platform, runs, set, answer, current } = place
  const build = await buildsAt(place)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  const waiting = await build(admin)
  assert.equal((await set(owner, { kind: 'team', team })).status, 200)
  assert.equal((await set(owner, { kind: 'workspace' })).status, 200)
  await platform.outbox.drain()
  assert.equal((await runs.get(owner.accountId, waiting.id))?.state, 'queued')
})

test('a shared runner can extend its lease during an unrelated workspace write', async () => {
  const place = await setup('')
  const { owner, member, desk, records, platform, set, answer, current, send } = place
  const build = await buildsAt(place)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  const running = await build()
  const spec = await desk.next(run => run.id === running.id)
  await desk.report(spec, { type: 'started', sessionId: 'working' })
  await platform.db.tx(async tx => {
    await records.mutate(owner.accountId, 'server:machines', [], { tx })
    const report = send('POST', {
      path: `/runner/runs/${running.id}/events`, headers: desk.headers, body: { leaseToken: spec.leaseToken, events: [] },
    })
    const reply = await waitFor('the shared runner report', report, { timeoutMs: 1000 })
    assert.equal(reply.status, 200, reply.text)
  })
})

>>>>>>> origin/leg-1132-manage-computers
test('a shared computer keeps its address and another person’s work when its connector leaves', async () => {
  const place = await setup('')
  const { owner, member, desk, copy, computers, set, answer, current, path, runs } = place
  const workspace = owner.accountId
  const another = await standInComputer(place, member, 'Personal')
  const buildOnDesk = await buildsAt(place)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  const build = await buildOnDesk()
  const spec = await desk.next(run => run.id === build.id)
  await desk.report(spec, { type: 'started', sessionId: 'working' })
  const own = await buildOnDesk(member)
  const ownSpec = await desk.next(run => run.id === own.id)
  await desk.report(ownSpec, { type: 'started', sessionId: 'own-work' })
  const waiting = await buildOnDesk(member)
  assert.equal((await owner.ask('DELETE', { path: '/members/' + member.accountId })).status, 200)
  for (const run of [own, waiting]) assert.equal((await runs.get(workspace, run.id))?.state, 'stopped')
  assert.equal((await runs.get(workspace, build.id))?.state, 'running')
  await desk.report(spec, { type: 'done', text: 'Ready.', evidence: EVIDENCE })
  const finished = await runs.get(workspace, build.id)
  assert.equal(finished?.state, 'done', finished?.error ?? undefined)
  assert.doesNotMatch(JSON.stringify(await copy(owner)), /Member account|private.example.test|100\.64\.0\.9|m•••@e•••\.com/)
  assert.doesNotMatch(JSON.stringify(await owner.all('agentAccounts')), /m•••@e•••\.com/)
  assert.equal((await owner.ask('POST', { path: path + '/look' })).status, 404)
  assert.equal((await set(owner, { kind: 'person' })).status, 422)
  const sharedId = parseId('mach', desk.machineId)
  const privateId = parseId('mach', another.machineId)
  assert.ok(sharedId && privateId)
  const transferred = await computers.get(workspace, sharedId)
  assert.deepEqual([transferred?.owner, transferred?.planPerson], [workspace, member.accountId])
  assert.equal(await computers.get(workspace, privateId), null)
  const after = await buildOnDesk()
  assert.equal(after.choice?.label, 'Codex')
  const afterSpec = await desk.next(run => run.id === after.id)
  assert.equal(afterSpec.work?.shared?.starter, spec.work?.shared?.starter)
})

for (const loss of ['audience', 'role', 'workspace', 'computer'] as const) test(`waiting and running builds end when the starter loses the ${loss}`, async () => {
  const place = await setup('')
  const { owner, admin, member, desk, team, path, runs, platform, set, answer, current } = place
  const workspace = owner.accountId
  const build = await buildsAt(place)
  assert.equal((await set(member, { kind: 'workspace' })).status, 200)
  assert.equal((await answer(owner, (await current()).requestedAt, true)).status, 200)
  const earlier = await build(admin)
  await desk.report(await desk.next(run => run.id === earlier.id), { type: 'done', text: 'Ready.', evidence: EVIDENCE })
  const done = await runs.get(workspace, earlier.id)
  assert.equal(done?.state, 'done')
  const question = loss === 'computer' ? await build(admin) : null
  if (question) {
    await desk.report(await desk.next(run => run.id === question.id), { type: 'question', text: 'Which title?' })
    assert.equal((await runs.get(workspace, question.id))?.state, 'waiting_input')
  }
  const running = await build(admin)
  const offered = await desk.next(run => run.id === running.id)
  await desk.report(offered, { type: 'started', sessionId: 'working' })
  const waiting = await build(admin)
  switch (loss) {
    case 'audience':
      assert.equal((await set(owner, { kind: 'team', team })).status, 200)
      break
    case 'role':
      await owner.ok('PATCH', '/members/' + admin.accountId, { role: 'Member' })
      break
    case 'workspace':
      await owner.ok('DELETE', '/members/' + admin.accountId)
      break
    case 'computer':
      await admin.ok('DELETE', path)
      break
  }
  await platform.outbox.drain()
  const reason = loss === 'computer' ? 'machine_revoked' : loss === 'audience' ? 'computer_access_lost' : 'factory_access_lost'
  for (const run of [...(question ? [question] : []), running, waiting]) {
    const ended = await runs.get(workspace, run.id)
    assert.deepEqual([ended?.state, ended?.reason], [loss === 'computer' ? 'failed' : 'stopped', reason])
    assert.ok(ended?.error)
  }
  assert.deepEqual(await runs.get(workspace, earlier.id), done)
})
