import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseId } from './platform/index.ts'
import { waitFor } from './platform/testing/index.ts'
import type { WorkTargets } from '../../shared/index.ts'
import { workspaceRecordPeople } from './modules/workspace/testing/queries.ts'
import { twoAccounts, type Person, type Two } from './testing/addresses.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, SHARED_REPORT, standInComputer } from './testing/standInComputer.ts'

async function expectStream(app: Two['app'], who: Person, change: () => Promise<unknown>, expected: RegExp) {
  const { seq } = await who.ok<{ seq: string }>('GET', '/sync/snapshot')
  const control = new AbortController()
  const stream = await app.request('/api/sync/stream?after=' + encodeURIComponent(seq), {
    headers: who.headers, signal: control.signal,
  })
  assert.equal(stream.status, 200)
  const reader = stream.body!.getReader()
  const decoder = new TextDecoder()
  const readUntil = async (event: RegExp) => {
    let told = ''
    while (!event.test(told)) {
      const part = await waitFor(String(event), reader.read(), { timeoutMs: 5000 })
      assert.ok(!part.done, `stream saw no ${event}`)
      told += decoder.decode(part.value, { stream: true })
    }
    return told
  }
  try {
    await readUntil(/event: ready\n/)
    await change()
    return await readUntil(expected)
  } finally {
    control.abort()
    await reader.cancel()
  }
}

test('renaming a team in a solo workspace updates the team on the open page', async () => {
  const { app, first: owner } = await twoAccounts()
  await owner.put('teams', 'desk-team', { name: 'Workbench', members: ['mv'] })
  const changes = await expectStream(app, owner, () => owner.patch('teams', 'desk-team', { name: 'Workshop' }),
    /event: change\ndata: [^\n]*"collection":"teams"[^\n]*"name":"Workshop"/)
  assert.doesNotMatch(changes, /event: resync|"collection":"computers"/)
})

test('a computer follows its team into lists, snapshots and work targets', async () => {
  const place = await invitedWorkspace()
  const { platform, owner, member, colleague, admin, guest, stranger, named, computers, runs, fresh } = place
  for (const who of [member, colleague, admin]) Object.assign(who.headers, named(who))
  const screen = async (who: typeof owner) => (await who.ok<{ computers: { id: string; audience?: object }[] }>('GET', '/machines')).computers
  const snapshot = async (who: typeof owner) => await who.ok<{ records: { collection: string; id: string; data: Record<string, unknown> }[] }>('GET', '/sync/snapshot')
  const mine = await standInComputer(place, owner, 'Workbench', SHARED_REPORT, 'api_key')
  const holder = await standInComputer(place, owner, 'Code storage', SHARED_REPORT)
  const id = mine.machineId
  const machine = parseId('mach', id)
  assert.ok(machine)
  const address = (await owner.all('aiSources')).find(one => one.data['machine'] === id)
  assert.ok(address)
  const account = address.id
  const source = String(address.data['source'])
  const workspace = owner.accountId
  platform.config.factoryMembersFor = new Set([workspace])
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  for (const who of [member, colleague]) await owner.ok('PATCH', '/members/' + who.accountId, { factory: true })
  const open = 'team-studio'
  await owner.put('teams', open, { access: 'open', members: ['mv'], name: 'Studio' })
  await owner.put('projects', 'portal', { name: 'Portal', team: open })
  assert.equal((await screen(member)).some(one => one.id === id), false)
  const team = 'team-workbench'
  await owner.put('teams', team, { access: 'invite', members: ['mv', member.accountId], name: 'Workbench' })
  const audience = async (kind: 'person' | 'team' | 'workspace', target: string | null) => {
    for (const computer of [mine, holder]) {
      const computerId = parseId('mach', computer.machineId)
      assert.ok(computerId)
      assert.equal(await computers.setAudience(workspace, computerId, kind, target), true)
    }
  }
  const pick = { source, machine } as const
  const canPick = async (who: typeof owner) => {
    try { return (await runs.resolve(workspace, { kind: 'build', pick, projectId: 'portal' }, { person: who.accountId })).chosen?.machine === machine } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'not_found') return false
      throw error
    }
  }
  const expectResync = (who: typeof owner, change: () => Promise<unknown>) => expectStream(place.app, who, change, /event: resync\n/)
  const noComputersRenamed = await expectStream(place.app, member, () => owner.patch('teams', team, { name: 'Workbench desk' }), /event: change\ndata: [^\n]*"name":"Workbench desk"/)
  assert.doesNotMatch(noComputersRenamed, /event: resync|"collection":"computers"/)
  await expectResync(member, () => audience('team', team))
  assert.deepEqual(await workspaceRecordPeople(platform.db, workspace, 'computers', id), [null])
  for (const [who, may] of [[owner, true], [member, true], [colleague, false], [admin, false]] as const) {
    assert.equal(await canPick(who), may)
    assert.equal((await screen(who)).some(one => one.id === id), may || who === admin)
    const seen = (await snapshot(who)).records
    assert.equal(seen.some(one => one.collection === 'computers' && one.id === id), may || who === admin)
    const targets = await who.ok<{ computers: { id: string }[] }>('GET', '/machines/targets?repository=' + REPO)
    assert.equal(targets.computers.some(one => one.id === id), may)
  }
  for (const who of [guest, stranger]) assert.equal(await canPick(who), false)
  const memberSnapshot = await snapshot(member)
  assert.deepEqual(Object.keys(memberSnapshot.records.find(one => one.collection === 'computers' && one.id === id)!.data).toSorted(), ['agents', 'audience', 'commands', 'name', 'status'])
  assert.deepEqual((await screen(member)).find(one => one.id === id)?.audience, { kind: 'team', teamName: 'Workbench desk' })
  const renamed = await expectStream(place.app, member, async () => {
    await owner.patch('teams', team, { name: 'Workshop' })
    await platform.outbox.drain()
  }, /event: change\ndata: [^\n]*"collection":"computers"[^\n]*"teamName":"Workshop"/)
  assert.doesNotMatch(renamed, /event: resync|"proxy":|"repos":|"sharedComputer":/)
  assert.deepEqual((await screen(member)).find(one => one.id === id)?.audience, { kind: 'team', teamName: 'Workshop' })
  assert.deepEqual((await snapshot(member)).records.find(one => one.collection === 'computers' && one.id === id)?.data['audience'], { kind: 'team', teamName: 'Workshop' })
  assert.equal((await screen(colleague)).some(one => one.id === id), false)
  const managerCopy = (await snapshot(owner)).records.find(one => one.collection === 'computers' && one.id === id)?.data
  assert.ok(managerCopy && 'lastSeenAt' in managerCopy && !('sharedComputer' in managerCopy))
  assert.ok(!JSON.stringify(memberSnapshot).includes('100.64.0.9'))
  assert.ok(!memberSnapshot.records.some(one => one.collection === 'agentAccounts'))
  assert.deepEqual(await member.ok('GET', '/runs/order/accounts'), { accounts: [] })
  assert.equal((await member.ask('PUT', { path: `/machines/${machine}/paused`, body: { paused: true } })).status, 404)
  const privateFolder = '/home/owner/private-project'
  const blocked = await standInComputer(place, owner, 'Build desk', {
    ...SHARED_REPORT, repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [], problem: `Cannot use ${privateFolder}` }],
  })
  const blockedId = parseId('mach', blocked.machineId)
  assert.ok(blockedId)
  await computers.setAudience(workspace, blockedId, 'team', team)
  const target = async (who: typeof owner) => (await who.ok<WorkTargets>('GET', '/machines/targets?repository=' + REPO)).computers.find(one => one.id === blockedId)
  assert.match((await target(owner))?.block?.detail ?? '', new RegExp(privateFolder))
  assert.deepEqual((await target(member))?.block, { reason: 'repo_missing', about: 'computer', text: 'This computer can’t build this repository.' })
  assert.ok(!JSON.stringify(await target(member)).includes(privateFolder))
  await owner.ok('PUT', `/machines/${blockedId}/paused`, { paused: true })
  assert.deepEqual((await target(member))?.block, { reason: 'machine_paused', about: 'computer', text: 'This computer is not ready for work.' })
  const build = async (who: typeof owner, attempt = 1) => runs.start(workspace, {
    startedBy: who.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(),
    machineId: machine, message: 'Add the release note', prompt: 'Add the release note', pick: { source: String(source), machine },
    work: {
      action: 'build', order: 'order', key: 'WO-1', attempt, title: 'Release note', repository: REPO, account, proxy: null,
    },
  })
  const base = 'a'.repeat(40)
  const head = 'b'.repeat(40)
  const branch = 'legan/wo-1-attempt-2'
  const runsOn = async (who: typeof owner, attempt = 1, evidence?: object) => {
    const run = await build(who, attempt)
    const spec = await mine.next(asked => asked.id === run.id)
    assert.equal(spec.work?.action, 'build')
    assert.match(spec.work?.shared?.starter ?? '', /^[a-f0-9]{64}$/)
    assert.equal(spec.work?.action === 'build' && spec.work.proxy, null)
    await mine.report(spec, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.', ...(evidence && { evidence }) })
    return spec.work?.shared?.starter
  }
  const ownerScope = await runsOn(owner)
  const memberScope = await runsOn(member, 2, { repository: REPO, base, head, branch, files: [], patch: null, patchTruncated: false, redacted: false, checks: [] })
  assert.notEqual(ownerScope, memberScope)
  assert.equal(await runsOn(member), memberScope)
  const deliver = (who: typeof owner) => runs.start(workspace, {
    startedBy: who.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(), machineId: machine, message: 'Open the pull request.',
    work: { action: 'deliver', order: 'order', key: 'WO-1', attempt: 2, repository: REPO, branch, base, head, title: 'Release note', body: 'Ready.', pullRequest: null },
  })
  await assert.rejects(deliver(owner), { code: 'shared_code' })
  const delivery = await deliver(member)
  const opened = await mine.next(asked => asked.id === delivery.id)
  assert.equal(opened.work?.shared?.starter, memberScope)
  assert.equal(opened.work?.requestedBy, 'member')
  await mine.report(opened, { type: 'done', text: 'Opened.' })
  for (const [from, path] of [
    ['build.yml', '.github/workflows/build.yml'],
    ['.github/workflows/build.yml', 'build.yml'],
    [undefined, '.github'],
    [undefined, '.github/tool'],
  ]) {
    await runsOn(member, 2, { repository: REPO, base, head, branch, files: [{ path, ...(from && { from }), change: from ? 'renamed' : 'added', added: null, removed: null }], patch: null, patchTruncated: false, redacted: false, checks: [] })
    await assert.rejects(deliver(member), { code: 'shared_workflows', message: 'This change edits the repository’s GitHub workflows. Deliver it from your own computer.' })
  }
  await assert.rejects(runs.start(workspace, {
    startedBy: member.accountId, sessionId: fresh(), requestId: fresh(), message: 'Draft a short update', pick,
  }), { code: 'shared_work' })
  await expectResync(member, () => owner.patch('teams', team, { archived: true }))
  assert.equal(await canPick(member), false)
  assert.equal((await snapshot(member)).records.some(one => one.collection === 'computers' && one.id === id), false)
  await expectResync(member, () => owner.patch('teams', team, { archived: false }))
  assert.equal(await canPick(member), true)
  for (const who of [colleague, admin]) await assert.rejects(build(who), { code: 'machine_revoked' })
  const running = await build(member)
  const inHand = await mine.next(asked => asked.id === running.id)
  const waiting = await build(member)
  await expectResync(member, () => owner.patch('teams', team, { members: ['mv'] }))
  await platform.outbox.drain()
  assert.equal((await snapshot(member)).records.some(one => one.collection === 'computers' && one.id === id), false)
  assert.ok(!(await mine.claim()).some(spec => spec.id === waiting.id))
  assert.equal((await runs.get(workspace, waiting.id))?.reason, 'computer_access_lost')
  const access = await place.send('POST', { path: `/runner/runs/${inHand.id}/factory-access`, headers: mine.headers, body: { leaseToken: inHand.leaseToken } })
  assert.equal(access.status, 403)
  assert.equal((await runs.get(workspace, running.id))?.reason, 'computer_access_lost')

  await audience('workspace', null)
  await runsOn(colleague)
  await runsOn(admin)
  for (const who of [owner, member, colleague, admin]) assert.equal((await screen(who)).some(one => one.id === id), true)
  assert.equal((await guest.ask('GET', { path: '/machines', headers: named(guest) })).status, 404)
  await expectResync(colleague, () => audience('person', null))
  assert.equal((await snapshot(colleague)).records.some(one => one.collection === 'computers' && one.id === id), false)
})
